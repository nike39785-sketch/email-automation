import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const requestSchema = z.object({ token: z.string().min(32).max(256) }).strict();

export async function POST(request: Request) {
  let tokenValue = new URL(request.url).searchParams.get("token") || "";
  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const parsedBody = requestSchema.safeParse(await request.json().catch(() => null));
    if (parsedBody.success) tokenValue = parsedBody.data.token;
  } else if (contentType.includes("application/x-www-form-urlencoded") || contentType.includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    if (form?.get("List-Unsubscribe") !== "One-Click") {
      return NextResponse.json({ error: "Invalid one-click unsubscribe request." }, { status: 400 });
    }
  } else if (!tokenValue) {
    return NextResponse.json({ error: "Invalid unsubscribe token." }, { status: 400 });
  }
  const parsed = requestSchema.safeParse({ token: tokenValue });
  if (!parsed.success) return NextResponse.json({ error: "Invalid unsubscribe token." }, { status: 400 });
  const tokenHash = createHash("sha256").update(parsed.data.token).digest("hex");
  const admin = createSupabaseAdminClient();
  const { data: token, error } = await admin.from("unsubscribe_tokens")
    .select("id, workspace_id, contact_id, email, expires_at, used_at")
    .eq("token_hash", tokenHash).maybeSingle();
  if (error || !token) return NextResponse.json({ error: "Unsubscribe link is invalid or expired." }, { status: 404 });
  if (token.expires_at && new Date(token.expires_at).getTime() < Date.now()) {
    return NextResponse.json({ error: "Unsubscribe link is invalid or expired." }, { status: 410 });
  }
  if (token.used_at) return NextResponse.json({ ok: true, message: "This address is already unsubscribed." });

  const now = new Date().toISOString();
  const { error: suppressionError } = await admin.from("suppression_list").upsert({
    workspace_id: token.workspace_id,
    email: token.email.toLowerCase(),
    reason: "unsubscribe",
    source: "unsubscribe_link",
  }, { onConflict: "workspace_id,email", ignoreDuplicates: true });
  if (suppressionError) return NextResponse.json({ error: "Could not apply unsubscribe." }, { status: 500 });

  if (token.contact_id) {
    const { error: contactError } = await admin.rpc("record_contact_consent", {
      p_workspace_id: token.workspace_id,
      p_contact_id: token.contact_id,
      p_user_id: null,
      p_action: "withdrawn",
      p_consent_source: "unsubscribe_link",
      p_evidence: `unsubscribe_token:${token.id}`,
    });
    if (contactError) return NextResponse.json({ error: "Could not update contact preferences." }, { status: 500 });
  }
  await admin.from("email_preferences").upsert({
    workspace_id: token.workspace_id,
    email: token.email.toLowerCase(),
    preferences: { marketing: false, reason: "unsubscribe" },
    updated_at: now,
  }, { onConflict: "workspace_id,email" });
  const { error: tokenError } = await admin.from("unsubscribe_tokens").update({ used_at: now }).eq("id", token.id);
  if (tokenError) return NextResponse.json({ error: "Could not complete unsubscribe." }, { status: 500 });
  return NextResponse.json({ ok: true, message: "You have been unsubscribed." });
}
