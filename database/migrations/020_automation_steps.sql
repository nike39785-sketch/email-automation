create table if not exists public.automation_steps (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references public.automation_workflows(id) on delete cascade,
  step_order integer not null check (step_order >= 0),
  step_type text not null check (step_type in ('send_email', 'wait', 'condition', 'stop', 'add_tag', 'update_contact')),
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workflow_id, step_order)
);
