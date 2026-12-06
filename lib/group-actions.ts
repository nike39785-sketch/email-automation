import type { ApiContext } from "@/lib/api-context";
import { getEnvironmentSmtpCredentials, getSenderAddress } from "@/lib/smtp";

export type EmailEntry = { email: string; first_name?: string; last_name?: string; company?: string };
export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number };

export type AddEmailsSummary = {
  created_contacts: number;
  added: number;
  already_in_group: number;
  invalid: number;
  permission_recorded: number;
  skipped_suppressed: number;
  skipped_unsubscribed: number;
};

const EMAIL_LIKE = /[^\s@]+@[^\s@]+\.[^\s@]+/;

/** Returns a friendly problem with a group name, or null when it is fine. */
export function groupNameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a group name, for example “Customers”.";
  if (trimmed.length > 120) return "Group name must be 120 characters or fewer.";
  if (EMAIL_LIKE.test(trimmed)) return "The group name cannot be an email address. Give the group a name (for example “Customers”) and put the emails in the emails box.";
  return null;
}

/** Finds a group by exact (case-insensitive) name, or creates it. */
export async function findOrCreateGroup(context: ApiContext, name: string, allowExisting: boolean): Promise<ActionResult<{ id: string; name: string; created: boolean }>> {
  const problem = groupNameProblem(name);
  if (problem) return { ok: false, error: problem, status: 400 };
  const trimmed = name.trim();
  const { data: existing } = await context.supabase.from("contact_groups").select("id, name")
    .eq("workspace_id", context.workspaceId).ilike("name", trimmed.replace(/[%_\\]/g, "\\$&")).maybeSingle();
  if (existing) {
    if (!allowExisting) return { ok: false, error: `A group called “${existing.name}” already exists. Open it from the list to add more emails.`, status: 409 };
    return { ok: true, data: { id: existing.id, name: existing.name, created: false } };
  }
  const { data, error } = await context.supabase.from("contact_groups")
    .insert({ workspace_id: context.workspaceId, name: trimmed, created_by: context.userId })
    .select("id, name").single();
  if (error || !data) {
    return error?.code === "23505"
      ? { ok: false, error: "A group with this name already exists.", status: 409 }
      : { ok: false, error: "Could not create the group.", status: 400 };
  }
  return { ok: true, data: { id: data.id, name: data.name, created: true } };
}

/** Adds emails to a group in batches. The caller must have the user's permission confirmation. */
export async function addEmailsToGroup(context: ApiContext, groupId: string, entries: EmailEntry[]): Promise<ActionResult<AddEmailsSummary>> {
  const totals: AddEmailsSummary = {
    created_contacts: 0, added: 0, already_in_group: 0, invalid: 0,
    permission_recorded: 0, skipped_suppressed: 0, skipped_unsubscribed: 0,
  };
  for (let index = 0; index < entries.length; index += 5000) {
    const { data, error } = await context.supabase.rpc("add_emails_to_group", {
      p_workspace_id: context.workspaceId,
      p_group_id: groupId,
      p_entries: entries.slice(index, index + 5000),
      p_permission_confirmed: true,
    });
    if (error) {
      if (error.message.includes("Contact group not found")) return { ok: false, error: "Contact group not found.", status: 404 };
      if (error.message.includes("Workspace edit permission")) return { ok: false, error: "Workspace edit permission required.", status: 403 };
      console.error("Adding emails to group failed:", error.code || "DATABASE_ERROR");
      return { ok: false, error: "Could not add these emails to the group.", status: 500 };
    }
    for (const key of Object.keys(totals) as Array<keyof AddEmailsSummary>) totals[key] += Number(data?.[key]) || 0;
  }
  return { ok: true, data: totals };
}

type Sender = { sender_name: string; sender_email: string; reply_to_email: string | null };

export async function resolveSender(context: ApiContext): Promise<ActionResult<Sender>> {
  const { data: smtpAccount, error } = await context.supabase.from("smtp_accounts")
    .select("enabled, last_test_ok, sender_name, sender_email, reply_to_email")
    .eq("workspace_id", context.workspaceId).eq("provider", "brevo").maybeSingle();
  if (error) return { ok: false, error: "Could not check SMTP settings.", status: 500 };
  if (smtpAccount) {
    if (!smtpAccount.enabled || smtpAccount.last_test_ok !== true) {
      return { ok: false, error: "SMTP is not ready. Open SMTP settings, save and test the connection first.", status: 409 };
    }
    return { ok: true, data: { sender_name: smtpAccount.sender_name, sender_email: smtpAccount.sender_email, reply_to_email: smtpAccount.reply_to_email } };
  }
  const credentials = getEnvironmentSmtpCredentials();
  if (!credentials.user || !credentials.password) return { ok: false, error: "SMTP is not configured. Open SMTP settings first.", status: 409 };
  try {
    const address = getSenderAddress();
    return { ok: true, data: { sender_name: address.name, sender_email: address.email, reply_to_email: null } };
  } catch {
    return { ok: false, error: "Sender email is not configured on the server.", status: 409 };
  }
}

export type SendRequest = {
  group_id: string;
  template_id: string;
  max_recipients?: number | null;
  scheduled_at?: string | null;
  timezone?: string;
};

/** Sends (or schedules) a saved template to the ready members of a group. */
export async function sendTemplateToGroup(context: ApiContext, request: SendRequest): Promise<ActionResult<{ id: string; name?: string; status?: string; recipient_count?: number }>> {
  if (request.scheduled_at && new Date(request.scheduled_at).getTime() <= Date.now()) {
    return { ok: false, error: "Scheduled time must be in the future.", status: 400 };
  }
  const sender = await resolveSender(context);
  if (!sender.ok) return sender;
  const { data: campaignId, error } = await context.supabase.rpc("send_template_to_group", {
    p_workspace_id: context.workspaceId,
    p_group_id: request.group_id,
    p_template_id: request.template_id,
    p_max_recipients: request.max_recipients ?? null,
    p_scheduled_at: request.scheduled_at ?? null,
    p_timezone: request.timezone || "UTC",
    p_sender: sender.data,
  });
  if (error || !campaignId) {
    const message = error?.message || "";
    const known: Array<[string, string, number]> = [
      ["No eligible recipients", "Nobody in this group can receive email right now (no permission, unsubscribed or blocked).", 400],
      ["recipient limit exceeded", "This group is larger than your 'max recipients per send' setting. Choose a smaller number or raise the limit in Sending limits.", 400],
      ["General or Marketing template", "Group sends need a template whose category is General or Marketing.", 400],
      ["template is not active", "That template was not found or is inactive.", 404],
      ["Contact group not found", "That group was not found.", 404],
      ["Scheduled time", "Scheduled time must be in the future.", 400],
      ["Workspace edit permission", "Workspace edit permission required.", 403],
    ];
    const match = known.find(([needle]) => message.includes(needle));
    if (match) return { ok: false, error: match[1], status: match[2] };
    console.error("Group send failed:", error?.code || "DATABASE_ERROR");
    return { ok: false, error: "Could not start this send.", status: 500 };
  }
  const { data: campaign } = await context.supabase.from("campaigns")
    .select("id, name, status, recipient_count")
    .eq("workspace_id", context.workspaceId).eq("id", campaignId).maybeSingle();
  return { ok: true, data: campaign ?? { id: campaignId } };
}
