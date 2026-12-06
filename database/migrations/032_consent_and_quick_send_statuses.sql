alter table public.contacts
  add column if not exists consent_evidence text,
  add column if not exists consent_withdrawn_at timestamptz;

alter table public.campaigns
  add column if not exists transactional_reference text;

alter table public.campaigns
  drop constraint if exists campaigns_status_check;
alter table public.campaigns
  add constraint campaigns_status_check check (
    status in (
      'draft', 'scheduled', 'queued', 'sending', 'paused', 'sent', 'partially_sent',
      'completed', 'partially_completed', 'all_suppressed', 'failed', 'cancelled'
    )
  );

create table if not exists public.contact_consent_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  email text not null,
  action text not null check (action in ('granted', 'withdrawn')),
  consent_source text not null,
  evidence text not null,
  recorded_by uuid references auth.users(id) on delete set null,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists contact_consent_events_workspace_contact_idx
  on public.contact_consent_events(workspace_id, contact_id, occurred_at desc);

alter table public.contact_consent_events enable row level security;
create policy contact_consent_events_read_member on public.contact_consent_events
  for select to authenticated using (public.has_workspace_access(workspace_id));
revoke insert, update, delete on public.contact_consent_events from anon, authenticated;
grant select on public.contact_consent_events to authenticated;

create or replace function public.record_contact_consent(
  p_workspace_id uuid,
  p_contact_id uuid,
  p_user_id uuid,
  p_action text,
  p_consent_source text,
  p_evidence text
)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  target_contact public.contacts%rowtype;
  source_value text := trim(coalesce(p_consent_source, ''));
  evidence_value text := trim(coalesce(p_evidence, ''));
begin
  if p_action not in ('granted', 'withdrawn') then raise exception 'Invalid consent action'; end if;
  if length(source_value) not between 2 and 120 then raise exception 'A valid consent source is required'; end if;
  if length(evidence_value) not between 3 and 1000 then raise exception 'Consent evidence or reference is required'; end if;
  if p_user_id is not null and not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = p_user_id
      and m.role in ('owner', 'admin', 'member')
  ) then raise exception 'Workspace edit permission required'; end if;

  select * into target_contact from public.contacts
  where id = p_contact_id and workspace_id = p_workspace_id and deleted_at is null
  for update;
  if not found then raise exception 'Contact not found'; end if;

  if p_action = 'granted' then
    if exists (
      select 1 from public.suppression_list s
      where s.workspace_id = p_workspace_id and lower(s.email) = lower(target_contact.email)
    ) then raise exception 'Suppressed contacts cannot be opted in'; end if;
    update public.contacts set
      consent_status = 'explicit',
      consent_source = source_value,
      consent_evidence = evidence_value,
      consent_at = now(),
      consent_withdrawn_at = null,
      updated_at = now()
    where id = p_contact_id and workspace_id = p_workspace_id;
  else
    update public.contacts set
      consent_status = 'withdrawn',
      consent_source = source_value,
      consent_evidence = evidence_value,
      consent_withdrawn_at = now(),
      updated_at = now()
    where id = p_contact_id and workspace_id = p_workspace_id;
  end if;

  insert into public.contact_consent_events(
    workspace_id, contact_id, email, action, consent_source, evidence, recorded_by
  ) values (
    p_workspace_id, p_contact_id, target_contact.email, p_action, source_value, evidence_value, p_user_id
  );
end;
$$;

