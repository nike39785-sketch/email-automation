import { randomBytes, createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasAdminAccess } from "@/lib/api-context";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSmtpTransport } from "@/lib/smtp";
import { decryptSecret } from "@/lib/smtp-crypto";

export async function GET() {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { data: members, error } = await context.supabase.from("workspace_members")
    .select("id, user_id, role, created_at").eq("workspace_id", context.workspaceId)
    .order("created_at", { ascending: true });
  if (error) return NextResponse.json({ error: "Could not load workspace members." }, { status: 500 });
  const ids = (members ?? []).map((member) => member.user_id);
  const { data: profiles } = ids.length
    ? await context.supabase.from("profiles").select("id, email, full_name, avatar_url").in("id", ids)
    : { data: [] };
  const profileMap = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
  const { data: invitations, error: inviteError } = await context.supabase.from("workspace_invitations")
    .select("id, email, role, expires_at, accepted_at, created_at")
    .eq("workspace_id", context.workspaceId).order("created_at", { ascending: false });
  if (inviteError) return NextResponse.json({ error: "Could not load workspace invitations." }, { status: 500 });
  return NextResponse.json({
    members: (members ?? []).map((member) => ({ ...member, profile: profileMap.get(member.user_id) ?? null })),
    invitations,
  });
}

export async function POST(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasAdminAccess(context.role)) return NextResponse.json({ error: "Workspace admin role required." }, { status: 403 });
  const parsed = z.object({
    email: z.string().email().transform((email) => email.toLowerCase()),
    role: z.enum(["admin", "member", "viewer"]).default("member"),
  }).strict().safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid invitation." }, { status: 400 });

  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data: invitation, error } = await context.supabase.from("workspace_invitations").insert({
    workspace_id: context.workspaceId,
    email: parsed.data.email,
    role: parsed.data.role,
    token_hash: tokenHash,
    expires_at: expiresAt,
    invited_by: context.userId,
  }).select("id, email, role, expires_at").single();
  if (error) return NextResponse.json({ error: error.code === "23505" ? "An active invitation already exists for that email." : "Could not create invitation." }, { status: 400 });

  const inviteUrl = `${(process.env.APP_URL || new URL(request.url).origin).replace(/\/$/, "")}/accept-invitation?token=${encodeURIComponent(rawToken)}`;
  let emailSent = false;
  try {
    const admin = createSupabaseAdminClient();
    const [{ data: smtpAccount }, { data: workspace }] = await Promise.all([
      admin.from("smtp_accounts").select("host, port, username, encrypted_password, sender_name, sender_email, enabled")
        .eq("workspace_id", context.workspaceId).eq("provider", "brevo").maybeSingle(),
      context.supabase.from("workspaces").select("name").eq("id", context.workspaceId).single(),
    ]);
    if (smtpAccount?.enabled) {
      const transport = createSmtpTransport({
        host: smtpAccount.host,
        port: smtpAccount.port,
        user: smtpAccount.username,
        password: decryptSecret(smtpAccount.encrypted_password),
      });
      await transport.sendMail({
        from: { name: smtpAccount.sender_name, address: smtpAccount.sender_email },
        to: parsed.data.email,
        subject: `Invitation to join ${workspace?.name || "a Qordic workspace"}`,
        text: `You have been invited to join ${workspace?.name || "a Qordic workspace"} as ${parsed.data.role}. Accept the invitation within 7 days: ${inviteUrl}`,
      });
      transport.close();
      emailSent = true;
    }
  } catch {
    emailSent = false;
  }
  return NextResponse.json({ invitation, inviteUrl, emailSent }, { status: 201 });
}
