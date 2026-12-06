import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasEditAccess } from "@/lib/api-context";
import { zonedDateTimeToUtc } from "@/lib/date-time";
import {
  assistantTools, buildSystemPrompt, describeAction, latestPastedEmails, looksLikeRomanUrdu, redactEmails,
  type AssistantAction, type ChatMessage,
} from "@/lib/assistant";
import { groupNameProblem, resolveSender } from "@/lib/group-actions";

export const maxDuration = 60;

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const MAX_TOOL_ROUNDS = 6;

const requestSchema = z.object({
  messages: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().max(400000),
  }).strict()).min(1).max(40),
  timezone: z.string().max(100).optional(),
}).strict();

type GroqToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
type GroqMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: GroqToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

function validTimezone(value: string | undefined): string {
  if (!value) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value;
  } catch {
    return "UTC";
  }
}

// Groq retires models from time to time; if one disappears, the next one is tried.
const FALLBACK_MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"];

async function callGroqModel(apiKey: string, model: string, messages: GroqMessage[]) {
  return fetch(GROQ_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model,
      messages,
      tools: assistantTools,
      tool_choice: "auto",
      temperature: 0.2,
      max_completion_tokens: 4096,
      ...(model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {}),
    }),
    signal: AbortSignal.timeout(45000),
  });
}

let workingModel: string | null = null;

async function callGroq(apiKey: string, preferredModel: string | undefined, messages: GroqMessage[]) {
  const candidates = Array.from(new Set([workingModel, preferredModel, ...FALLBACK_MODELS].filter(Boolean) as string[]));
  let response: Response | null = null;
  for (const model of candidates) {
    response = await callGroqModel(apiKey, model, messages);
    if (response.status === 404 || response.status === 400) {
      const body = await response.clone().text();
      if (/model_not_found|model_decommissioned|does not exist|decommissioned/i.test(body)) continue;
    }
    // Each model has its own free-tier limit, so a rate-limited model falls through to the next one.
    if (response.status === 429) continue;
    if (response.ok) workingModel = model;
    break;
  }
  if (!response) throw new Error("No AI model is available.");
  if (!response.ok) {
    if (response.status === 401) throw new Error("The Groq API key was rejected. Check GROQ_API_KEY in .env.local.");
    if (response.status === 429) throw new Error("Groq's free limit was reached for now. Wait a minute and try again.");
    throw new Error(`The AI service returned an error (${response.status}). Try again.`);
  }
  const result = await response.json();
  return result.choices?.[0]?.message as { content: string | null; tool_calls?: GroqToolCall[] } | undefined;
}

