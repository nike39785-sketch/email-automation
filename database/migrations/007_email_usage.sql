create table if not exists public.email_usage (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  period_type text not null check (period_type in ('day', 'hour', 'minute')),
  period_start timestamptz not null,
  sent_count integer not null default 0 check (sent_count >= 0),
  reserved_count integer not null default 0 check (reserved_count >= 0),
  failed_count integer not null default 0 check (failed_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, period_type, period_start)
);
