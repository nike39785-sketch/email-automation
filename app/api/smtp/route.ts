import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasAdminAccess } from "@/lib/api-context";
import { decryptSecret, encryptSecret } from "@/lib/smtp-crypto";
import { createSmtpTransport, getEnvironmentSmtpCredentials, getSenderAddress } from "@/lib/smtp";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const smtpSchema = z.object({
  username: z.string().trim().max(320).optional().default(""),
  password: z.string().max(2048).optional().default(""),
  senderName: z.string().trim().max(120).optional().default(""),
  senderEmail: z.string().trim().email().optional().or(z.literal("")).default(""),
  replyToEmail: z.string().trim().email().optional().or(z.literal("")).default(""),
  enabled: z.boolean().default(false),
}).strict();

export async function GET() {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { data, error } = await context.supabase.from("smtp_accounts")
    .select("id, provider, host, port, username, sender_name, sender_email, reply_to_email, enabled, last_tested_at, last_test_ok, last_test_error, updated_at")
    .eq("workspace_id", context.workspaceId).maybeSingle();
  if (error) return NextResponse.json({ error: "Could not load SMTP configuration." }, { status: 500 });
  if (data) return NextResponse.json({ data: { ...data, source: "workspace" } });

  const credentials = getEnvironmentSmtpCredentials();
  const sender = (() => {
    try {
      return getSenderAddress();
    } catch {
      return null;
    }
  })();
  if (!credentials.user && !sender?.email) return NextResponse.json({ data: null });
  return NextResponse.json({
    data: {
      id: "environment",
      provider: "brevo",
      host: credentials.host,
      port: credentials.port,
      username: credentials.user,
      sender_name: sender?.name || "",
      sender_email: sender?.email || "",
      reply_to_email: null,
      enabled: Boolean(credentials.user && credentials.password && sender?.email),
      last_tested_at: null,
      last_test_ok: null,
      last_test_error: null,
      updated_at: null,
      source: "environment",
    },
  });
}

export async function POST(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasAdminAccess(context.role)) return NextResponse.json({ error: "Workspace admin role required." }, { status: 403 });

  const body = await request.json().catch(() => null);
  const parsed = smtpSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid SMTP configuration." }, { status: 400 });
  const admin = createSupabaseAdminClient();
  const { data: existing, error: existingError } = await admin.from("smtp_accounts")
    .select("username, encrypted_password, sender_name, sender_email, reply_to_email")
    .eq("workspace_id", context.workspaceId).eq("provider", "brevo").maybeSingle();
  if (existingError) return NextResponse.json({ error: "Could not load existing SMTP settings." }, { status: 500 });

  const environmentCredentials = getEnvironmentSmtpCredentials();
  const environmentSender = (() => {
    try {
      return getSenderAddress();
    } catch {
      return null;
    }
  })();
  const username = parsed.data.username || existing?.username || environmentCredentials.user;
  const senderName = parsed.data.senderName || existing?.sender_name || environmentSender?.name || "";
  const senderEmail = parsed.data.senderEmail || existing?.sender_email || environmentSender?.email || "";
  const replyToEmail = parsed.data.replyToEmail || null;
  const suppliedPassword = parsed.data.password;
  let smtpPassword: string;
  let encryptedPassword: string | undefined;
  try {
    if (suppliedPassword) {
      smtpPassword = suppliedPassword;
      encryptedPassword = encryptSecret(suppliedPassword);
    } else if (existing?.encrypted_password) {
      smtpPassword = decryptSecret(existing.encrypted_password);
      encryptedPassword = existing.encrypted_password;
    } else if (environmentCredentials.password) {
      smtpPassword = environmentCredentials.password;
      encryptedPassword = encryptSecret(smtpPassword);
    } else {
      return NextResponse.json({
        error: "Enter an SMTP key or configure BREVO_SMTP_KEY on the server. An existing saved key was not changed.",
      }, { status: 400 });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return NextResponse.json({
      error: message.includes("ENCRYPTION_KEY")
        ? message
        : "Could not securely read or encrypt the SMTP key. Check the server-side encryption configuration.",
    }, { status: 503 });
  }

  if (!username || !senderName || !senderEmail) {
    return NextResponse.json({
      error: "SMTP username, sender name, and verified sender email are required. Set them in this form or server environment.",
    }, { status: 400 });
  }

  let transport: ReturnType<typeof createSmtpTransport> | undefined;
  let connectionError: string | null = null;
  try {
    transport = createSmtpTransport({
      host: "smtp-relay.brevo.com",
      port: 587,
      user: username,
      password: smtpPassword,
    });
    await transport.verify();
  } catch {
    connectionError = "SMTP connection verification failed. Check the Brevo SMTP username/key and try again.";
  } finally {
    transport?.close();
  }

  if (connectionError && existing && suppliedPassword) {
    return NextResponse.json({
      error: connectionError,
      saved: false,
      existingSettingsPreserved: true,
    }, { status: 502 });
  }

  const testedAt = new Date().toISOString();
  const values = {
    workspace_id: context.workspaceId,
    provider: "brevo",
    host: "smtp-relay.brevo.com",
    port: 587,
    username,
    ...(encryptedPassword ? { encrypted_password: encryptedPassword } : {}),
    sender_name: senderName,
    sender_email: senderEmail.toLowerCase(),
    reply_to_email: replyToEmail?.toLowerCase() || (parsed.data.replyToEmail === "" ? null : existing?.reply_to_email || null),
    enabled: parsed.data.enabled && !connectionError,
    last_tested_at: testedAt,
    last_test_ok: !connectionError,
    last_test_error: connectionError,
    created_by: context.userId,
  };
  const { data, error } = await admin.from("smtp_accounts").upsert(values, { onConflict: "workspace_id,provider" })
    .select("id, provider, host, port, username, sender_name, sender_email, reply_to_email, enabled, last_tested_at, last_test_ok, last_test_error, updated_at")
    .single();

  if (error) return NextResponse.json({ error: "Could not save SMTP configuration." }, { status: 400 });
  return NextResponse.json({
    data: { ...data, source: "workspace" },
    connectionOk: !connectionError,
    message: connectionError
      ? "Settings were saved securely, but SMTP verification failed; sending is disabled."
      : "SMTP settings saved securely and connection verified.",
  }, { status: 200 });
}

export async function DELETE() {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasAdminAccess(context.role)) return NextResponse.json({ error: "Workspace admin role required." }, { status: 403 });
  const { error } = await context.supabase.from("smtp_accounts")
    .delete().eq("workspace_id", context.workspaceId).eq("provider", "brevo");
  if (error) return NextResponse.json({ error: "Could not disconnect SMTP configuration." }, { status: 400 });
  return NextResponse.json({ ok: true });
}
