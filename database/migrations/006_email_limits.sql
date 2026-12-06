create table if not exists public.email_limits (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  daily_limit integer not null default 10 check (daily_limit >= 0),
  hourly_limit integer not null default 200 check (hourly_limit >= 0),
  per_minute_limit integer not null default 20 check (per_minute_limit >= 0),
  max_recipients_per_campaign integer not null default 1000 check (max_recipients_per_campaign >= 0),
  per_recipient_daily_limit integer not null default 1 check (per_recipient_daily_limit >= 0),
  limits_enabled boolean not null default true,
  pause_when_reached boolean not null default true,
  timezone text not null default 'UTC',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
