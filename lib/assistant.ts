import { z } from "zod";

export const EMAIL_PATTERN = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export type ChatMessage = { role: "user" | "assistant"; content: string };

export const assistantActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("create_template"),
    name: z.string().trim().min(1).max(120),
    subject: z.string().trim().min(1).max(500),
    body: z.string().trim().min(1).max(50000),
  }).strict(),
  z.object({
    kind: z.literal("add_emails"),
    group_id: z.string().uuid().nullable(),
    group_name: z.string().trim().min(1).max(120),
    emails: z.array(z.string().trim().email().max(320)).min(1).max(20000),
  }).strict(),
  z.object({
    kind: z.literal("send"),
    group_id: z.string().uuid().nullable(),
    group_name: z.string().trim().min(1).max(120),
    template_id: z.string().uuid().nullable(),
    template_name: z.string().trim().min(1).max(120),
    max_recipients: z.number().int().min(1).max(100000).nullable(),
    scheduled_at: z.string().datetime().nullable(),
  }).strict(),
]);

export type AssistantAction = z.infer<typeof assistantActionSchema>;

/** Unique, lower-cased email addresses found in a piece of text. */
export function extractEmails(text: string): string[] {
  return Array.from(new Set((text.match(EMAIL_PATTERN) ?? []).map((email) => email.toLowerCase())));
}

/**
 * Removes email addresses from a message before it is sent to the AI provider,
 * replacing them with a short note. The addresses stay on our server.
 */
export function redactEmails(text: string): string {
  const count = extractEmails(text).length;
  if (count === 0) return text;
  const stripped = text.replace(EMAIL_PATTERN, "").replace(/[ \t]*[,;]+[ \t]*/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return `${stripped}\n\n[The user pasted ${count} email address${count === 1 ? "" : "es"} here. They are kept on the server; use use_pasted_emails=true to add them to a group.]`;
}

/** Email addresses from the most recent user message that contains any. */
export function latestPastedEmails(messages: ChatMessage[]): string[] {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role !== "user") continue;
    const emails = extractEmails(messages[index].content);
    if (emails.length) return emails;
  }
  return [];
}

export function describeAction(action: AssistantAction): string {
  switch (action.kind) {
    case "create_template":
      return `Create template “${action.name}” (subject: ${action.subject})`;
    case "add_emails":
      return action.group_id
        ? `Add ${action.emails.length} email${action.emails.length === 1 ? "" : "s"} to group “${action.group_name}”`
        : `Create group “${action.group_name}” with ${action.emails.length} email${action.emails.length === 1 ? "" : "s"}`;
    case "send":
      return `Send template “${action.template_name}” to group “${action.group_name}”${action.max_recipients ? ` (first ${action.max_recipients} people)` : ""}${action.scheduled_at ? ` at ${new Date(action.scheduled_at).toLocaleString()}` : " now"}`;
  }
}

export const assistantTools = [
  {
    type: "function",
    function: {
      name: "propose_add_emails",
      description: "Prepare adding email addresses to a group. Creates the group if no group has that name. Nothing happens until the user presses Confirm.",
      parameters: {
        type: "object",
        properties: {
          group_name: { type: "string", description: "Existing group name, or a short new name such as 'Customers'. Never an email address." },
          use_pasted_emails: { type: "boolean", description: "true to use the email addresses the user pasted in their latest message that contained emails." },
        },
        required: ["group_name", "use_pasted_emails"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_create_template",
      description: "Prepare a new email template. Body is plain text; {{first_name}}, {{last_name}}, {{email}}, {{company}} are replaced per person. Nothing happens until the user presses Confirm.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string" },
          subject: { type: "string" },
          body: { type: "string" },
        },
        required: ["name", "subject", "body"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_send",
      description: "Prepare sending a saved template to everyone in a group who can receive email. The group and template may be ones prepared earlier in this same reply. Nothing is sent until the user presses Confirm.",
      parameters: {
        type: "object",
        properties: {
          group_name: { type: "string" },
          template_name: { type: "string" },
          max_recipients: { type: "integer", description: "Only if the user asked to email just the first N people." },
          send_at_local: { type: "string", description: "Only for a later send: local date-time 'YYYY-MM-DDTHH:mm' in the user's timezone." },
        },
        required: ["group_name", "template_name"],
      },
    },
  },
] as const;

export function buildSystemPrompt(input: {
  groups: Array<{ name: string; total: number; ready: number }>;
  templates: Array<{ name: string; subject: string }>;
  timezone: string;
  now: string;
}): string {
  const groups = input.groups.length
    ? input.groups.map((group) => `- "${group.name}": ${group.total} people, ${group.ready} can receive email`).join("\n")
    : "(no groups yet)";
  const templates = input.templates.length
    ? input.templates.map((template) => `- "${template.name}" — subject: ${template.subject}`).join("\n")
    : "(no templates yet)";
  return `You are the email assistant inside an email-sending app. You help the user make groups of email addresses, write templates, and send a template to a group.

Rules:
- Language: reply in the user's language AND script. If the user writes Urdu/Hindi in English letters (Roman Urdu, e.g. "ye emails hain, bhej do"), reply in Roman Urdu using English letters only — never Urdu or Hindi script. If they write English, reply in English. Keep replies short (1–3 sentences).
- You cannot do anything yourself. You only PREPARE actions with the propose_* tools; the app then shows a Confirm button. Never say something was created, added or sent — say it is ready and they should press Confirm.
- Template names are case-sensitive; if two templates differ only by capital letters, ask which one (mention their subjects).
- Email addresses the user pastes are removed from the chat for privacy; you only see a note with how many there were. To use them call propose_add_emails with use_pasted_emails=true.
- A group name must be a short label (e.g. "Customers"), never an email address. If the user gave no name, invent a sensible one (e.g. "List ${input.now.slice(0, 10)}") and mention it.
- When the user says "send template X to these emails": call propose_add_emails (new group) and then propose_send for that group, in the same reply.
- Use only template names that exist below or that you prepare with propose_create_template in this reply. If the template the user named is unclear, ask which one.
- People who unsubscribed or bounced are skipped automatically; every email gets an unsubscribe link.
- If a tool returns an error, explain it simply and suggest the fix.

Current date/time: ${input.now} (user timezone ${input.timezone}).

Groups:
${groups}

Templates:
${templates}`;
}

const ROMAN_URDU_WORDS = new Set([
  "hai", "hain", "ho", "ko", "ka", "ki", "ke", "kar", "karo", "kardo", "do", "dena", "bana", "banao", "bhej", "bhejo", "bhejna",
  "mein", "mai", "aur", "ye", "yeh", "wo", "woh", "wala", "wali", "naam", "sab", "sirf", "pehle", "kal", "aaj", "subah", "shaam",
  "baje", "mujhe", "hum", "aap", "kya", "kia", "nahi", "chahiye", "saath", "unko", "inko", "in", "un", "daal", "dalo", "rakh",
]);

/** Rough check whether a message is Roman Urdu (Urdu/Hindi written in English letters). */
export function looksLikeRomanUrdu(text: string): boolean {
  const words = text.toLowerCase().replace(EMAIL_PATTERN, " ").match(/[a-z]+/g) ?? [];
  if (words.length === 0) return false;
  const hits = words.filter((word) => ROMAN_URDU_WORDS.has(word)).length;
  return hits >= 2 && hits / words.length >= 0.15;
}
