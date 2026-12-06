create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  new_workspace_id uuid;
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, coalesce(new.email, ''), new.raw_user_meta_data ->> 'full_name')
  on conflict (id) do update set email = excluded.email;

  insert into public.workspaces (name, type, owner_id)
  values (coalesce(new.raw_user_meta_data ->> 'workspace_name', 'Personal workspace'), 'personal', new.id)
  returning id into new_workspace_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (new_workspace_id, new.id, 'owner');

  insert into public.email_limits (workspace_id)
  values (new_workspace_id);
  return new;
end;
$$;

drop trigger if exists auth_user_created_profile on auth.users;
create trigger auth_user_created_profile
after insert on auth.users
for each row execute function public.handle_new_auth_user();

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'profiles', 'workspaces', 'workspace_members', 'workspace_invitations',
    'smtp_accounts', 'email_limits', 'email_usage', 'contacts', 'contact_groups',
    'saved_segments', 'email_templates', 'campaigns', 'campaign_recipients',
    'email_queue', 'automation_workflows', 'automation_steps',
    'automation_executions', 'scheduled_tasks', 'email_preferences'
  ] loop
    execute format('drop trigger if exists %I_updated_at on public.%I', tbl, tbl);
    execute format('create trigger %I_updated_at before update on public.%I for each row execute function public.set_updated_at()', tbl, tbl);
  end loop;
end;
$$;

create or replace function public.reserve_email_quota(p_workspace_id uuid, p_queue_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  limits_row public.email_limits%rowtype;
  day_start timestamptz;
  hour_start timestamptz := date_trunc('hour', now());
  minute_start timestamptz := date_trunc('minute', now());
  usage_count integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text, 0));
  select * into limits_row from public.email_limits where workspace_id = p_workspace_id for update;
  if not found then return false; end if;
  if not limits_row.limits_enabled then return true; end if;
  day_start := date_trunc('day', now() at time zone limits_row.timezone) at time zone limits_row.timezone;

  insert into public.email_usage(workspace_id, period_type, period_start)
  values (p_workspace_id, 'day', day_start), (p_workspace_id, 'hour', hour_start), (p_workspace_id, 'minute', minute_start)
  on conflict (workspace_id, period_type, period_start) do nothing;

  select sent_count + reserved_count into usage_count from public.email_usage
  where workspace_id = p_workspace_id and period_type = 'day' and period_start = day_start for update;
  if usage_count >= limits_row.daily_limit then return false; end if;
  select sent_count + reserved_count into usage_count from public.email_usage
  where workspace_id = p_workspace_id and period_type = 'hour' and period_start = hour_start for update;
  if usage_count >= limits_row.hourly_limit then return false; end if;
  select sent_count + reserved_count into usage_count from public.email_usage
  where workspace_id = p_workspace_id and period_type = 'minute' and period_start = minute_start for update;
  if usage_count >= limits_row.per_minute_limit then return false; end if;

  update public.email_usage set reserved_count = reserved_count + 1
  where workspace_id = p_workspace_id and (
    (period_type = 'day' and period_start = day_start) or
    (period_type = 'hour' and period_start = hour_start) or
    (period_type = 'minute' and period_start = minute_start)
  );
  update public.email_queue set reserved_day_start = day_start, reserved_hour_start = hour_start,
    reserved_minute_start = minute_start where id = p_queue_id;
  return true;
end;
$$;