revoke all on function public.record_contact_consent(uuid, uuid, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.record_contact_consent(uuid, uuid, uuid, text, text, text)
  to service_role;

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
  category_label text;
  category_value text;
  requires_consent boolean;
  transaction_reference text;
begin
  if auth.uid() is null or not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = auth.uid()
      and m.role in ('owner', 'admin', 'member')
  ) then raise exception 'Workspace edit permission required'; end if;
  if jsonb_typeof(p_recipients) <> 'array' then raise exception 'Recipients must be a JSON array'; end if;

  recipient_count := jsonb_array_length(p_recipients);
  select max_recipients_per_campaign into max_recipients
  from public.email_limits where workspace_id = p_workspace_id;
  if recipient_count < 1 or recipient_count > coalesce(max_recipients, 1000) then
    raise exception 'Campaign recipient limit exceeded';
  end if;

  category_label := coalesce(nullif(trim(p_campaign->>'category'), ''), 'Marketing');
  if nullif(p_campaign->>'template_id', '') is not null then
    select t.category into category_label
    from public.email_templates t
    where t.id = (p_campaign->>'template_id')::uuid and t.workspace_id = p_workspace_id
      and t.active and t.deleted_at is null;
    if category_label is null then raise exception 'Selected template is not active in this workspace'; end if;
  end if;
  category_value := lower(category_label);
  requires_consent := category_value not in ('transactional', 'notification');
  transaction_reference := nullif(trim(p_campaign->>'transactional_reference'), '');
  if p_campaign->>'delivery_mode' <> 'draft' and not requires_consent
     and length(coalesce(transaction_reference, '')) not between 3 and 160 then
    raise exception 'A transaction or service reference is required for transactional messages';
  end if;

  insert into public.campaigns (
    workspace_id, name, description, category, status, template_id, subject,
    html_body, text_body, sender_name, sender_email, reply_to_email,
    track_opens, track_clicks, scheduled_at, timezone, recipient_count, created_by,
    requires_marketing_consent, transactional_reference
  )
  values (
    p_workspace_id, p_campaign->>'name', p_campaign->>'description', category_label,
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
    coalesce(p_campaign->>'timezone', 'UTC'), recipient_count, auth.uid(),
    requires_consent, transaction_reference
  )
  returning id into created_campaign_id;

  with inserted_recipients as (
    insert into public.campaign_recipients (
      workspace_id, campaign_id, contact_id, email, status, error_message
    )
    select p_workspace_id, created_campaign_id,
      case when recipient.id is not null and lower(recipient.email) = lower(trim(r.value->>'email'))
        then recipient.id else null end,
      lower(trim(r.value->>'email')),
      case
        when p_campaign->>'delivery_mode' = 'draft' then 'pending'
        when suppression.reason is not null then 'suppressed'
        when coalesce(r.value->>'status', 'failed') <> 'queued' then coalesce(nullif(r.value->>'status', ''), 'failed')
        when recipient.id is null or recipient.status <> 'active'
          or lower(recipient.email) <> lower(trim(r.value->>'email')) then 'failed'
        when requires_consent and (
          recipient.consent_status <> 'explicit' or nullif(trim(recipient.consent_source), '') is null
          or recipient.consent_at is null or recipient.consent_withdrawn_at is not null
        ) then 'suppressed'
        else 'queued'
      end,
      case
        when suppression.reason is not null then 'Recipient is suppressed (' || suppression.reason || ').'
        when r.value->>'status' = 'queued' and (
          recipient.id is null or recipient.status <> 'active'
          or lower(recipient.email) <> lower(trim(r.value->>'email'))
        )
          then 'Recipient is not an active saved workspace contact.'
        when r.value->>'status' = 'queued' and requires_consent and (
          recipient.consent_status <> 'explicit' or nullif(trim(recipient.consent_source), '') is null
          or recipient.consent_at is null or recipient.consent_withdrawn_at is not null
        ) then 'Active documented marketing consent is required.'
        else r.value->>'error_message'
      end
    from jsonb_array_elements(p_recipients) as r(value)
    left join lateral (
      select c.id, c.status, c.email, c.consent_status, c.consent_source,
        c.consent_at, c.consent_withdrawn_at
      from public.contacts c
      where c.id = nullif(r.value->>'contact_id', '')::uuid
        and c.workspace_id = p_workspace_id and c.deleted_at is null
      limit 1
    ) recipient on true
    left join lateral (
      select s.reason from public.suppression_list s
      where s.workspace_id = p_workspace_id and lower(s.email) = lower(trim(r.value->>'email'))
      limit 1
    ) suppression on true
    returning id, status
  )
  insert into public.email_queue (
    workspace_id, campaign_id, campaign_recipient_id, idempotency_key,
    available_at, status
  )
  select p_workspace_id, created_campaign_id, ir.id,
    created_campaign_id::text || ':' || ir.id::text,
    coalesce(nullif(p_campaign->>'scheduled_at', '')::timestamptz, now()), 'pending'
  from inserted_recipients ir where ir.status = 'queued';

  update public.campaigns set failed_count = (
    select count(*) from public.campaign_recipients r
    where r.workspace_id = p_workspace_id and r.campaign_id = created_campaign_id and r.status = 'failed'
  ) where id = created_campaign_id;

  insert into public.email_logs(
    workspace_id, campaign_id, campaign_recipient_id, recipient_email, subject, status, attempt_count, safe_error
  )
  select r.workspace_id, r.campaign_id, r.id, r.email, p_campaign->>'subject', r.status, 0, r.error_message
  from public.campaign_recipients r
  where r.workspace_id = p_workspace_id and r.campaign_id = created_campaign_id
    and r.status in ('failed', 'suppressed');

  if p_campaign->>'delivery_mode' = 'schedule'
     and exists (select 1 from public.email_queue q where q.campaign_id = created_campaign_id and q.status = 'pending') then
    insert into public.scheduled_tasks(workspace_id, campaign_id, task_type, run_at, timezone, created_by)
    values (p_workspace_id, created_campaign_id, 'campaign',
      (p_campaign->>'scheduled_at')::timestamptz, coalesce(p_campaign->>'timezone', 'UTC'), auth.uid());
  end if;

  if p_campaign->>'delivery_mode' <> 'draft'
     and not exists (select 1 from public.email_queue q where q.campaign_id = created_campaign_id and q.status = 'pending') then
    update public.campaigns set
      status = case
        when not exists (
          select 1 from public.campaign_recipients r where r.campaign_id = created_campaign_id and r.status <> 'suppressed'
        ) then 'all_suppressed'
        else 'failed'
      end,
      completed_at = now(), updated_at = now()
    where id = created_campaign_id;
  end if;
  return created_campaign_id;
