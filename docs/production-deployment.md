# Production deployment guide

## 1. Environment variables

Provide the values in `.env.example` through the deployment platform's secret manager. Keep `.env.local` out of source control. The worker reads `SUPABASE_DB_URL` and server-side Brevo credentials from its process environment (or a local `.env.local` during development).

Set `BREVO_SMTP_HOST=smtp-relay.brevo.com`, `BREVO_SMTP_PORT=587`, `BREVO_SMTP_USER`, `BREVO_SMTP_KEY`, `EMAIL_FROM_NAME`, and `EMAIL_FROM_ADDRESS`. Generate `ENCRYPTION_KEY` locally with `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"` and store the resulting 64 hexadecimal characters only in `.env.local` or the server secret manager. Keep this key stable; rotating it requires retaining the old key as `APP_ENCRYPTION_KEY` until previously encrypted workspace SMTP credentials are re-encrypted. Never put it in a `NEXT_PUBLIC_*` variable.

## 2. Supabase setup

- Create a Supabase project.
- Review `npm run db:status`, then obtain explicit approval before applying pending migrations with `npm run db:migrate`.
- Run `npm run db:verify` after migrations have been applied.
- Enable Auth and set up email sign-in.
- Enable Row Level Security on all workspace-owned tables and define policies using workspace membership checks.

## 3. Brevo SMTP configuration

- Use the Brevo SMTP relay host and credentials.
- Keep the SMTP password in a secure deployment secret.
- Configure a verified sender email and set up reply-to.
- Revoke any previously exposed Brevo SMTP key and create a replacement in Brevo.
- Save SMTP settings in the app to verify STARTTLS authentication; the optional test recipient can be left blank for connection-only verification.

## 4. Background worker

- Deploy a persistent Node.js process using `npm run worker`. It claims PostgreSQL queue rows atomically; Next.js API requests do not process bulk email.
- Configure and monitor worker concurrency, SMTP settings, and retry outcomes.

## 5. Webhooks

- Add a webhook endpoint in your Brevo account.
- Configure `BREVO_WEBHOOK_SECRET` and ensure the provider can send it in the `x-qordic-webhook-secret` header before enabling delivery-event webhooks.
- Point the webhook to `/api/brevo/webhook`.

## 6. Health checks

- `/api/health` provides a health endpoint for uptime checks.

## 7. Production build

```bash
npm install
npm run build
npm run start
```

## 8. Backups and recovery

- Regularly back up Supabase PostgreSQL data.
- Store application secrets in the deployment platform secret manager.
- Maintain queue worker logs and monitor retry behavior.
