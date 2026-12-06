import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const webhookSchema = z.object({
  event: z.string().min(1),
  email: z.string().email().optional(),
  id: z.string().optional(),
  "message-id": z.string().optional(),
  date: z.string().optional(),
  tag: z.string().optional(),
  link: z.string().url().optional(),
  reason: z.string().max(500).optional(),
  subject: z.string().max(500).optional(),
}).passthrough();

function isAuthorized(request: Request, secret: string): boolean {
  const provided = request.headers.get("x-qordic-webhook-secret") || "";
  const expectedBuffer = Buffer.from(secret);
  const providedBuffer = Buffer.from(provided);
  return providedBuffer.length === expectedBuffer.length && timingSafeEqual(providedBuffer, expectedBuffer);
}

function normalizeEvent(event: string): string | null {
  const normalized = event.toLowerCase().replace(/[\s_-]/g, "");
  if (normalized === "delivered") return "delivered";
  if (normalized === "opened" || normalized === "open") return "opened";
  if (normalized === "click" || normalized === "clicked") return "clicked";
  if (normalized.includes("softbounce")) return "soft_bounce";
  if (normalized.includes("hardbounce") || normalized === "bounce") return "hard_bounce";
  if (normalized === "blocked") return "blocked";
  if (normalized === "complaint" || normalized === "spam") return "complaint";
  if (normalized === "unsubscribe" || normalized === "unsubscribed") return "unsubscribed";
  return null;
}

