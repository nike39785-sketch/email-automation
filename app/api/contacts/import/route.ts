import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasEditAccess } from "@/lib/api-context";

const importSchema = z.object({
  contacts: z.array(z.object({
    email: z.string().email().transform((email) => email.toLowerCase()),
    first_name: z.string().max(120).optional(),
    last_name: z.string().max(120).optional(),
    company: z.string().max(200).optional(),
    phone: z.string().max(60).optional(),
  }).strict()).min(1).max(500),
}).strict();

export async function POST(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot import contacts." }, { status: 403 });
  const parsed = importSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid CSV contact batch.", details: parsed.error.flatten() }, { status: 400 });
  const contacts = Array.from(new Map(parsed.data.contacts.map((contact) => [contact.email, contact])).values());
  const { data, error } = await context.supabase.from("contacts").upsert(
    contacts.map((contact) => ({
      workspace_id: context.workspaceId,
      ...contact,
      consent_status: "pending",
      consent_source: "csv_import",
    })),
    { onConflict: "workspace_id,email", ignoreDuplicates: true },
  ).select("id");
  if (error) return NextResponse.json({ error: "Could not import contacts." }, { status: 400 });
  return NextResponse.json({
    imported: data?.length ?? 0,
    skippedDuplicates: contacts.length - (data?.length ?? 0),
    consentStatus: "pending",
  }, { status: 201 });
}