end;
$$;

create or replace function public.create_quick_send_campaign(
  p_workspace_id uuid,
  p_user_id uuid,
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
  existing_campaign_id uuid;
  recipient_count integer;
  request_key text;
  requires_consent boolean;
  category_value text;
begin
  if p_user_id is null or not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = p_user_id
      and m.role in ('owner', 'admin', 'member')
  ) then raise exception 'Workspace edit permission required'; end if;

  if jsonb_typeof(p_recipients) <> 'array' then raise exception 'Recipients must be a JSON array'; end if;
  recipient_count := jsonb_array_length(p_recipients);
  if recipient_count < 1 or recipient_count > 5 then raise exception 'Quick email recipient limit is 5'; end if;
  if exists (
    select 1 from jsonb_array_elements_text(p_recipients) r(email)
    where trim(r.email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ) or (
    select count(distinct lower(trim(r.email)))
    from jsonb_array_elements_text(p_recipients) r(email)
  ) <> recipient_count then raise exception 'Invalid or duplicate recipient address'; end if;

  request_key := nullif(p_campaign->>'idempotency_key', '');
  if request_key is null then raise exception 'Idempotency key is required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text || ':' || request_key, 0));
  select id into existing_campaign_id from public.campaigns
  where workspace_id = p_workspace_id and idempotency_key = request_key;
  if existing_campaign_id is not null then return existing_campaign_id; end if;

  category_value := lower(coalesce(nullif(p_campaign->>'category', ''), 'general'));
  if nullif(p_campaign->>'template_id', '') is not null then
    select lower(t.category) into category_value
    from public.email_templates t
    where t.id = (p_campaign->>'template_id')::uuid
      and t.workspace_id = p_workspace_id and t.active and t.deleted_at is null;
    if category_value is null then raise exception 'Selected template is not active in this workspace'; end if;
  end if;
  requires_consent := category_value not in ('transactional', 'notification');
  if not requires_consent and length(trim(coalesce(p_campaign->>'transactional_reference', ''))) not between 3 and 160 then
    raise exception 'A transaction or service reference is required for transactional messages';
  end if;
  if nullif(p_campaign->>'template_id', '') is not null and not exists (
    select 1 from public.email_templates t
    where t.id = (p_campaign->>'template_id')::uuid and t.workspace_id = p_workspace_id
      and t.active and t.deleted_at is null
  ) then raise exception 'Selected template is not active in this workspace'; end if;

  insert into public.campaigns (
    workspace_id, name, category, status, template_id, subject, html_body, text_body,
    sender_name, sender_email, reply_to_email, recipient_count, created_by, quick_send,
    requires_marketing_consent, idempotency_key, transactional_reference
  )
  values (
    p_workspace_id, coalesce(nullif(p_campaign->>'name', ''), 'Quick email'),
    coalesce(nullif(p_campaign->>'category', ''), 'General'), 'queued',
    nullif(p_campaign->>'template_id', '')::uuid, p_campaign->>'subject',
    coalesce(p_campaign->>'html_body', ''), coalesce(p_campaign->>'text_body', ''),
    p_campaign->>'sender_name', p_campaign->>'sender_email', p_campaign->>'reply_to_email',
    recipient_count, p_user_id, true, requires_consent, request_key,
    nullif(trim(p_campaign->>'transactional_reference'), '')
  )
  returning id into created_campaign_id;

  insert into public.campaign_recipients(workspace_id, campaign_id, contact_id, email, status, error_message)
  select p_workspace_id, created_campaign_id, recipient.id, lower(trim(input.email)),
    case
      when suppression.reason is not null then 'suppressed'
      when recipient.id is null and requires_consent then 'suppressed'
      when recipient.id is null then 'failed'
      when recipient.status <> 'active' then 'failed'
      when requires_consent and (
        recipient.consent_status <> 'explicit' or recipient.consent_source is null
        or recipient.consent_at is null or recipient.consent_withdrawn_at is not null
      ) then 'suppressed'
      else 'queued'
    end,
    case
      when suppression.reason is not null then 'Recipient is suppressed (' || suppression.reason || ').'
      when recipient.id is null and requires_consent then 'No saved contact with documented active marketing consent.'
      when recipient.id is null then 'Transactional email requires an active saved contact.'
      when recipient.status <> 'active' then 'Contact is not active.'
      when requires_consent and (
        recipient.consent_status <> 'explicit' or recipient.consent_source is null
        or recipient.consent_at is null or recipient.consent_withdrawn_at is not null
      ) then 'Active documented marketing consent is required.'
      else null
    end
  from jsonb_array_elements_text(p_recipients) input(email)
  left join lateral (
    select c.id, c.status, c.consent_status, c.consent_source, c.consent_at, c.consent_withdrawn_at
    from public.contacts c
    where c.workspace_id = p_workspace_id and lower(c.email) = lower(trim(input.email))
      and c.deleted_at is null
    limit 1
  ) recipient on true
  left join lateral (
    select s.reason from public.suppression_list s
    where s.workspace_id = p_workspace_id and lower(s.email) = lower(trim(input.email))
    limit 1
  ) suppression on true;

  insert into public.email_queue(workspace_id, campaign_id, campaign_recipient_id, idempotency_key, status)
  select p_workspace_id, created_campaign_id, r.id, created_campaign_id::text || ':' || r.id::text, 'pending'
  from public.campaign_recipients r
  where r.workspace_id = p_workspace_id and r.campaign_id = created_campaign_id and r.status = 'queued';

  update public.campaigns set failed_count = (
    select count(*) from public.campaign_recipients r
    where r.workspace_id = p_workspace_id and r.campaign_id = created_campaign_id and r.status = 'failed'
  ) where id = created_campaign_id;

  insert into public.email_logs(
    workspace_id, campaign_id, campaign_recipient_id, recipient_email, subject, status, attempt_count, safe_error
  )
  select r.workspace_id, r.campaign_id, r.id, r.email, p_campaign->>'subject', r.status, 0, r.error_message
  from public.campaign_recipients r
  where r.workspace_id = p_workspace_id and r.campaign_id = created_campaign_id
    and r.status in ('failed', 'suppressed');

  insert into public.audit_logs(workspace_id, actor_id, action, resource_type, resource_id, metadata)
  values (p_workspace_id, p_user_id, 'quick_send.created', 'campaign', created_campaign_id,
    jsonb_build_object('category', category_value, 'recipient_count', recipient_count,
      'requires_marketing_consent', requires_consent,
      'transactional_reference', nullif(trim(p_campaign->>'transactional_reference'), '')));

  if not exists (
    select 1 from public.campaign_recipients r
    where r.workspace_id = p_workspace_id and r.campaign_id = created_campaign_id and r.status = 'queued'
  ) then
    update public.campaigns set
      status = case
        when not exists (
          select 1 from public.campaign_recipients r where r.workspace_id = p_workspace_id
            and r.campaign_id = created_campaign_id and r.status <> 'suppressed'
        ) then 'all_suppressed'
        else 'failed'
      end,
      completed_at = now()
    where id = created_campaign_id;
  end if;
  return created_campaign_id;
end;
$$;

revoke all on function public.create_quick_send_campaign(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.create_quick_send_campaign(uuid, uuid, jsonb, jsonb) to service_role;

update public.campaigns c set status = 'all_suppressed', completed_at = coalesce(c.completed_at, now())
where c.quick_send and c.status = 'failed' and c.failed_count = 0 and c.sent_count = 0
  and exists (select 1 from public.campaign_recipients r where r.campaign_id = c.id)
  and not exists (select 1 from public.campaign_recipients r where r.campaign_id = c.id and r.status <> 'suppressed')
  and not exists (select 1 from public.email_queue q where q.campaign_id = c.id and q.status in ('pending','retry','processing'));
