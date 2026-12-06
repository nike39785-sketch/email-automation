import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const parsed = z.object({ token: z.string().min(32).max(256) }).strict()
    .safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid invitation token." }, { status: 400 });
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return NextResponse.json({ error: "Sign in with the invited email address to accept." }, { status: 401 });

  const tokenHash = createHash("sha256").update(parsed.data.token).digest("hex");
  const admin = createSupabaseAdminClient();
  const { data: invitation, error } = await admin.from("workspace_invitations")
    .select("id, workspace_id, email, role, expires_at, accepted_at")
    .eq("token_hash", tokenHash).maybeSingle();
  if (error || !invitation) return NextResponse.json({ error: "Invitation is invalid or expired." }, { status: 404 });
  if (invitation.accepted_at || new Date(invitation.expires_at).getTime() < Date.now()) {
    return NextResponse.json({ error: "Invitation is already used or expired." }, { status: 410 });
  }
  if (invitation.email.toLowerCase() !== user.email.toLowerCase()) {
    return NextResponse.json({ error: "Sign in using the email address that received this invitation." }, { status: 403 });
  }
  const { error: memberError } = await admin.from("workspace_members").upsert({
    workspace_id: invitation.workspace_id,
    user_id: user.id,
    role: invitation.role,
  }, { onConflict: "workspace_id,user_id", ignoreDuplicates: true });
  if (memberError) return NextResponse.json({ error: "Could not add you to this workspace." }, { status: 500 });
  const { error: updateError } = await admin.from("workspace_invitations")
    .update({ accepted_at: new Date().toISOString() }).eq("id", invitation.id);
  if (updateError) return NextResponse.json({ error: "Membership was added but invitation state could not be updated." }, { status: 500 });
  return NextResponse.json({ ok: true, workspaceId: invitation.workspace_id });
}
