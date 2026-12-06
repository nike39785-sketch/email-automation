alter table public.email_templates
  add column if not exists description text;

alter table public.campaigns
  add column if not exists quick_send boolean not null default false,
  add column if not exists requires_marketing_consent boolean not null default true,
  add column if not exists idempotency_key text;

create unique index if not exists campaigns_workspace_idempotency_key_uidx
  on public.campaigns(workspace_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists campaigns_quick_send_workspace_created_idx
  on public.campaigns(workspace_id, created_at desc)
  where quick_send and deleted_at is null;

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
begin
  if p_user_id is null or not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace_id and m.user_id = p_user_id
      and m.role in ('owner', 'admin', 'member')
  ) then raise exception 'Workspace edit permission required'; end if;

  if jsonb_typeof(p_recipients) <> 'array' then
    raise exception 'Recipients must be a JSON array';
  end if;
  recipient_count := jsonb_array_length(p_recipients);
  if recipient_count < 1 or recipient_count > 5 then
    raise exception 'Quick email recipient limit is 5';
  end if;
  if exists (
    select 1 from jsonb_array_elements_text(p_recipients) r(email)
    where trim(r.email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ) or (
    select count(distinct lower(trim(r.email)))
    from jsonb_array_elements_text(p_recipients) r(email)
  ) <> recipient_count then
    raise exception 'Invalid or duplicate recipient address';
  end if;

  request_key := nullif(p_campaign->>'idempotency_key', '');
  if request_key is null then raise exception 'Idempotency key is required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id::text || ':' || request_key, 0));
  select id into existing_campaign_id
  from public.campaigns
  where workspace_id = p_workspace_id and idempotency_key = request_key;
  if existing_campaign_id is not null then return existing_campaign_id; end if;

  if nullif(p_campaign->>'template_id', '') is not null and not exists (
    select 1 from public.email_templates t
    where t.id = (p_campaign->>'template_id')::uuid
      and t.workspace_id = p_workspace_id
      and t.active
      and t.deleted_at is null
  ) then raise exception 'Selected template is not active in this workspace'; end if;

  requires_consent := coalesce((p_campaign->>'requires_marketing_consent')::boolean, true);
  insert into public.campaigns (
    workspace_id, name, description, category, status, template_id, subject,
    html_body, text_body, sender_name, sender_email, reply_to_email,
    recipient_count, created_by, quick_send, requires_marketing_consent, idempotency_key
  )
  values (
    p_workspace_id,
    coalesce(nullif(p_campaign->>'name', ''), 'Quick email'),
    p_campaign->>'description',
    coalesce(nullif(p_campaign->>'category', ''), 'General'),
    'queued',
    nullif(p_campaign->>'template_id', '')::uuid,
    p_campaign->>'subject',
    coalesce(p_campaign->>'html_body', ''),
    coalesce(p_campaign->>'text_body', ''),
    p_campaign->>'sender_name',
    p_campaign->>'sender_email',
    p_campaign->>'reply_to_email',
    recipient_count,
    p_user_id,
    true,
    requires_consent,
    request_key
  )
  returning id into created_campaign_id;

  insert into public.campaign_recipients (
    workspace_id, campaign_id, contact_id, email, status, error_message
  )
  select
    p_workspace_id,
    created_campaign_id,
    recipient.id,
    lower(trim(input.email)),
    case
      when suppression.reason is not null then 'suppressed'
      when recipient.id is not null and recipient.status <> 'active' then 'failed'
      when requires_consent and (
        recipient.id is null or recipient.consent_status not in ('explicit', 'implicit')
      ) then 'suppressed'
      else 'queued'
    end,
    case
      when suppression.reason is not null then 'Recipient is on the workspace suppression list.'
      when recipient.id is not null and recipient.status <> 'active' then 'Contact is not active.'
      when requires_consent and (
        recipient.id is null or recipient.consent_status not in ('explicit', 'implicit')
      ) then 'Active marketing consent is required.'
      else null
    end
  from jsonb_array_elements_text(p_recipients) input(email)
  left join lateral (
    select c.id, c.status, c.consent_status
    from public.contacts c
    where c.workspace_id = p_workspace_id
      and lower(c.email) = lower(trim(input.email))
      and c.deleted_at is null
    limit 1
  ) recipient on true
  left join lateral (
    select s.reason
    from public.suppression_list s
    where s.workspace_id = p_workspace_id
      and lower(s.email) = lower(trim(input.email))
    limit 1
  ) suppression on true;

  insert into public.email_queue (
    workspace_id, campaign_id, campaign_recipient_id, idempotency_key, status
  )
  select p_workspace_id, created_campaign_id, r.id,
    created_campaign_id::text || ':' || r.id::text, 'pending'
  from public.campaign_recipients r
  where r.workspace_id = p_workspace_id
    and r.campaign_id = created_campaign_id
    and r.status = 'queued';

  update public.campaigns
  set failed_count = (
    select count(*) from public.campaign_recipients r
    where r.workspace_id = p_workspace_id
      and r.campaign_id = created_campaign_id
      and r.status = 'failed'
  )
  where id = created_campaign_id;

  insert into public.email_logs (
    workspace_id, campaign_id, campaign_recipient_id, recipient_email,
    subject, status, attempt_count, safe_error
  )
  select r.workspace_id, r.campaign_id, r.id, r.email, p_campaign->>'subject',
    r.status, 0, r.error_message
  from public.campaign_recipients r
  where r.workspace_id = p_workspace_id
    and r.campaign_id = created_campaign_id
    and r.status in ('failed', 'suppressed');

  if not exists (
    select 1 from public.campaign_recipients r
    where r.workspace_id = p_workspace_id
      and r.campaign_id = created_campaign_id
      and r.status = 'queued'
  ) then
    update public.campaigns
    set status = 'failed', failed_count = (
      select count(*) from public.campaign_recipients r
      where r.workspace_id = p_workspace_id
        and r.campaign_id = created_campaign_id
        and r.status = 'failed'
    ), completed_at = now()
    where id = created_campaign_id;
  end if;

  return created_campaign_id;
end;
$$;

revoke all on function public.create_quick_send_campaign(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.create_quick_send_campaign(uuid, uuid, jsonb, jsonb) to service_role;
