-- Simple flow: paste emails into a group, send a saved template to a group,
-- and richer automation (group-joined trigger, group steps).
-- Additive only: widens two check constraints, adds indexes and functions.

alter table public.automation_workflows
  drop constraint if exists automation_workflows_trigger_type_check;
alter table public.automation_workflows
  add constraint automation_workflows_trigger_type_check
  check (trigger_type in ('scheduled', 'event', 'manual', 'group_joined'));

alter table public.automation_steps
  drop constraint if exists automation_steps_step_type_check;
alter table public.automation_steps
  add constraint automation_steps_step_type_check
  check (step_type in (
    'send_email', 'wait', 'condition', 'stop', 'add_tag', 'update_contact',
    'add_to_group', 'remove_from_group'
  ));

create index if not exists automation_executions_workflow_status_idx
  on public.automation_executions(workflow_id, status);
create index if not exists contact_group_members_group_created_idx
  on public.contact_group_members(group_id, created_at);
create index if not exists email_events_recipient_type_idx
  on public.email_events(campaign_recipient_id, event_type);

-- Adds pasted email addresses to a group. Creates missing contacts, restores
-- archived ones, and records documented consent from the user's explicit
-- confirmation. People who unsubscribed or are suppressed are never re-opted in.
create or replace function public.add_emails_to_group(
  p_workspace_id uuid,
  p_group_id uuid,
  p_entries jsonb,
  p_permission_confirmed boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_group_name text;
  v_entry jsonb;
  v_email text;
  v_contact public.contacts%rowtype;
  v_row_count integer;
  v_evidence text;
  v_created integer := 0;
  v_added integer := 0;
  v_already integer := 0;
  v_invalid integer := 0;
  v_permission integer := 0;
  v_suppressed integer := 0;
  v_unsubscribed integer := 0;
begin
  if v_user is null or not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = v_user
      and m.role in ('owner', 'admin', 'member')
  ) then raise exception 'Workspace edit permission required'; end if;
  if not coalesce(p_permission_confirmed, false) then
    raise exception 'Permission confirmation is required';
  end if;
  if jsonb_typeof(p_entries) <> 'array'
     or jsonb_array_length(p_entries) < 1 or jsonb_array_length(p_entries) > 5000 then
    raise exception 'Provide between 1 and 5000 email addresses';
  end if;

  select name into v_group_name from public.contact_groups
  where id = p_group_id and workspace_id = p_workspace_id;
  if v_group_name is null then raise exception 'Contact group not found'; end if;

  v_evidence := format(
    'User %s confirmed these recipients gave permission to receive email, while adding them to group "%s" at %s.',
    v_user, left(v_group_name, 120), now()
  );

  for v_entry in select value from jsonb_array_elements(p_entries) loop
    v_email := lower(trim(coalesce(v_entry->>'email', '')));
    if length(v_email) > 320 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
      v_invalid := v_invalid + 1;
      continue;
    end if;

    select * into v_contact from public.contacts
    where workspace_id = p_workspace_id and lower(email) = v_email
    order by deleted_at nulls first, created_at
    limit 1
    for update;

    if not found then
      insert into public.contacts (workspace_id, email, first_name, last_name, company)
      values (
        p_workspace_id, v_email,
        nullif(left(trim(coalesce(v_entry->>'first_name', '')), 120), ''),
        nullif(left(trim(coalesce(v_entry->>'last_name', '')), 120), ''),
        nullif(left(trim(coalesce(v_entry->>'company', '')), 200), '')
      )
      returning * into v_contact;
      v_created := v_created + 1;
    else
      update public.contacts set
        deleted_at = null,
        status = 'active',
        first_name = coalesce(first_name, nullif(left(trim(coalesce(v_entry->>'first_name', '')), 120), '')),
        last_name = coalesce(last_name, nullif(left(trim(coalesce(v_entry->>'last_name', '')), 120), '')),
        company = coalesce(company, nullif(left(trim(coalesce(v_entry->>'company', '')), 200), '')),
        updated_at = now()
      where id = v_contact.id
      returning * into v_contact;
    end if;

    insert into public.contact_group_members (workspace_id, group_id, contact_id)
    values (p_workspace_id, p_group_id, v_contact.id)
    on conflict do nothing;
    get diagnostics v_row_count = row_count;
    if v_row_count > 0 then v_added := v_added + 1; else v_already := v_already + 1; end if;

    if exists (
      select 1 from public.suppression_list s
      where s.workspace_id = p_workspace_id and lower(s.email) = v_email
    ) then
      v_suppressed := v_suppressed + 1;
    elsif v_contact.consent_status = 'withdrawn' or v_contact.consent_withdrawn_at is not null then
      v_unsubscribed := v_unsubscribed + 1;
    elsif not (
      v_contact.consent_status = 'explicit'
      and nullif(trim(v_contact.consent_source), '') is not null
      and v_contact.consent_at is not null
    ) then
      perform public.record_contact_consent(
        p_workspace_id, v_contact.id, v_user, 'granted', 'group_add_confirmation', v_evidence
      );
      v_permission := v_permission + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'created_contacts', v_created,
    'added', v_added,
    'already_in_group', v_already,
    'invalid', v_invalid,
    'permission_recorded', v_permission,
    'skipped_suppressed', v_suppressed,
    'skipped_unsubscribed', v_unsubscribed
  );
