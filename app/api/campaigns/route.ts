import { NextResponse } from "next/server";
import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import { getApiContext, hasEditAccess } from "@/lib/api-context";
import { isValidEmail } from "@/lib/email";

const campaignSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().max(2000).optional().nullable(),
  category: z.string().max(80).default("Marketing"),
  transactional_reference: z.string().trim().min(3).max(160).optional(),
  template_id: z.string().uuid().optional().nullable(),
  subject: z.string().max(500).optional(),
  html_body: z.string().max(500000).optional(),
  text_body: z.string().max(200000).optional(),
  sender_name: z.string().max(120).optional().nullable(),
  sender_email: z.string().email().optional().nullable(),
  reply_to_email: z.string().email().optional().nullable(),
  track_opens: z.boolean().default(false),
  track_clicks: z.boolean().default(false),
  scheduled_at: z.string().datetime().optional().nullable(),
  delivery_mode: z.enum(["draft", "send", "schedule"]).default("send"),
  timezone: z.string().max(100).default("UTC"),
  contact_group_ids: z.array(z.string().uuid()).max(100).default([]),
  recipient_emails: z.array(z.string().max(320)).max(1000).default([]),
}).strict();

export async function GET() {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { data, error } = await context.supabase.from("campaigns")
    .select("id, name, description, category, status, subject, scheduled_at, timezone, recipient_count, sent_count, delivered_count, failed_count, created_at, updated_at")
    .eq("workspace_id", context.workspaceId).is("deleted_at", null)
    .order("created_at", { ascending: false }).limit(100);
  if (error) return NextResponse.json({ error: "Could not load campaigns." }, { status: 500 });
  return NextResponse.json({ data });
}

