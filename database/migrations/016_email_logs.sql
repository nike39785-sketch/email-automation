create table if not exists public.email_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid references public.campaigns(id) on delete set null,
  campaign_recipient_id uuid references public.campaign_recipients(id) on delete set null,
  recipient_email text not null,
  subject text not null default '',
  provider text not null default 'brevo',
  status text not null,
  attempt_count integer not null default 0,
  provider_message_id text,
  safe_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
