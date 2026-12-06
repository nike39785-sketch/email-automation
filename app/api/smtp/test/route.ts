import { NextResponse } from "next/server";
import { getApiContext, hasAdminAccess } from "@/lib/api-context";
import { decryptSecret } from "@/lib/smtp-crypto";
import { createSmtpTransport, getEnvironmentSmtpCredentials, getSenderAddress } from "@/lib/smtp";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { smtpTestRequestSchema } from "@/lib/smtp-validation";

export async function POST(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasAdminAccess(context.role)) return NextResponse.json({ error: "Workspace admin role required." }, { status: 403 });
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ ok: false, connected: false, error: "Invalid test request. Send an empty JSON object for connection-only testing." }, { status: 400 });
  }
  const parsedRequest = smtpTestRequestSchema.safeParse(rawBody);
  if (!parsedRequest.success) {
    const invalidRecipient = parsedRequest.error.issues.some((issue) => issue.path[0] === "testRecipient");
    return NextResponse.json({
      ok: false,
      connected: false,
      error: invalidRecipient
        ? "Invalid test recipient. Enter a valid email address or leave it empty to check the connection only."
        : "Invalid SMTP test request.",
    }, { status: 400 });
  }
  let transport: ReturnType<typeof createSmtpTransport> | undefined;
  let admin: ReturnType<typeof createSupabaseAdminClient> | undefined;
  let savedWorkspaceConfig = false;
  let connectionVerified = false;
  try {
    const payload = parsedRequest.data;
    admin = createSupabaseAdminClient();
    const { data: saved, error: savedError } = await admin.from("smtp_accounts")
      .select("host, port, username, encrypted_password, sender_name, sender_email, reply_to_email")
      .eq("workspace_id", context.workspaceId).eq("provider", "brevo").maybeSingle();
    if (savedError) throw new Error("Could not load saved SMTP configuration.");
    savedWorkspaceConfig = Boolean(saved);
    const credentials = saved
      ? { host: saved.host, port: saved.port, user: saved.username, password: decryptSecret(saved.encrypted_password) }
      : getEnvironmentSmtpCredentials();
    const sender = saved
      ? { email: saved.sender_email, name: saved.sender_name }
      : getSenderAddress();
    transport = createSmtpTransport(credentials);
    await transport.verify();
    connectionVerified = true;
    if (payload.testRecipient) {
      await transport.sendMail({
        from: { name: sender.name, address: sender.email },
        to: payload.testRecipient,
        replyTo: saved?.reply_to_email || undefined,
        subject: "Qordic SMTP connection test",
        text: "This message confirms that the configured Qordic SMTP connection can send email.",
      });
    }

    const { error: healthError } = await admin.from("smtp_accounts").update({
      last_tested_at: new Date().toISOString(),
      last_test_ok: true,
      last_test_error: null,
    }).eq("workspace_id", context.workspaceId).eq("provider", "brevo");
    if (healthError) throw new Error("Could not save SMTP connection status.");

    return NextResponse.json({
      ok: true,
      message: payload.testRecipient ? "SMTP verified and test email submitted." : "SMTP connection verified. Status: Connected.",
      connected: true,
      testEmailSent: Boolean(payload.testRecipient),
    });
  } catch (error) {
    if (savedWorkspaceConfig && admin) {
      const { error: healthError } = await admin.from("smtp_accounts").update({
        last_tested_at: new Date().toISOString(),
        last_test_ok: connectionVerified,
        last_test_error: connectionVerified
          ? "SMTP connected, but the optional test email could not be submitted."
          : "SMTP connection verification failed.",
      }).eq("workspace_id", context.workspaceId).eq("provider", "brevo");
      if (healthError) {
        return NextResponse.json({ ok: false, connected: false, error: "SMTP test failed and connection status could not be saved." }, { status: 500 });
      }
    }
    return NextResponse.json({
      ok: false,
      connected: connectionVerified,
      error: connectionVerified
        ? "SMTP is connected, but the optional test email could not be submitted. Check the sender and recipient settings."
        : "SMTP connection failed. Check the Brevo SMTP username/key, sender configuration, and network access.",
    }, { status: 502 });
  } finally {
    transport?.close();
  }
}
