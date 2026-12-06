create table if not exists public.suppression_list (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null,
  reason text not null check (reason in ('unsubscribe', 'complaint', 'hard_bounce', 'manual', 'invalid')),
  source text,
  suppressed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (workspace_id, email)
);
