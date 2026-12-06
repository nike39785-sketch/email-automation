import nodemailer, { type Transporter } from "nodemailer";

export type SmtpCredentials = {
  host: string;
  port: number;
  user: string;
  password: string;
};

export function createSmtpTransport(credentials: SmtpCredentials): Transporter {
  if (credentials.host !== "smtp-relay.brevo.com") {
    throw new Error("Only the configured Brevo SMTP relay is supported.");
  }
  if (credentials.port !== 587) {
    throw new Error("Brevo SMTP must use port 587 with STARTTLS.");
  }
  if (!credentials.user || !credentials.password) {
    throw new Error("Brevo SMTP username and key are required.");
  }

  return nodemailer.createTransport({
    host: credentials.host,
    port: credentials.port,
    secure: false,
    requireTLS: true,
    auth: { user: credentials.user, pass: credentials.password },
    tls: { minVersion: "TLSv1.2" },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
}

export function getEnvironmentSmtpCredentials(): SmtpCredentials {
  return {
    host: process.env.BREVO_SMTP_HOST?.trim() || "smtp-relay.brevo.com",
    port: Number(process.env.BREVO_SMTP_PORT?.trim() || 587),
    user: process.env.BREVO_SMTP_USER?.trim() || "",
    password: process.env.BREVO_SMTP_KEY || "",
  };
}

export function getSenderAddress() {
  const email = process.env.EMAIL_FROM_ADDRESS?.trim() || process.env.SMTP_FROM_EMAIL?.trim() || "";
  const name = process.env.EMAIL_FROM_NAME?.trim() || process.env.SMTP_FROM_NAME?.trim() || "Qordic";
  if (!email) throw new Error("EMAIL_FROM_ADDRESS is not configured.");
  return { email, name };
}
