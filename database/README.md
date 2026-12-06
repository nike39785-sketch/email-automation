# Database and migrations

The schema targets Supabase PostgreSQL and includes workspace-scoped records, row-level security, queueing, delivery tracking, automations, and unsubscribe compliance. Quick Email reuses campaigns, per-recipient queue jobs, delivery logs, provider events, suppression records, and quota enforcement; it does not create a parallel send-history system.

## Safety

- Migrations are additive and do not drop tables or delete existing data.
- The runner loads `.env.local` directly and never prints environment values.
- `npm run db:status` performs read-only database queries and does not create its tracking table.
- `npm run db:migrate` changes the database. Review the pending list and obtain approval before running it.
- The migration runner refuses to continue if an already-applied migration checksum changes.
- Keep `.env.local` out of source control.

## Commands

```powershell
npm run db:status
npm run db:migrate
npm run db:email-migrations
npm run db:verify
```

The first migration run creates `public.qordic_schema_migrations`. Each SQL migration and its tracking row are committed in the same transaction. The runner uses a PostgreSQL advisory lock to prevent concurrent migration runs.
`db:email-migrations` is an alias to the same numbered migration runner and migration history.

## Authentication and RLS

After applying migrations, configure Supabase Auth email sign-in. New Auth users receive a profile and a private personal workspace with default limits via a database trigger. Workspace-owned tables use membership-based RLS; worker and webhook database credentials must remain server-only.

The service relies on the Supabase `auth` schema and standard `authenticated` and `service_role` roles.

## Email delivery and automation

Run `npm run worker` as a separate persistent Node.js process. It claims queued messages and due automation executions from PostgreSQL, enforces consent and suppression checks, and sends using Brevo SMTP over STARTTLS. The legacy `/api/queue/process` endpoint is intentionally disabled and does not send or simulate delivery.

The `/send-email` page creates a quick-send campaign with at most five individual recipient jobs. Marketing, Product, Lifecycle, and other non-transactional sends require documented active consent. Transactional/notification sends require an active saved contact and a transaction/service reference; they do not bypass suppression. Campaign status `all_suppressed` means no SMTP attempt occurred because every recipient was suppressed. The background worker applies the same per-workspace quota and SMTP rules used by campaigns. SMTP acceptance is not reported as final delivery; provider events update delivery analytics separately.

Contact marketing consent is granted only through the consent API with a source and evidence/reference. Each grant or withdrawal creates an append-only `contact_consent_events` record; imports and ordinary contact edits cannot mark contacts as opted in. Transactional/notification messages require an active saved contact and a transaction/service reference, which is recorded for audit. These checks do not remove or bypass workspace suppression.

Event-triggered workflows are created in the Automation page and begin only from stored provider events. Available steps include delays, click conditions, follow-up template sends, contact tagging/status changes, and stop. A running worker and an authenticated Brevo webhook configuration are required for live execution.

## Notes

Back up the database before applying production migrations. The current schema intentionally uses UTC for short quota windows and the configured workspace timezone for the daily quota period. `SUPABASE_DB_URL` should be the Supabase direct or session pooler URL suitable for a persistent Node.js process.