end;
$$;

-- Counts how many members of a group can receive email right now.
create or replace function public.group_audience_summary(p_workspace_id uuid, p_group_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with members as (
    select c.status, c.consent_status, c.consent_source, c.consent_at, c.consent_withdrawn_at,
      exists (
        select 1 from public.suppression_list s
        where s.workspace_id = p_workspace_id and lower(s.email) = lower(c.email)
      ) as suppressed
    from public.contact_group_members m
    join public.contacts c on c.id = m.contact_id and c.workspace_id = m.workspace_id
    where m.workspace_id = p_workspace_id and m.group_id = p_group_id and c.deleted_at is null
  ), classified as (
    select case
      when suppressed then 'suppressed'
      when status <> 'active' then 'archived'
      when consent_status = 'withdrawn' or consent_withdrawn_at is not null then 'unsubscribed'
      when consent_status = 'explicit' and nullif(trim(consent_source), '') is not null
        and consent_at is not null then 'ready'
      else 'no_permission'
    end as state
    from members
  )
  select jsonb_build_object(
    'total', count(*),
    'ready', count(*) filter (where state = 'ready'),
    'suppressed', count(*) filter (where state = 'suppressed'),
    'unsubscribed', count(*) filter (where state = 'unsubscribed'),
    'no_permission', count(*) filter (where state = 'no_permission'),
    'archived', count(*) filter (where state = 'archived')
  )
  from classified;
$$;

-- One page of group members with a send-readiness state, newest first.
create or replace function public.group_members_page(
  p_workspace_id uuid,
  p_group_id uuid,
  p_search text,
  p_limit integer,
  p_offset integer
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with members as (
    select c.id, c.email, c.first_name, c.last_name, m.created_at as joined_at,
      case
        when exists (
          select 1 from public.suppression_list s
          where s.workspace_id = p_workspace_id and lower(s.email) = lower(c.email)
        ) then 'suppressed'
        when c.status <> 'active' then 'archived'
        when c.consent_status = 'withdrawn' or c.consent_withdrawn_at is not null then 'unsubscribed'
        when c.consent_status = 'explicit' and nullif(trim(c.consent_source), '') is not null
          and c.consent_at is not null then 'ready'
        else 'no_permission'
      end as state
    from public.contact_group_members m
    join public.contacts c on c.id = m.contact_id and c.workspace_id = m.workspace_id
    where m.workspace_id = p_workspace_id and m.group_id = p_group_id and c.deleted_at is null
      and (
        nullif(trim(coalesce(p_search, '')), '') is null
        or c.email ilike '%' || trim(p_search) || '%'
        or coalesce(c.first_name, '') ilike '%' || trim(p_search) || '%'
        or coalesce(c.last_name, '') ilike '%' || trim(p_search) || '%'
      )
  )
  select jsonb_build_object(
    'total', (select count(*) from members),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(page) order by page.joined_at desc, page.email)
      from (
        select * from members
        order by joined_at desc, email
        limit least(greatest(coalesce(p_limit, 50), 1), 200)
        offset greatest(coalesce(p_offset, 0), 0)
      ) page
    ), '[]'::jsonb)
  );
