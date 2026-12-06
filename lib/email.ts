export type TemplateVariableMap = Record<string, string>;

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(value: string): boolean {
  return EMAIL_REGEX.test(value.trim());
}

export function parseEmails(value: string): { valid: string[]; invalid: string[] } {
  const list = value
    .split(/[\n,;\s]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);

  const valid: string[] = [];
  const invalid: string[] = [];

  for (const item of list) {
    if (isValidEmail(item)) {
      valid.push(item.toLowerCase());
    } else {
      invalid.push(item);
    }
  }

  return {
    valid: Array.from(new Set(valid)),
    invalid,
  };
}

export type CsvContact = {
  email: string;
  first_name?: string;
  last_name?: string;
  company?: string;
  phone?: string;
};

function parseCsvRow(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === "\"" && quoted && line[index + 1] === "\"") {
      cell += "\"";
      index += 1;
    } else if (character === "\"") {
      quoted = !quoted;
    } else if (character === "," && !quoted) {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += character;
    }
  }
  cells.push(cell.trim());
  return cells;
}

export function parseCsvContacts(value: string): { valid: CsvContact[]; invalid: string[] } {
  const lines = value.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) return { valid: [], invalid: [] };
  const firstRow = parseCsvRow(lines[0]).map((cell) => cell.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  const emailColumn = firstRow.findIndex((column) => ["email", "email_address", "e-mail"].includes(column));
  const hasHeader = emailColumn >= 0;
  const headers = hasHeader ? firstRow : ["email"];
  const rows = hasHeader ? lines.slice(1) : lines;
  const valid: CsvContact[] = [];
  const invalid: string[] = [];

  for (const line of rows) {
    const cells = parseCsvRow(line);
    const email = (cells[hasHeader ? emailColumn : 0] || "").trim().toLowerCase();
    if (!isValidEmail(email)) {
      invalid.push(email || line);
      continue;
    }
    const contact: CsvContact = { email };
    const mapping: Array<[keyof Omit<CsvContact, "email">, string[]]> = [
      ["first_name", ["first_name", "firstname"]],
      ["last_name", ["last_name", "lastname"]],
      ["company", ["company", "organization"]],
      ["phone", ["phone", "phone_number"]],
    ];
    for (const [field, names] of mapping) {
      const column = headers.findIndex((header) => names.includes(header));
      if (column >= 0 && cells[column]?.trim()) contact[field] = cells[column].trim();
    }
    valid.push(contact);
  }

  const deduplicated = Array.from(new Map(valid.map((contact) => [contact.email, contact])).values());
  return { valid: deduplicated, invalid };
}

export function renderTemplate(template: string, values: TemplateVariableMap): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_\-]+)\s*\}\}/g, (_match, key) => {
    return values[key] ?? "";
  });
}

export function calculateQuota(
  dailyLimit: number,
  sentToday: number,
  reserved: number,
  pending: number,
  failed: number,
) {
  const used = sentToday + reserved + pending + failed;
  return {
    dailyLimit,
    sentToday,
    reserved,
    pending,
    failed,
    remaining: Math.max(dailyLimit - used, 0),
    used,
  };
}

export function calculateCampaignEstimate(recipients: number, limit: number) {
  const safeRecipients = Math.max(recipients, 0);
  return {
    recipients: safeRecipients,
    estimatedQuota: Math.min(safeRecipients, limit || safeRecipients),
    oversubscribed: safeRecipients > limit,
  };
}

export function evaluateAutomationCondition(
  condition: string,
  event: string,
  variables: Record<string, unknown> = {},
): boolean {
  const value = variables[event] ?? event;

  if (condition === "delivered") return value === "delivered" || event === "delivered";
  if (condition === "opened") return value === "opened" || event === "opened";
  if (condition === "clicked") return value === "clicked" || event === "clicked";
  if (condition === "bounced") return value === "bounced" || event === "bounced";
  if (condition === "unsubscribed") return value === "unsubscribed" || event === "unsubscribed";
  if (condition === "replied") return value === "replied" || event === "replied";

  return false;
}

export function getRetryDelay(attempt: number): number {
  const base = 1000;
  return Math.min(base * Math.pow(2, attempt), 30000) + Math.round(Math.random() * 250);
}

export function getIdempotencyKey(campaignId: string, recipientId: string): string {
  return `${campaignId}:${recipientId}`;
}