export async function POST(request: Request) {
  const secret = process.env.BREVO_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Webhook authentication is not configured." }, { status: 503 });
  if (!isAuthorized(request, secret)) return NextResponse.json({ error: "Unauthorized webhook." }, { status: 401 });

  try {
    const raw = await request.json();
    const payload = webhookSchema.parse(raw);
    const eventType = normalizeEvent(payload.event);
    const messageId = payload["message-id"] || payload.id || "";
    const parsedDate = payload.date ? new Date(payload.date) : new Date();
    const occurredAt = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
    const providerEventId = payload.id || createHash("sha256")
      .update([payload.event, messageId, payload.email?.toLowerCase() || "", occurredAt.toISOString(), payload.link || ""].join("|"))
      .digest("hex");
    const safePayload = {
      event: payload.event,
      email: payload.email?.toLowerCase(),
      message_id: messageId || undefined,
      date: payload.date,
      tag: payload.tag,
      link: payload.link,
      reason: payload.reason,
      subject: payload.subject,
    };
    const admin = createSupabaseAdminClient();
    const { error: insertError } = await admin.from("webhook_events").insert({
      provider: "brevo",
      provider_event_id: providerEventId,
      event_type: eventType || payload.event,
      payload: safePayload,
    });
    if (insertError?.code === "23505") {
      const { data: existing, error: existingError } = await admin.from("webhook_events")
        .select("processed_at").eq("provider", "brevo").eq("provider_event_id", providerEventId).maybeSingle();
      if (existingError) return NextResponse.json({ error: "Webhook event could not be checked." }, { status: 500 });
      if (existing?.processed_at) return NextResponse.json({ ok: true, duplicate: true });
    } else if (insertError) {
      return NextResponse.json({ error: "Webhook event could not be recorded." }, { status: 500 });
    }

    if (!eventType) {
      const { error: ignoredEventError } = await admin.from("webhook_events")
        .update({ processed_at: new Date().toISOString() }).eq("provider", "brevo").eq("provider_event_id", providerEventId);
      if (ignoredEventError) return NextResponse.json({ error: "Could not finalize ignored webhook." }, { status: 500 });
      return NextResponse.json({ ok: true, ignored: true });
    }

    let recipientQuery = admin.from("campaign_recipients")
      .select("id, workspace_id, campaign_id, email, status, contact_id");
    if (messageId) recipientQuery = recipientQuery.eq("provider_message_id", messageId);
    else if (payload.email) recipientQuery = recipientQuery.eq("email", payload.email.toLowerCase());
    else return NextResponse.json({ error: "Event is missing recipient identity." }, { status: 400 });
    const { data: recipient, error: recipientError } = await recipientQuery.maybeSingle();
    if (recipientError) return NextResponse.json({ error: "Could not resolve webhook recipient." }, { status: 500 });
    if (!recipient) return NextResponse.json({ error: "Recipient is not available yet; provider may retry this event." }, { status: 503 });

      const { error: emailEventError } = await admin.from("email_events").insert({
        workspace_id: recipient.workspace_id,
        campaign_id: recipient.campaign_id,
        campaign_recipient_id: recipient.id,
        provider_event_id: providerEventId,
        event_type: eventType,
        recipient_email: recipient.email,
        occurred_at: Number.isNaN(occurredAt.getTime()) ? new Date().toISOString() : occurredAt.toISOString(),
        metadata: { tag: payload.tag, link: payload.link, reason: payload.reason },
      });
      if (emailEventError && emailEventError.code !== "23505") {
        return NextResponse.json({ error: "Could not record provider event." }, { status: 500 });
      }
      const { error: recipientUpdateError } = await admin.from("campaign_recipients").update({
        status: ["soft_bounce", "hard_bounce"].includes(eventType) ? "bounced" : eventType === "complaint" ? "complained" : eventType,
        ...(eventType === "delivered" ? { delivered_at: new Date().toISOString() } : {}),
      }).eq("id", recipient.id);
      if (recipientUpdateError) return NextResponse.json({ error: "Could not update recipient event status." }, { status: 500 });

      const suppressionReason = eventType === "unsubscribed" ? "unsubscribe"
        : eventType === "complaint" ? "complaint"
          : eventType === "hard_bounce" ? "hard_bounce" : null;
      if (suppressionReason) {
        const { error: suppressionError } = await admin.from("suppression_list").upsert({
          workspace_id: recipient.workspace_id,
          email: recipient.email.toLowerCase(),
          reason: suppressionReason,
          source: "brevo_webhook",
        }, { onConflict: "workspace_id,email", ignoreDuplicates: true });
        if (suppressionError) return NextResponse.json({ error: "Could not apply provider suppression." }, { status: 500 });
        if (recipient.contact_id && eventType === "unsubscribed") {
          const { error: consentError } = await admin.rpc("record_contact_consent", {
            p_workspace_id: recipient.workspace_id,
            p_contact_id: recipient.contact_id,
            p_user_id: null,
            p_action: "withdrawn",
            p_consent_source: "brevo_webhook",
            p_evidence: `brevo_event:${providerEventId}`,
          });
          if (consentError) return NextResponse.json({ error: "Could not update contact consent." }, { status: 500 });
        }
      }
      if (["unsubscribed", "hard_bounce", "complaint"].includes(eventType) && recipient.contact_id) {
        const { error: stopError } = await admin.from("automation_executions").update({ status: "stopped", completed_at: new Date().toISOString() })
          .eq("contact_id", recipient.contact_id).in("status", ["pending", "waiting", "running"]);
        if (stopError) return NextResponse.json({ error: "Could not stop contact automations." }, { status: 500 });
      } else if (recipient.contact_id && ["delivered", "opened", "clicked", "soft_bounce", "hard_bounce", "blocked", "complaint"].includes(eventType)) {
        const { data: workflows, error: workflowError } = await admin.from("automation_workflows")
          .select("id, trigger_config").eq("workspace_id", recipient.workspace_id).eq("status", "active").eq("trigger_type", "event");
        if (workflowError) return NextResponse.json({ error: "Could not find matching workflows." }, { status: 500 });
        const matching = (workflows ?? []).filter((workflow) => workflow.trigger_config?.event_type === eventType);
        for (const workflow of matching) {
          const { error: executionError } = await admin.from("automation_executions").upsert({
            workspace_id: recipient.workspace_id,
            workflow_id: workflow.id,
            contact_id: recipient.contact_id,
            trigger_key: providerEventId,
            status: "pending",
            context: { trigger_event: eventType, campaign_id: recipient.campaign_id, campaign_recipient_id: recipient.id, provider_event_id: providerEventId },
          }, { onConflict: "workflow_id,trigger_key,contact_id", ignoreDuplicates: true });
          if (executionError) return NextResponse.json({ error: "Could not queue matching workflow." }, { status: 500 });
        }
      }

    const { error: finalizeError } = await admin.from("webhook_events").update({ processed_at: new Date().toISOString(), processing_error: null })
      .eq("provider", "brevo").eq("provider_event_id", providerEventId);
    if (finalizeError) return NextResponse.json({ error: "Could not finalize webhook processing." }, { status: 500 });
    return NextResponse.json({ ok: true, received: eventType, matchedRecipient: Boolean(recipient) });
  } catch (error) {
    return NextResponse.json({
      ok: false,
      error: error instanceof z.ZodError ? "Invalid webhook payload." : "Webhook processing failed.",
    }, { status: error instanceof z.ZodError ? 400 : 500 });
  }
}
