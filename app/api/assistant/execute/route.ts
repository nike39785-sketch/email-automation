import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasEditAccess } from "@/lib/api-context";
import { assistantActionSchema, describeAction } from "@/lib/assistant";
import { addEmailsToGroup, findOrCreateGroup, sendTemplateToGroup } from "@/lib/group-actions";
import { plainTextToHtml } from "@/lib/plain-text";

const requestSchema = z.object({
  actions: z.array(assistantActionSchema).min(1).max(10),
  permission_confirmed: z.boolean().default(false),
  timezone: z.string().max(100).optional(),
}).strict();

/** Runs the actions the assistant prepared, after the user pressed Confirm. Stops at the first failure. */
export async function POST(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot do this." }, { status: 403 });
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "These actions are invalid. Ask the assistant again." }, { status: 400 });
  const { actions, permission_confirmed: confirmed } = parsed.data;
  if (actions.some((action) => action.kind === "add_emails") && !confirmed) {
    return NextResponse.json({ error: "Please confirm that these people agreed to receive your emails." }, { status: 400 });
  }

  const groupIds = new Map<string, string>();
  const templateIds = new Map<string, string>();
  const results: Array<{ label: string; ok: boolean; detail: string }> = [];

  for (const action of actions) {
    const label = describeAction(action);
    if (action.kind === "create_template") {
      const { data, error } = await context.supabase.from("email_templates").insert({
        workspace_id: context.workspaceId,
        created_by: context.userId,
        name: action.name,
        subject: action.subject,
        category: "General",
        html_body: plainTextToHtml(action.body),
        text_body: action.body,
        active: true,
      }).select("id").single();
      if (error || !data) {
        results.push({ label, ok: false, detail: "Could not create the template." });
        break;
      }
      templateIds.set(action.name.toLowerCase(), data.id);
      results.push({ label, ok: true, detail: "Template saved." });
    } else if (action.kind === "add_emails") {
      let groupId = action.group_id;
      if (groupId) {
        const { data } = await context.supabase.from("contact_groups").select("id")
          .eq("workspace_id", context.workspaceId).eq("id", groupId).maybeSingle();
        if (!data) groupId = null;
      }
      if (!groupId) {
        const group = await findOrCreateGroup(context, action.group_name, true);
        if (!group.ok) {
          results.push({ label, ok: false, detail: group.error });
          break;
        }
        groupId = group.data.id;
      }
      const added = await addEmailsToGroup(context, groupId, action.emails.map((email) => ({ email })));
      if (!added.ok) {
        results.push({ label, ok: false, detail: added.error });
        break;
      }
      groupIds.set(action.group_name.toLowerCase(), groupId);
      const skipped = added.data.skipped_unsubscribed + added.data.skipped_suppressed;
      results.push({ label, ok: true, detail: `${added.data.added} added${added.data.already_in_group ? `, ${added.data.already_in_group} were already there` : ""}${skipped ? `, ${skipped} unsubscribed/bounced earlier and will be skipped` : ""}.` });
    } else {
      const groupId = groupIds.get(action.group_name.toLowerCase()) ?? action.group_id;
      const templateId = templateIds.get(action.template_name.toLowerCase()) ?? action.template_id;
      if (!groupId || !templateId) {
        results.push({ label, ok: false, detail: "The group or template for this send was not found." });
        break;
      }
      const sent = await sendTemplateToGroup(context, {
        group_id: groupId,
        template_id: templateId,
        max_recipients: action.max_recipients,
        scheduled_at: action.scheduled_at,
        timezone: parsed.data.timezone,
      });
      if (!sent.ok) {
        results.push({ label, ok: false, detail: sent.error });
        break;
      }
      results.push({
        label,
        ok: true,
        detail: action.scheduled_at
          ? `Scheduled for ${sent.data.recipient_count ?? "the"} people.`
          : `Started: ${sent.data.recipient_count ?? "the"} emails are going out. Progress is on the “Send to group” page.`,
      });
    }
  }
  return NextResponse.json({ results, ok: results.length === actions.length && results.every((result) => result.ok) });
}