export async function POST(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot use the assistant." }, { status: 403 });
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json({ error: "The AI assistant is not set up. Add GROQ_API_KEY to .env.local and restart the app." }, { status: 503 });
  }
  const model = process.env.GROQ_MODEL?.trim() || undefined;

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Message is too long or invalid." }, { status: 400 });
  const history: ChatMessage[] = parsed.data.messages;
  const timezone = validTimezone(parsed.data.timezone);
  const pastedEmails = latestPastedEmails(history);

  const [{ data: groupRows }, { data: templateRows }] = await Promise.all([
    context.supabase.from("contact_groups").select("id, name").eq("workspace_id", context.workspaceId).order("name").limit(100),
    context.supabase.from("email_templates").select("id, name, subject, category")
      .eq("workspace_id", context.workspaceId).eq("active", true).is("deleted_at", null).order("name").limit(100),
  ]);
  const groups = await Promise.all((groupRows ?? []).map(async (group) => {
    const { data } = await context.supabase.rpc("group_audience_summary", { p_workspace_id: context.workspaceId, p_group_id: group.id });
    return { ...group, total: Number(data?.total) || 0, ready: Number(data?.ready) || 0 };
  }));
  const templates = (templateRows ?? []).filter((template) => !["transactional", "notification"].includes(String(template.category).toLowerCase()));
  const findGroup = (name: string) => groups.find((group) => group.name.toLowerCase() === name.trim().toLowerCase());
  const findTemplate = (name: string) => templates.find((template) => template.name === name.trim())
    ?? templates.find((template) => template.name.toLowerCase() === name.trim().toLowerCase());
  const sameNameTemplates = (name: string) => templates.filter((template) => template.name.toLowerCase() === name.trim().toLowerCase());

  const sender = await resolveSender(context);
  const actions: AssistantAction[] = [];
  const pendingGroupNames = new Set<string>();
  const pendingTemplateNames = new Set<string>();

  function runTool(name: string, rawArguments: string): string {
    let args: Record<string, unknown>;
    try {
      args = JSON.parse(rawArguments || "{}");
    } catch {
      return JSON.stringify({ error: "Arguments were not valid JSON." });
    }
    if (name === "propose_add_emails") {
      const groupName = String(args.group_name ?? "").trim();
      const problem = groupNameProblem(groupName);
      if (problem) return JSON.stringify({ error: problem });
      if (!pastedEmails.length) return JSON.stringify({ error: "The user has not pasted any email addresses yet. Ask them to paste the emails." });
      const existing = findGroup(groupName);
      actions.push({ kind: "add_emails", group_id: existing?.id ?? null, group_name: existing?.name ?? groupName, emails: pastedEmails });
      pendingGroupNames.add(groupName.toLowerCase());
      return JSON.stringify({ status: "prepared", group: existing ? "existing" : "new", email_count: pastedEmails.length });
    }
    if (name === "propose_create_template") {
      const action = { kind: "create_template" as const, name: String(args.name ?? "").trim(), subject: String(args.subject ?? "").trim(), body: String(args.body ?? "").trim() };
      if (!action.name || !action.subject || !action.body) return JSON.stringify({ error: "Template needs a name, subject and body." });
      if (findTemplate(action.name)) return JSON.stringify({ error: `A template called "${action.name}" already exists. Use it or choose another name.` });
      actions.push(action);
      pendingTemplateNames.add(action.name.toLowerCase());
      return JSON.stringify({ status: "prepared" });
    }
    if (name === "propose_send") {
      if (!sender.ok) return JSON.stringify({ error: `Sending is not possible yet: ${sender.error} (Sidebar → Setup → SMTP.)` });
      const groupName = String(args.group_name ?? "").trim();
      const templateName = String(args.template_name ?? "").trim();
      const group = findGroup(groupName);
      const twins = sameNameTemplates(templateName);
      if (twins.length > 1 && !twins.some((item) => item.name === templateName)) {
        return JSON.stringify({ error: `More than one template matches "${templateName}": ${twins.map((item) => `"${item.name}" (subject: ${item.subject})`).join(", ")}. Ask the user which one.` });
      }
      const template = findTemplate(templateName);
      if (!group && !pendingGroupNames.has(groupName.toLowerCase())) return JSON.stringify({ error: `No group called "${groupName}".` });
      if (!template && !pendingTemplateNames.has(templateName.toLowerCase())) return JSON.stringify({ error: `No usable template called "${templateName}".` });
      if (group && !pendingGroupNames.has(groupName.toLowerCase()) && group.ready === 0) {
        return JSON.stringify({ error: `Nobody in group "${group.name}" can receive email right now.` });
      }
      let scheduledAt: string | null = null;
      if (typeof args.send_at_local === "string" && args.send_at_local.trim()) {
        const [date, time] = args.send_at_local.trim().split("T");
        try {
          const when = zonedDateTimeToUtc(date, (time || "").slice(0, 5), timezone);
          if (when.getTime() <= Date.now()) return JSON.stringify({ error: "That time is in the past." });
          scheduledAt = when.toISOString();
        } catch {
          return JSON.stringify({ error: "Could not understand the send time; use YYYY-MM-DDTHH:mm." });
        }
      }
      const maxRecipients = Number.isInteger(args.max_recipients) && Number(args.max_recipients) > 0 ? Number(args.max_recipients) : null;
      actions.push({
        kind: "send",
        group_id: group?.id ?? null,
        group_name: group?.name ?? groupName,
        template_id: template?.id ?? null,
        template_name: template?.name ?? templateName,
        max_recipients: maxRecipients,
        scheduled_at: scheduledAt,
      });
      return JSON.stringify({ status: "prepared", ready_people: group?.ready ?? "will be known after the group is created" });
    }
    return JSON.stringify({ error: "Unknown tool." });
  }

  const messages: GroqMessage[] = [
    { role: "system", content: buildSystemPrompt({ groups, templates, timezone, now: new Date().toLocaleString("sv-SE", { timeZone: timezone }) }) },
    ...history.slice(-20).map((message) => ({ role: message.role, content: redactEmails(message.content).slice(0, 8000) }) as GroqMessage),
    {
      role: "system",
      content: looksLikeRomanUrdu(history[history.length - 1].content)
        ? "The user's last message is Roman Urdu. Reply ONLY in Roman Urdu written in English letters (for example: \"Group 'Dost' 2 emails ke saath tayyar hai, Confirm dabayein.\"). Do not reply in English and never use Urdu script."
        : "The user's last message is English. Reply in English.",
    },
  ];

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      const reply = await callGroq(apiKey, model, messages);
      if (!reply) throw new Error("The AI service returned an empty reply.");
      if (!reply.tool_calls?.length) {
        return NextResponse.json({
          reply: reply.content?.trim() || (actions.length ? "Ready. Check the actions below and press Confirm." : "Okay."),
          actions,
          action_labels: actions.map(describeAction),
        });
      }
      messages.push({ role: "assistant", content: reply.content ?? null, tool_calls: reply.tool_calls });
      for (const call of reply.tool_calls) {
        messages.push({ role: "tool", tool_call_id: call.id, content: runTool(call.function.name, call.function.arguments) });
      }
    }
    return NextResponse.json({
      reply: actions.length ? "Ready. Check the actions below and press Confirm." : "Sorry, I could not finish that. Please say it more simply.",
      actions,
      action_labels: actions.map(describeAction),
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The AI assistant failed." }, { status: 502 });
  }
}
