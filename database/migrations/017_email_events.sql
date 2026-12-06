create table if not exists public.email_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces(id) on delete cascade,
  campaign_id uuid references public.campaigns(id) on delete set null,
  campaign_recipient_id uuid references public.campaign_recipients(id) on delete set null,
  provider_event_id text,
  event_type text not null check (event_type in ('accepted', 'delivered', 'opened', 'clicked', 'soft_bounce', 'hard_bounce', 'blocked', 'complaint', 'unsubscribed', 'deferred', 'failed')),
  recipient_email text,
  occurred_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
