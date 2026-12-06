import { NextResponse } from "next/server";
import { getApiContext } from "@/lib/api-context";
import { getRecipientEligibility, hasDocumentedMarketingConsent } from "@/lib/delivery-policy";

const categories = ["Marketing", "Product", "Lifecycle", "Transactional", "Welcome", "Follow-up", "Notification", "General"];

export async function GET(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

  const url = new URL(request.url);
  const emails = Array.from(new Set(url.searchParams.getAll("email").map((email) => email.trim().toLowerCase())));
  if (emails.length > 5) return NextResponse.json({ error: "A maximum of 5 recipients can be checked." }, { status: 400 });
  const requestedCategory = url.searchParams.get("category") || "General";
  if (!categories.includes(requestedCategory)) return NextResponse.json({ error: "Invalid email category." }, { status: 400 });
  const templateId = url.searchParams.get("templateId");
  let category = requestedCategory;
  if (templateId) {
    const { data: template, error } = await context.supabase.from("email_templates")
      .select("category").eq("id", templateId).eq("workspace_id", context.workspaceId)
      .eq("active", true).is("deleted_at", null).maybeSingle();
    if (error) return NextResponse.json({ error: "Could not verify the selected template." }, { status: 500 });
    if (!template) return NextResponse.json({ error: "Active template not found in this workspace." }, { status: 404 });
    category = template.category;
  }
  if (!emails.length) return NextResponse.json({ data: [], summary: { total: 0, eligible: 0, suppressed: 0, invalid: 0 } });

  const validEmails = emails.filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
  const [contactsResult, suppressionsResult] = await Promise.all([
    validEmails.length
      ? context.supabase.from("contacts")
        .select("id, email, first_name, last_name, consent_status, consent_source, consent_at, consent_evidence, consent_withdrawn_at, status")
        .eq("workspace_id", context.workspaceId).in("email", validEmails).is("deleted_at", null)
      : Promise.resolve({ data: [], error: null }),
    validEmails.length
      ? context.supabase.from("suppression_list")
        .select("email, reason").eq("workspace_id", context.workspaceId).in("email", validEmails)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (contactsResult.error || suppressionsResult.error) {
    return NextResponse.json({ error: "Could not evaluate contact eligibility." }, { status: 500 });
  }
  const contacts = new Map((contactsResult.data ?? []).map((contact) => [contact.email.toLowerCase(), contact]));
  const suppressionReasons = new Map((suppressionsResult.data ?? []).map((entry) => [entry.email.toLowerCase(), entry.reason]));
  const requiresMarketingConsent = !["transactional", "notification"].includes(category.toLowerCase());
  const transactionalReference = url.searchParams.get("transactionalReference") || "";

  const data = emails.map((email) => {
    const contact = contacts.get(email) ?? null;
    const result = getRecipientEligibility({
      email,
      contact,
      suppressionReason: suppressionReasons.get(email) ?? null,
      requiresMarketingConsent,
      transactionalReference,
    });
    return {
      email,
      ...result,
      contact_id: contact?.id ?? null,
      name: contact ? [contact.first_name, contact.last_name].filter(Boolean).join(" ") : null,
      consent_status: contact?.consent_status ?? null,
      consent_source: contact?.consent_source ?? null,
      consent_at: contact?.consent_at ?? null,
      consent_evidence: contact?.consent_evidence ?? null,
      has_documented_consent: hasDocumentedMarketingConsent(contact),
      suppression_reason: suppressionReasons.get(email) ?? null,
    };
  });
  const summary = data.reduce((counts, recipient) => {
    counts.total += 1;
    counts[recipient.status as "eligible" | "suppressed" | "invalid"] += 1;
    return counts;
  }, { total: 0, eligible: 0, suppressed: 0, invalid: 0 });
  return NextResponse.json({ data, summary, category, requiresMarketingConsent });
}
