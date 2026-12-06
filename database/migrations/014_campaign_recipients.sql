create table if not exists public.campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  email text not null,
  status text not null default 'pending' check (status in ('pending', 'queued', 'processing', 'accepted', 'delivered', 'opened', 'clicked', 'bounced', 'blocked', 'complained', 'unsubscribed', 'failed', 'suppressed', 'cancelled', 'uncertain')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  provider_message_id text,
  error_message text,
  sent_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, email)
);