create or replace function public.finish_email_quota(p_queue_id uuid, p_success boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  q public.email_queue%rowtype;
begin
  select * into q from public.email_queue where id = p_queue_id for update;
  if not found or q.reserved_day_start is null then return; end if;
  update public.email_usage set reserved_count = greatest(reserved_count - 1, 0),
    sent_count = sent_count + case when p_success then 1 else 0 end,
    failed_count = failed_count + case when p_success then 0 else 1 end
  where workspace_id = q.workspace_id and (
    (period_type = 'day' and period_start = q.reserved_day_start) or
    (period_type = 'hour' and period_start = q.reserved_hour_start) or
    (period_type = 'minute' and period_start = q.reserved_minute_start)
  );
  update public.email_queue set reserved_day_start = null, reserved_hour_start = null,
    reserved_minute_start = null where id = p_queue_id;
end;
$$;

create or replace function public.create_company_workspace(p_name text, p_timezone text default 'UTC')
returns uuid
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  created_workspace_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if length(trim(p_name)) not between 2 and 100 then raise exception 'Workspace name must be 2-100 characters'; end if;
  if not exists (select 1 from pg_timezone_names where name = p_timezone) then raise exception 'Invalid timezone'; end if;

  insert into public.workspaces(name, type, owner_id, timezone)
  values (trim(p_name), 'company', auth.uid(), p_timezone)
  returning id into created_workspace_id;
  insert into public.workspace_members(workspace_id, user_id, role)
  values (created_workspace_id, auth.uid(), 'owner');
  insert into public.email_limits(workspace_id, timezone)
  values (created_workspace_id, p_timezone);
  return created_workspace_id;
end;
$$;

create or replace function public.create_campaign_transaction(
  p_workspace_id uuid,
  p_campaign jsonb,
  p_recipients jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  created_campaign_id uuid;
  max_recipients integer;
  recipient_count integer;
begin
  if auth.uid() is null or not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = auth.uid()
      and m.role in ('owner', 'admin', 'member')
  ) then raise exception 'Workspace edit permission required'; end if;

  recipient_count := jsonb_array_length(p_recipients);
  select max_recipients_per_campaign into max_recipients
  from public.email_limits where workspace_id = p_workspace_id;
  if recipient_count > coalesce(max_recipients, 1000) then raise exception 'Campaign recipient limit exceeded'; end if;

  insert into public.campaigns (
    workspace_id, name, description, category, status, template_id, subject,
    html_body, text_body, sender_name, sender_email, reply_to_email,
    track_opens, track_clicks, scheduled_at, timezone, recipient_count, created_by
  )
  values (
    p_workspace_id, p_campaign->>'name', p_campaign->>'description',
    coalesce(p_campaign->>'category', 'Marketing'),
    case
      when p_campaign->>'delivery_mode' = 'draft' then 'draft'
      when nullif(p_campaign->>'scheduled_at', '') is not null then 'scheduled'
      else 'queued'
    end,
    nullif(p_campaign->>'template_id', '')::uuid,
    coalesce(p_campaign->>'subject', ''), coalesce(p_campaign->>'html_body', ''),
    coalesce(p_campaign->>'text_body', ''), p_campaign->>'sender_name',
    p_campaign->>'sender_email', p_campaign->>'reply_to_email',
    coalesce((p_campaign->>'track_opens')::boolean, false),
    coalesce((p_campaign->>'track_clicks')::boolean, false),
    nullif(p_campaign->>'scheduled_at', '')::timestamptz,
    coalesce(p_campaign->>'timezone', 'UTC'), recipient_count, auth.uid()
  )
  returning id into created_campaign_id;

  with inserted_recipients as (
    insert into public.campaign_recipients (
      workspace_id, campaign_id, contact_id, email, status, error_message
    )
    select
      p_workspace_id,
      created_campaign_id,
      nullif(r.value->>'contact_id', '')::uuid,
      lower(r.value->>'email'),
      case
        when p_campaign->>'delivery_mode' = 'draft' then 'pending'
        when r.value->>'status' = 'queued'
          and not exists (
            select 1 from public.suppression_list s
            where s.workspace_id = p_workspace_id and lower(s.email) = lower(r.value->>'email')
          )
          and exists (
            select 1 from public.contacts c
            where c.id = nullif(r.value->>'contact_id', '')::uuid
              and c.workspace_id = p_workspace_id
              and c.consent_status in ('explicit', 'implicit')
              and c.status = 'active'
              and c.deleted_at is null
          )
        then 'queued' else coalesce(nullif(r.value->>'status', ''), 'failed')
      end,
      case
        when r.value->>'status' = 'queued' and exists (
          select 1 from public.suppression_list s
          where s.workspace_id = p_workspace_id and lower(s.email) = lower(r.value->>'email')
        ) then 'Recipient is on the workspace suppression list.'
        when r.value->>'status' = 'queued' and not exists (
          select 1 from public.contacts c
          where c.id = nullif(r.value->>'contact_id', '')::uuid
            and c.workspace_id = p_workspace_id
            and c.consent_status in ('explicit', 'implicit')
            and c.status = 'active' and c.deleted_at is null
        ) then 'Recipient has no active marketing consent record.'
        else r.value->>'error_message'
      end
    from jsonb_array_elements(p_recipients) as r(value)
    returning id, status
  )
  insert into public.email_queue (
    workspace_id, campaign_id, campaign_recipient_id, idempotency_key,
    available_at, status
  )
  select p_workspace_id, created_campaign_id, ir.id,
    created_campaign_id::text || ':' || ir.id::text,
    coalesce(nullif(p_campaign->>'scheduled_at', '')::timestamptz, now()),
    'pending'
  from inserted_recipients ir where ir.status = 'queued';

  if p_campaign->>'delivery_mode' = 'schedule' and nullif(p_campaign->>'scheduled_at', '') is not null then
    insert into public.scheduled_tasks(workspace_id, campaign_id, task_type, run_at, timezone, created_by)
    values (p_workspace_id, created_campaign_id, 'campaign',
      (p_campaign->>'scheduled_at')::timestamptz,
      coalesce(p_campaign->>'timezone', 'UTC'), auth.uid());
  end if;
  return created_campaign_id;
end;
$$;

create or replace function public.set_campaign_state(p_workspace_id uuid, p_campaign_id uuid, p_action text)
returns text
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  current_status text;
  next_status text;
begin
  if auth.uid() is null or not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = auth.uid()
      and m.role in ('owner', 'admin', 'member')
  ) then raise exception 'Workspace edit permission required'; end if;
  select status into current_status from public.campaigns
    where id = p_campaign_id and workspace_id = p_workspace_id for update;
  if not found then raise exception 'Campaign not found'; end if;

  if p_action = 'pause' and current_status in ('queued', 'sending') then
    next_status := 'paused';
  elsif p_action = 'resume' and current_status = 'paused' then
    next_status := 'queued';
  elsif p_action = 'cancel' and current_status in ('draft', 'scheduled', 'queued', 'sending', 'paused') then
    next_status := 'cancelled';
  else
    raise exception 'Campaign cannot perform this action from its current status';
  end if;

  update public.campaigns set status = next_status,
    cancelled_at = case when next_status = 'cancelled' then now() else cancelled_at end,
    updated_at = now()
  where id = p_campaign_id;
  if p_action = 'resume' then
    update public.email_queue set status = 'pending', available_at = now(), updated_at = now()
      where campaign_id = p_campaign_id and status = 'retry';
  elsif p_action = 'cancel' then
    update public.email_queue set status = 'cancelled', locked_at = null, locked_by = null, updated_at = now()
      where campaign_id = p_campaign_id and status in ('pending', 'retry');
    update public.campaign_recipients set status = 'cancelled', updated_at = now()
      where campaign_id = p_campaign_id and status in ('pending', 'queued');
    update public.scheduled_tasks set status = 'cancelled', updated_at = now()
      where campaign_id = p_campaign_id and status = 'scheduled';
  end if;
  return next_status;