export async function POST(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot create campaigns." }, { status: 403 });

  const parsed = campaignSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid campaign data.", details: parsed.error.flatten() }, { status: 400 });
  const value = parsed.data;
  if (value.delivery_mode === "schedule" && (!value.scheduled_at || new Date(value.scheduled_at).getTime() <= Date.now())) {
    return NextResponse.json({ error: "Scheduled delivery must be in the future." }, { status: 400 });
  }
  if (value.delivery_mode !== "schedule" && value.scheduled_at) {
    return NextResponse.json({ error: "Choose schedule mode to set a delivery time." }, { status: 400 });
  }

  if (value.delivery_mode !== "draft") {
    const { data: smtpAccount, error: smtpError } = await context.supabase.from("smtp_accounts")
      .select("enabled, sender_email").eq("workspace_id", context.workspaceId).maybeSingle();
    const hasEnvironmentSmtp = Boolean(process.env.BREVO_SMTP_USER && process.env.BREVO_SMTP_KEY
      && (process.env.EMAIL_FROM_ADDRESS || process.env.SMTP_FROM_EMAIL));
    if (smtpError) return NextResponse.json({ error: "Could not verify workspace SMTP configuration." }, { status: 500 });
    if (!smtpAccount?.enabled && !hasEnvironmentSmtp) {
      return NextResponse.json({ error: "Configure and enable Brevo SMTP before queueing or scheduling a campaign." }, { status: 409 });
    }
    if (smtpAccount?.enabled && value.sender_email && value.sender_email.toLowerCase() !== smtpAccount.sender_email.toLowerCase()) {
      return NextResponse.json({ error: "Sender address must match the verified workspace SMTP sender." }, { status: 400 });
    }
  }

  let template: { id: string; category: string; subject: string; html_body: string; text_body: string } | null = null;
  if (value.template_id) {
    const { data, error } = await context.supabase.from("email_templates")
      .select("id, category, subject, html_body, text_body")
      .eq("workspace_id", context.workspaceId).eq("id", value.template_id).is("deleted_at", null).maybeSingle();
    if (error || !data) return NextResponse.json({ error: "Selected template was not found in this workspace." }, { status: 404 });
    template = data;
  }

  const campaignCategory = template?.category ?? value.category;
  const requiresMarketingConsent = !["transactional", "notification"].includes(campaignCategory.toLowerCase());
  if (value.delivery_mode !== "draft" && !requiresMarketingConsent && !value.transactional_reference) {
    return NextResponse.json({ error: "A transaction or service reference is required for transactional messages." }, { status: 400 });
  }

  const inputEmails = value.recipient_emails.map((email) => email.trim().toLowerCase());
  const validEmails = Array.from(new Set(inputEmails.filter(isValidEmail)));
  const invalidEmails = Array.from(new Set(inputEmails.filter((email) => !isValidEmail(email))));
  const contactsByEmail = new Map<string, {
    id: string;
    email: string;
    consent_status: string;
    consent_source: string | null;
    consent_at: string | null;
    consent_withdrawn_at: string | null;
    status: string;
  }>();

  if (validEmails.length > 0) {
    const { data, error } = await context.supabase.from("contacts")
      .select("id, email, consent_status, consent_source, consent_at, consent_withdrawn_at, status")
      .eq("workspace_id", context.workspaceId).in("email", validEmails).is("deleted_at", null).limit(1000);
    if (error) return NextResponse.json({ error: "Could not validate recipients." }, { status: 500 });
    for (const contact of data ?? []) contactsByEmail.set(contact.email.toLowerCase(), contact);
  }

  if (value.contact_group_ids.length > 0) {
    const { data: memberships, error: groupError } = await context.supabase.from("contact_group_members")
      .select("contact_id").eq("workspace_id", context.workspaceId)
      .in("group_id", value.contact_group_ids).limit(5000);
    if (groupError) return NextResponse.json({ error: "Could not resolve selected contact groups." }, { status: 400 });
    const contactIds = Array.from(new Set((memberships ?? []).map((item) => item.contact_id)));
    if (contactIds.length > 0) {
      const { data, error } = await context.supabase.from("contacts")
        .select("id, email, consent_status, consent_source, consent_at, consent_withdrawn_at, status")
        .eq("workspace_id", context.workspaceId).in("id", contactIds).is("deleted_at", null).limit(5000);
      if (error) return NextResponse.json({ error: "Could not load selected group contacts." }, { status: 500 });
      for (const contact of data ?? []) contactsByEmail.set(contact.email.toLowerCase(), contact);
    }
  }

  const candidateEmails = Array.from(contactsByEmail.keys());
  const { data: suppressedRows, error: suppressionError } = candidateEmails.length
    ? await context.supabase.from("suppression_list").select("email, reason").eq("workspace_id", context.workspaceId).in("email", candidateEmails)
    : { data: [], error: null };
  if (suppressionError) return NextResponse.json({ error: "Could not check the suppression list." }, { status: 500 });
  const suppressed = new Map((suppressedRows ?? []).map((item) => [item.email.toLowerCase(), item.reason]));
  const hasConsent = (contact: {
    consent_status: string;
    consent_source: string | null;
    consent_at: string | null;
    consent_withdrawn_at: string | null;
  }) =>
    contact.consent_status === "explicit" && Boolean(contact.consent_source?.trim())
      && Boolean(contact.consent_at) && !contact.consent_withdrawn_at;

  const recipients = [];
  for (const email of validEmails) {
    const contact = contactsByEmail.get(email);
    if (!contact) {
      recipients.push({ email, contact_id: null, status: "failed", error_message: "Recipient is not a saved workspace contact." });
      continue;
    }
    if (suppressed.has(email)) {
      recipients.push({ email, contact_id: contact.id, status: "suppressed", error_message: `Recipient is suppressed (${suppressed.get(email)}).` });
      continue;
    }
    if (requiresMarketingConsent && !hasConsent(contact)) {
      recipients.push({ email, contact_id: contact.id, status: "suppressed", error_message: "Active documented marketing consent is required." });
      continue;
    }
    if (contact.status !== "active") {
      recipients.push({ email, contact_id: contact.id, status: "failed", error_message: "Contact is not active." });
      continue;
    }
    recipients.push({ email, contact_id: contact.id, status: "queued", error_message: null });
  }
  for (const email of invalidEmails) {
    recipients.push({ email, contact_id: null, status: "failed", error_message: "Invalid email address." });
  }
  const groupOnly = candidateEmails.filter((email) => !validEmails.includes(email));
  for (const email of groupOnly) {
    const contact = contactsByEmail.get(email);
    if (!contact) continue;
    const status = !isValidEmail(email) ? "failed"
      : suppressed.has(email) || (requiresMarketingConsent && !hasConsent(contact)) ? "suppressed"
      : contact.status === "active" ? "queued" : "failed";
    recipients.push({
      email,
      contact_id: contact.id,
      status,
      error_message: status === "failed" && !isValidEmail(email) ? "Contact email is invalid."
        : status === "suppressed" ? suppressed.has(email)
          ? `Recipient is suppressed (${suppressed.get(email)}).`
          : "Active documented marketing consent is required."
        : status === "failed" ? "Contact is not active." : null,
    });
  }
  const uniqueRecipients = Array.from(new Map(recipients.map((recipient) => [recipient.email, recipient])).values());
  if (uniqueRecipients.length === 0) return NextResponse.json({ error: "Add at least one recipient or select a non-empty group." }, { status: 400 });

  const senderEmail = value.sender_email || process.env.EMAIL_FROM_ADDRESS || process.env.SMTP_FROM_EMAIL || null;
  const campaignPayload = {
    name: value.name,
    description: value.description ?? null,
    category: campaignCategory,
    requires_marketing_consent: requiresMarketingConsent,
    transactional_reference: value.transactional_reference ?? null,
    template_id: value.template_id ?? null,
    subject: value.subject ?? template?.subject ?? "",
    html_body: sanitizeHtml(value.html_body ?? template?.html_body ?? ""),
    text_body: value.text_body ?? template?.text_body ?? "",
    sender_name: value.sender_name || process.env.EMAIL_FROM_NAME || process.env.SMTP_FROM_NAME || null,
    sender_email: senderEmail,
    reply_to_email: value.reply_to_email ?? null,
    track_opens: value.track_opens,
    track_clicks: value.track_clicks,
    scheduled_at: value.delivery_mode === "schedule" ? value.scheduled_at : null,
    timezone: value.timezone,
    delivery_mode: value.delivery_mode,
  };
  const { data: campaignId, error } = await context.supabase.rpc("create_campaign_transaction", {
    p_workspace_id: context.workspaceId,
    p_campaign: campaignPayload,
    p_recipients: uniqueRecipients,
  });
  if (error || !campaignId) {
    return NextResponse.json({ error: error?.message?.includes("limit exceeded")
      ? "Campaign exceeds the configured recipient limit."
      : "Could not create and enqueue this campaign." }, { status: 400 });
  }

  const { data: createdCampaign, error: campaignStatusError } = await context.supabase.from("campaigns")
    .select("status").eq("workspace_id", context.workspaceId).eq("id", campaignId).single();
  if (campaignStatusError || !createdCampaign) {
    return NextResponse.json({ error: "Campaign was created, but its final status could not be loaded." }, { status: 500 });
  }
  const { data: createdRecipients, error: recipientStatusError } = await context.supabase.from("campaign_recipients")
    .select("status").eq("workspace_id", context.workspaceId).eq("campaign_id", campaignId);
  if (recipientStatusError || !createdRecipients) {
    return NextResponse.json({ error: "Campaign was created, but recipient results could not be loaded." }, { status: 500 });
  }
  return NextResponse.json({
    data: {
      id: campaignId,
      status: createdCampaign.status,
    },
    recipients: {
      total: createdRecipients.length,
      queued: createdRecipients.filter((recipient) => recipient.status === "queued").length,
      suppressed: createdRecipients.filter((recipient) => recipient.status === "suppressed").length,
      invalidOrMissing: createdRecipients.filter((recipient) => recipient.status === "failed").length,
    },
  }, { status: 201 });
}
