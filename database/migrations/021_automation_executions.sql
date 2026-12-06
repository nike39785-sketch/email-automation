create table if not exists public.automation_executions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  workflow_id uuid not null references public.automation_workflows(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  trigger_key text not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'waiting', 'completed', 'failed', 'stopped')),
  current_step integer not null default 0,
  available_at timestamptz not null default now(),
  context jsonb not null default '{}'::jsonb,
  last_error text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workflow_id, trigger_key, contact_id)
);
