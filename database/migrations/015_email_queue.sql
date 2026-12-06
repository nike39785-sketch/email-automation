create table if not exists public.email_queue (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  campaign_recipient_id uuid not null unique references public.campaign_recipients(id) on delete cascade,
  idempotency_key text not null unique,
  status text not null default 'pending' check (status in ('pending', 'processing', 'completed', 'retry', 'failed', 'cancelled', 'uncertain')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 5 check (max_attempts > 0),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  reserved_day_start timestamptz,
  reserved_hour_start timestamptz,
  reserved_minute_start timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
