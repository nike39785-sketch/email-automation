# Deploying to Vercel

The web app runs on Vercel. Email sending and automations run in `/api/worker/tick`, which a scheduler calls **every minute**. (Vercel cannot keep `npm run worker` running permanently.)

## 1. Before you deploy

- Database migrations are applied: `npm run db:status` shows `0 pending`.
- `npm run build` passes locally.
- `.env.local` is never uploaded (`.gitignore` and `.vercelignore` exclude it). Put the values into Vercel instead (step 3).

## 2. Create the Vercel project

Either:

- **GitHub:** push the project to a private GitHub repository, then in Vercel choose *Add New → Project → Import* that repository. Framework: Next.js (detected automatically).
- **CLI (no GitHub):** in the project folder run `npx vercel` (first time: log in and link the project), then `npx vercel --prod` to deploy.

`vercel.json` sets the region to `hnd1` (Tokyo), next to the Supabase database (`ap-northeast-1`), to keep database calls fast.

## 3. Environment variables

In Vercel: *Project → Settings → Environment Variables*, add these for **Production** (and Preview if you use it):

| Name | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | same as `.env.local` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | same as `.env.local` |
| `SUPABASE_SERVICE_ROLE_KEY` | same as `.env.local` |
| `SUPABASE_DB_URL` | same as `.env.local` (Supabase pooler URL) |
| `BREVO_SMTP_HOST` | `smtp-relay.brevo.com` |
| `BREVO_SMTP_PORT` | `587` |
| `BREVO_SMTP_USER` | same as `.env.local` |
| `BREVO_SMTP_KEY` | same as `.env.local` |
| `EMAIL_FROM_ADDRESS` | your verified Brevo sender |
| `EMAIL_FROM_NAME` | sender name |
| `ENCRYPTION_KEY` | **exactly** the same as `.env.local` (otherwise saved SMTP passwords cannot be decrypted) |
| `GROQ_API_KEY` | same as `.env.local` |
| `GROQ_MODEL` | optional, default `openai/gpt-oss-120b` |
| `CRON_SECRET` | same as `.env.local` (long random value) |
| `WORKER_CONCURRENCY` | `3` |
| `BREVO_WEBHOOK_SECRET` | long random value (step 6) |
| `APP_URL` | your production URL, e.g. `https://your-app.vercel.app` (used in unsubscribe links) |

After changing variables, redeploy (*Deployments → … → Redeploy*).

## 4. Supabase Auth URLs

Supabase → *Authentication → URL Configuration*:

- **Site URL:** `https://your-app.vercel.app`
- **Redirect URLs:** add `https://your-app.vercel.app/**` (keep `http://localhost:3000/**` for local development)

Otherwise confirmation and password-reset emails link to localhost.

## 5. Run the worker every minute

`vercel.json` includes a once-a-day Vercel Cron as a safety net (the Hobby plan only allows daily crons). For real sending, call the tick endpoint every minute:

**Option A — cron-job.org (free):**
1. Create an account at https://cron-job.org → *Create cronjob*.
2. URL: `https://your-app.vercel.app/api/worker/tick`
3. Schedule: every 1 minute.
4. *Advanced → Headers*: add `Authorization` = `Bearer <your CRON_SECRET>`.
5. Request timeout: 60 seconds. Save, then use *Test run* — the response should be `{"ok":true,...}`.

**Option B — Vercel Pro:** change the schedule in `vercel.json` to `"* * * * *"` and redeploy. Vercel sends the `Authorization: Bearer <CRON_SECRET>` header automatically.

Each call runs for up to ~40 seconds and sends `WORKER_CONCURRENCY` emails at a time, so roughly 100+ emails per minute. Daily totals are still limited by *Sending limits* in the app and by your Brevo plan.

You can still run `npm run worker` on any always-on machine instead; both use the same code (`lib/worker-core.js`) and can run side by side safely.

## 6. Brevo webhook (opens, clicks, bounces)

Needed for "opened / clicked" reports and automation checks.

1. Brevo → *Transactional → Settings → Webhook → Add a new webhook*.
2. URL: `https://your-app.vercel.app/api/brevo/webhook`
3. Events: delivered, opened, clicked, soft bounce, hard bounce, blocked, spam, unsubscribed.
4. Add a custom header `x-qordic-webhook-secret` with the same value as `BREVO_WEBHOOK_SECRET`.

## 7. After the first deploy

- Open `https://your-app.vercel.app/api/health` → should return `healthy`.
- Log in, open **SMTP** and press save/test once.
- Raise **Sending limits** (default 10/day) to match your Brevo plan.
- Send a test to a small group and watch progress on **Send to group**.
