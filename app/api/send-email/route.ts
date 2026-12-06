import { NextResponse } from "next/server";
import sanitizeHtml from "sanitize-html";
import { getApiContext, hasEditAccess } from "@/lib/api-context";
import { getEnvironmentSmtpCredentials, getSenderAddress } from "@/lib/smtp";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { quickSendRequestSchema } from "@/lib/quick-send-validation";

export async function GET(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const url = new URL(request.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 20, 1), 100);
  const { data: campaigns, error } = await context.supabase.from("campaigns")
    .select("id, name, category, status, subject, recipient_count, sent_count, delivered_count, failed_count, created_at, completed_at")
    .eq("workspace_id", context.workspaceId)
    .eq("quick_send", true)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return NextResponse.json({ error: "Could not load quick-send history." }, { status: 500 });
  if (!campaigns?.length) return NextResponse.json({ data: [] });

  const { data: recipients, error: recipientError } = await context.supabase.from("campaign_recipients")
    .select("campaign_id, status")
    .eq("workspace_id", context.workspaceId)
    .in("campaign_id", campaigns.map((campaign) => campaign.id));
  if (recipientError) return NextResponse.json({ error: "Could not load quick-send recipient statuses." }, { status: 500 });

  const counts = new Map<string, Record<string, number>>();
  for (const recipient of recipients ?? []) {
    const current = counts.get(recipient.campaign_id) ?? {};
    current[recipient.status] = (current[recipient.status] ?? 0) + 1;
    counts.set(recipient.campaign_id, current);
  }
  return NextResponse.json({
    data: campaigns.map((campaign) => ({ ...campaign, recipient_status_counts: counts.get(campaign.id) ?? {} })),
  });
}

export async function POST(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication and workspace access are required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot send email." }, { status: 403 });

  let requestBody: unknown;
  try {
    requestBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const parsed = quickSendRequestSchema.safeParse(requestBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid email request.", details: parsed.error.flatten() }, { status: 400 });
  }
  const value = parsed.data;

  const { data: smtpAccount, error: smtpError } = await context.supabase.from("smtp_accounts")
    .select("host, port, enabled, last_test_ok, sender_name, sender_email, reply_to_email")
    .eq("workspace_id", context.workspaceId)
    .eq("provider", "brevo")
    .maybeSingle();
  if (smtpError) return NextResponse.json({ error: "Could not verify workspace SMTP settings." }, { status: 500 });

  let sender: { email: string; name: string };
  if (smtpAccount) {
    if (!smtpAccount.enabled || smtpAccount.last_test_ok !== true) {
      return NextResponse.json({ error: "Brevo SMTP must be enabled and successfully tested before sending." }, { status: 409 });
    }
    if (smtpAccount.host !== "smtp-relay.brevo.com" || smtpAccount.port !== 587) {
      return NextResponse.json({ error: "Workspace SMTP must use Brevo STARTTLS on port 587." }, { status: 409 });
    }
    sender = { email: smtpAccount.sender_email, name: smtpAccount.sender_name };
  } else {
    const credentials = getEnvironmentSmtpCredentials();
    try {
      sender = getSenderAddress();
    } catch {
      return NextResponse.json({ error: "Brevo SMTP sender settings are not configured on the server." }, { status: 409 });
    }
    if (credentials.host !== "smtp-relay.brevo.com" || credentials.port !== 587
      || !credentials.user || !credentials.password) {
      return NextResponse.json({ error: "Brevo SMTP credentials must be configured on the server before sending." }, { status: 409 });
    }
  }

  let category = value.category;
  if (value.template_id) {
    const { data: template, error: templateError } = await context.supabase.from("email_templates")
      .select("category")
      .eq("id", value.template_id)
      .eq("workspace_id", context.workspaceId)
      .eq("active", true)
      .is("deleted_at", null)
      .maybeSingle();
    if (templateError) return NextResponse.json({ error: "Could not verify the selected template." }, { status: 500 });
    if (!template) return NextResponse.json({ error: "Active template not found in this workspace." }, { status: 404 });
    category = template.category;
  }

  const html = sanitizeHtml(value.body_html);
  const text = value.body_text.trim()
    || sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} }).replace(/\s+/g, " ").trim();
  if (!html.trim() && !text) {
    return NextResponse.json({ error: "Email body must contain text or formatted content." }, { status: 400 });
  }

  const campaign = {
    name: `Quick email ${new Date().toISOString()}`,
    category,
    template_id: value.template_id ?? null,
    subject: value.subject,
    html_body: html,
    text_body: text,
    sender_name: sender.name,
    sender_email: sender.email,
    reply_to_email: smtpAccount?.reply_to_email ?? null,
    requires_marketing_consent: !["transactional", "notification"].includes(category.toLowerCase()),
    transactional_reference: value.transactional_reference ?? null,
    idempotency_key: value.idempotency_key,
  };
  const { data: campaignId, error: createError } = await createSupabaseAdminClient().rpc("create_quick_send_campaign", {
    p_workspace_id: context.workspaceId,
    p_user_id: context.userId,
    p_campaign: campaign,
    p_recipients: value.recipients.map((email) => email.toLowerCase()),
  });
  if (createError || !campaignId) {
    if (createError?.message.includes("Workspace edit permission")) {
      return NextResponse.json({ error: "Workspace edit permission required." }, { status: 403 });
    }
    if (createError?.message.includes("Selected template")) {
      return NextResponse.json({ error: "Active template not found in this workspace." }, { status: 404 });
    }
    if (createError?.message.includes("limit")) {
      return NextResponse.json({ error: "A quick email can have no more than 5 recipients." }, { status: 400 });
    }
    return NextResponse.json({ error: "Could not create the quick-send job." }, { status: 500 });
  }

  const { data: recipientRows, error: recipientsError } = await context.supabase.from("campaign_recipients")
    .select("email, status, error_message")
    .eq("workspace_id", context.workspaceId)
    .eq("campaign_id", campaignId)
    .order("created_at", { ascending: true });
  if (recipientsError) return NextResponse.json({ error: "Email job was created, but its recipient summary could not be loaded." }, { status: 500 });

  const recipients = recipientRows ?? [];
  const { data: savedCampaign, error: savedCampaignError } = await context.supabase.from("campaigns")
    .select("status")
    .eq("workspace_id", context.workspaceId)
    .eq("id", campaignId)
    .maybeSingle();
  if (savedCampaignError || !savedCampaign) {
    return NextResponse.json({ error: "Email job was created, but its status could not be loaded." }, { status: 500 });
  }
  const counts = recipients.reduce<Record<string, number>>((summary, recipient) => {
    summary[recipient.status] = (summary[recipient.status] ?? 0) + 1;
    return summary;
  }, {});
  return NextResponse.json({
    data: { id: campaignId, status: savedCampaign.status },
    recipients,
    summary: {
      total: recipients.length,
      queued: counts.queued ?? 0,
      suppressed: counts.suppressed ?? 0,
      failed: counts.failed ?? 0,
    },
    message: savedCampaign.status === "all_suppressed"
      ? "No emails sent — all recipients were suppressed."
      : savedCampaign.status === "failed"
        ? "No emails sent — no recipient was eligible for this message."
        : "Eligible messages were added to the persistent queue; the worker records SMTP acceptance and delivery outcomes.",
  }, { status: 201 });
}
