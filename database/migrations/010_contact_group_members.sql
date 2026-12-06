create table if not exists public.contact_group_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  group_id uuid not null references public.contact_groups(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (group_id, contact_id),
  unique (workspace_id, group_id, contact_id)
);
