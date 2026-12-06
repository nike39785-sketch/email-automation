create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null,
  first_name text,
  last_name text,
  company text,
  phone text,
  tags text[] not null default '{}',
  custom_fields jsonb not null default '{}'::jsonb,
  consent_status text not null default 'pending' check (consent_status in ('explicit', 'implicit', 'pending', 'withdrawn')),
  consent_source text,
  consent_at timestamptz,
  status text not null default 'active' check (status in ('active', 'archived')),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, email)
);