end;
$$;

create or replace function public.schedule_campaign(
  p_workspace_id uuid,
  p_campaign_id uuid,
  p_run_at timestamptz,
  p_timezone text
)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  campaign_status text;
begin
  if auth.uid() is null or not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = auth.uid()
      and m.role in ('owner', 'admin', 'member')
  ) then raise exception 'Workspace edit permission required'; end if;
  if p_run_at <= now() then raise exception 'Scheduled time must be in the future'; end if;
  if not exists (select 1 from pg_timezone_names where name = p_timezone) then raise exception 'Invalid timezone'; end if;

  select status into campaign_status from public.campaigns
    where id = p_campaign_id and workspace_id = p_workspace_id for update;
  if campaign_status not in ('draft', 'scheduled') then raise exception 'Only draft or scheduled campaigns can be scheduled'; end if;

  update public.campaign_recipients r set
    status = case when c.consent_status in ('explicit','implicit') and c.status='active'
      and c.deleted_at is null and not exists (
        select 1 from public.suppression_list s where s.workspace_id=p_workspace_id and lower(s.email)=lower(r.email)
      ) then 'queued' else 'suppressed' end,
    error_message = case when c.consent_status not in ('explicit','implicit')
      then 'Recipient has no active marketing consent.'
      when exists (select 1 from public.suppression_list s where s.workspace_id=p_workspace_id and lower(s.email)=lower(r.email))
      then 'Recipient is on the workspace suppression list.'
      else null end,
    updated_at = now()
  from public.contacts c
  where r.campaign_id=p_campaign_id and r.workspace_id=p_workspace_id and r.status='pending'
    and c.id=r.contact_id and c.workspace_id=p_workspace_id;

  insert into public.email_queue(workspace_id,campaign_id,campaign_recipient_id,idempotency_key,available_at,status)
  select r.workspace_id, r.campaign_id, r.id, r.campaign_id::text || ':' || r.id::text, p_run_at, 'pending'
  from public.campaign_recipients r
  where r.campaign_id=p_campaign_id and r.workspace_id=p_workspace_id and r.status='queued'
  on conflict (campaign_recipient_id) do update set available_at=excluded.available_at
    where public.email_queue.status in ('pending','retry');

  update public.campaigns set status='scheduled', scheduled_at=p_run_at, timezone=p_timezone, updated_at=now()
    where id=p_campaign_id and workspace_id=p_workspace_id;
  update public.scheduled_tasks set status='cancelled', updated_at=now()
    where campaign_id=p_campaign_id and status='scheduled';
  insert into public.scheduled_tasks(workspace_id,campaign_id,task_type,run_at,timezone,created_by)
  values(p_workspace_id,p_campaign_id,'campaign',p_run_at,p_timezone,auth.uid());
end;
$$;

revoke all on function public.reserve_email_quota(uuid, uuid) from public, anon, authenticated;
revoke all on function public.finish_email_quota(uuid, boolean) from public, anon, authenticated;
revoke all on function public.create_company_workspace(text, text) from public, anon;
revoke all on function public.create_campaign_transaction(uuid, jsonb, jsonb) from public, anon;
revoke all on function public.set_campaign_state(uuid, uuid, text) from public, anon;
revoke all on function public.schedule_campaign(uuid, uuid, timestamptz, text) from public, anon;
grant execute on function public.create_company_workspace(text, text) to authenticated, service_role;
grant execute on function public.create_campaign_transaction(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.set_campaign_state(uuid, uuid, text) to authenticated;
grant execute on function public.schedule_campaign(uuid, uuid, timestamptz, text) to authenticated;
