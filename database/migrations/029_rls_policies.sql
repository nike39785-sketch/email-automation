create or replace function public.has_workspace_access(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = auth.uid()
  );
$$;

create or replace function public.has_workspace_role(p_workspace_id uuid, p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = auth.uid() and m.role = any(p_roles)
  );
$$;

revoke all on function public.has_workspace_access(uuid) from public, anon;
revoke all on function public.has_workspace_role(uuid, text[]) from public, anon;
grant execute on function public.has_workspace_access(uuid) to authenticated, service_role;
grant execute on function public.has_workspace_role(uuid, text[]) to authenticated, service_role;

alter table public.profiles enable row level security;
create policy profiles_read_self on public.profiles for select to authenticated using (id = auth.uid());
create policy profiles_read_workspace_peers on public.profiles for select to authenticated using (
  exists (
    select 1
    from public.workspace_members own_member
    join public.workspace_members peer_member on peer_member.workspace_id = own_member.workspace_id
    where own_member.user_id = auth.uid() and peer_member.user_id = profiles.id
  )
);
create policy profiles_update_self on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

alter table public.workspaces enable row level security;
create policy workspaces_read_member on public.workspaces for select to authenticated using (public.has_workspace_access(id));
create policy workspaces_create_owner on public.workspaces for insert to authenticated with check (owner_id = auth.uid());
create policy workspaces_update_admin on public.workspaces for update to authenticated using (public.has_workspace_role(id, array['owner','admin'])) with check (public.has_workspace_role(id, array['owner','admin']));

do $$
declare tbl text;
begin
  foreach tbl in array array[
    'workspace_members', 'smtp_accounts', 'email_limits'
  ] loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.has_workspace_access(workspace_id))',
      tbl || '_read_member', tbl
    );
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (public.has_workspace_role(workspace_id, array[''owner'',''admin'']))',
      tbl || '_insert_admin', tbl
    );
    execute format(
      'create policy %I on public.%I for update to authenticated using (public.has_workspace_role(workspace_id, array[''owner'',''admin''])) with check (public.has_workspace_role(workspace_id, array[''owner'',''admin'']))',
      tbl || '_update_admin', tbl
    );
    execute format(
      'create policy %I on public.%I for delete to authenticated using (public.has_workspace_role(workspace_id, array[''owner'',''admin'']))',
      tbl || '_delete_admin', tbl
    );
  end loop;

  foreach tbl in array array[
    'email_usage', 'campaign_recipients', 'email_queue', 'email_logs',
    'email_events', 'automation_executions', 'audit_logs'
  ] loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.has_workspace_access(workspace_id))',
      tbl || '_read_member', tbl
    );
  end loop;

  foreach tbl in array array[
    'contacts', 'contact_groups', 'contact_group_members', 'saved_segments',
    'email_templates', 'campaigns', 'suppression_list', 'automation_workflows',
    'scheduled_tasks', 'email_preferences'
  ] loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.has_workspace_access(workspace_id))',
      tbl || '_read_member', tbl
    );
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (public.has_workspace_role(workspace_id, array[''owner'',''admin'',''member'']))',
      tbl || '_insert_editor', tbl
    );
    execute format(
      'create policy %I on public.%I for update to authenticated using (public.has_workspace_role(workspace_id, array[''owner'',''admin'',''member''])) with check (public.has_workspace_role(workspace_id, array[''owner'',''admin'',''member'']))',
      tbl || '_update_editor', tbl
    );
    execute format(
      'create policy %I on public.%I for delete to authenticated using (public.has_workspace_role(workspace_id, array[''owner'',''admin'']))',
      tbl || '_delete_admin', tbl
    );
  end loop;
end;
$$;

alter table public.workspace_invitations enable row level security;
create policy workspace_invitations_read_admin on public.workspace_invitations for select to authenticated
using (public.has_workspace_role(workspace_id, array['owner','admin']));
create policy workspace_invitations_insert_admin on public.workspace_invitations for insert to authenticated
with check (public.has_workspace_role(workspace_id, array['owner','admin']));
create policy workspace_invitations_update_admin on public.workspace_invitations for update to authenticated
using (public.has_workspace_role(workspace_id, array['owner','admin']))
with check (public.has_workspace_role(workspace_id, array['owner','admin']));
create policy workspace_invitations_delete_admin on public.workspace_invitations for delete to authenticated
using (public.has_workspace_role(workspace_id, array['owner','admin']));

alter table public.automation_steps enable row level security;
create policy automation_steps_read_member on public.automation_steps for select to authenticated
using (exists (select 1 from public.automation_workflows w where w.id = workflow_id and public.has_workspace_access(w.workspace_id)));
create policy automation_steps_manage_editor on public.automation_steps for all to authenticated
using (exists (select 1 from public.automation_workflows w where w.id = workflow_id and public.has_workspace_role(w.workspace_id, array['owner','admin','member'])))
with check (exists (select 1 from public.automation_workflows w where w.id = workflow_id and public.has_workspace_role(w.workspace_id, array['owner','admin','member'])));

alter table public.webhook_events enable row level security;
create policy webhook_events_service_only on public.webhook_events for all to service_role using (true) with check (true);

alter table public.unsubscribe_tokens enable row level security;
revoke all on public.unsubscribe_tokens from anon, authenticated;

revoke select on public.smtp_accounts from authenticated;
grant select (
  id, workspace_id, provider, host, port, username, sender_name, sender_email,
  reply_to_email, enabled, last_tested_at, last_test_ok, last_test_error,
  created_by, created_at, updated_at
) on public.smtp_accounts to authenticated;

revoke all on public.qordic_schema_migrations from anon, authenticated;