$$;

-- Sends (or schedules) a saved template to the ready members of a group.
create or replace function public.send_template_to_group(
  p_workspace_id uuid,
  p_group_id uuid,
  p_template_id uuid,
  p_max_recipients integer,
  p_scheduled_at timestamptz,
  p_timezone text,
  p_sender jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_group_name text;
  v_template public.email_templates%rowtype;
  v_recipients jsonb;
begin
  if auth.uid() is null or not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = auth.uid()
      and m.role in ('owner', 'admin', 'member')
  ) then raise exception 'Workspace edit permission required'; end if;

  select name into v_group_name from public.contact_groups
  where id = p_group_id and workspace_id = p_workspace_id;
  if v_group_name is null then raise exception 'Contact group not found'; end if;

  select * into v_template from public.email_templates
  where id = p_template_id and workspace_id = p_workspace_id and active and deleted_at is null;
  if not found then raise exception 'Selected template is not active in this workspace'; end if;
  if lower(v_template.category) in ('transactional', 'notification') then
    raise exception 'Group sends need a General or Marketing template';
  end if;
  if p_max_recipients is not null and p_max_recipients < 1 then
    raise exception 'Recipient count must be at least 1';
  end if;
  if p_scheduled_at is not null and p_scheduled_at <= now() then
    raise exception 'Scheduled time must be in the future';
  end if;

  select coalesce(jsonb_agg(x.recipient order by x.joined_at, x.email), '[]'::jsonb)
  into v_recipients
  from (
    select jsonb_build_object('email', lower(c.email), 'contact_id', c.id, 'status', 'queued') as recipient,
      m.created_at as joined_at, lower(c.email) as email
    from public.contact_group_members m
    join public.contacts c on c.id = m.contact_id and c.workspace_id = m.workspace_id
    where m.workspace_id = p_workspace_id and m.group_id = p_group_id
      and c.deleted_at is null and c.status = 'active'
      and c.consent_status = 'explicit' and nullif(trim(c.consent_source), '') is not null
      and c.consent_at is not null and c.consent_withdrawn_at is null
      and not exists (
        select 1 from public.suppression_list s
        where s.workspace_id = p_workspace_id and lower(s.email) = lower(c.email)
      )
    order by m.created_at, lower(c.email)
    limit p_max_recipients
  ) x;

  if jsonb_array_length(v_recipients) = 0 then
    raise exception 'No eligible recipients in this group';
  end if;

  return public.create_campaign_transaction(
    p_workspace_id,
    jsonb_build_object(
      'name', left(v_template.name || ' → ' || v_group_name, 160),
      'description', 'Group send',
      'category', v_template.category,
      'template_id', v_template.id,
      'subject', v_template.subject,
      'html_body', v_template.html_body,
      'text_body', v_template.text_body,
      'sender_name', p_sender->>'sender_name',
      'sender_email', p_sender->>'sender_email',
      'reply_to_email', p_sender->>'reply_to_email',
      'delivery_mode', case when p_scheduled_at is null then 'send' else 'schedule' end,
      'scheduled_at', p_scheduled_at,
      'timezone', coalesce(nullif(trim(p_timezone), ''), 'UTC')
    ),
    v_recipients
  );
end;
$$;

revoke all on function public.add_emails_to_group(uuid, uuid, jsonb, boolean) from public, anon;
revoke all on function public.group_audience_summary(uuid, uuid) from public, anon;
revoke all on function public.send_template_to_group(uuid, uuid, uuid, integer, timestamptz, text, jsonb) from public, anon;
grant execute on function public.add_emails_to_group(uuid, uuid, jsonb, boolean) to authenticated;
grant execute on function public.group_audience_summary(uuid, uuid) to authenticated;
revoke all on function public.group_members_page(uuid, uuid, text, integer, integer) from public, anon;
grant execute on function public.group_members_page(uuid, uuid, text, integer, integer) to authenticated;
grant execute on function public.send_template_to_group(uuid, uuid, uuid, integer, timestamptz, text, jsonb) to authenticated;
