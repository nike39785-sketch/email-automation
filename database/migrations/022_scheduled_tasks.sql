create table if not exists public.scheduled_tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid references public.campaigns(id) on delete cascade,
  workflow_id uuid references public.automation_workflows(id) on delete cascade,
  task_type text not null check (task_type in ('campaign', 'workflow')),
  status text not null default 'scheduled' check (status in ('scheduled', 'processing', 'completed', 'cancelled', 'failed')),
  run_at timestamptz not null,
  timezone text not null default 'UTC',
  locked_at timestamptz,
  last_error text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (campaign_id is not null or workflow_id is not null)
);
