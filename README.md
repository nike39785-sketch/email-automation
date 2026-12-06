# Qordic Email Automation

A production-ready email automation platform built with Next.js, TypeScript, Tailwind, Supabase, and Nodemailer.

## Scripts

- `npm run dev` – start the local development server
- `npm run build` – production build
- `npm run test` – run the automated unit tests
- `npm run lint` – lint the app

## Simple flow (main screens)

1. **Groups** (`/contact-groups`) – create a group and paste email addresses (or a CSV with an `email` column). The user ticks a box confirming the people agreed to receive email; that confirmation is stored as each contact's consent record (`group_add_confirmation`). People who unsubscribed or are blocked are never re-opted in.
2. **Templates** (`/templates`) – name, subject and message. Plain text is converted to simple HTML; an HTML mode is available. `{{first_name}}`-style variables are supported.
3. **Send to group** (`/send`) – pick a group and a template, choose "everyone" or "first N", send now or schedule. Progress (waiting / sent / opened / clicked / failed) refreshes automatically, with pause / resume / cancel.
4. **Automations** (`/automation`) – multi-step workflows. Triggers: *someone is added to a group* (optionally including existing members) or *an email event* (opened, clicked, …). Steps: send email, wait (minutes–30 days), check (opened / not opened / clicked / not clicked the last email → continue, otherwise end or jump forward), add to / remove from group, add tag, end. Each contact runs a workflow once; unsubscribes stop it.

5. **AI assistant** (`/assistant`) – chat in plain language ("these are the emails, send them the Eid offer template"). Uses Groq (`GROQ_API_KEY`, optional `GROQ_MODEL`, default `openai/gpt-oss-120b`, with automatic fallback if Groq retires a model). The bot only *prepares* actions (create group + add emails, create template, send/schedule); the user must press **Confirm**. Pasted email addresses are removed from the text before it is sent to Groq and kept on the server.

These screens need database migration `033_simple_groups_and_automation.sql` (`npm run db:status`, then `npm run db:migrate`) and a running worker (`npm run worker`). The older Campaigns and Quick email screens remain under "Advanced".

Default sending limits are low (10 emails/day). Raise them under **Sending limits** to match your Brevo plan before large sends.

## Features

- Personal and company workspace flows
- Contact management and CSV import
- Saved recipient groups
- Template library with variable replacement
- Campaign wizard and queue-ready actions
- Scheduled workflows and automation controls
- SMTP configuration panel and health checks
- Analytics and logs
- Security-focused configuration patterns

## Deployment guide

See [docs/production-deployment.md](./docs/production-deployment.md).
