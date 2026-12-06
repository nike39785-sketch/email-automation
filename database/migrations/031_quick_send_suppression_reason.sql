create or replace function public.capture_quick_send_suppression_reason()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  is_quick_send boolean;
  suppression_reason text;
begin
  if new.status <> 'suppressed' then return new; end if;

  select c.quick_send into is_quick_send
  from public.campaigns c
  where c.id = new.campaign_id and c.workspace_id = new.workspace_id;
  if not coalesce(is_quick_send, false) then return new; end if;

  select s.reason into suppression_reason
  from public.suppression_list s
  where s.workspace_id = new.workspace_id
    and lower(s.email) = lower(new.email)
  limit 1;
  if suppression_reason is not null then
    new.error_message := 'Recipient is suppressed (' || suppression_reason || ').';
  end if;
  return new;
end;
$$;

drop trigger if exists campaign_recipients_quick_send_suppression_reason on public.campaign_recipients;
create trigger campaign_recipients_quick_send_suppression_reason
before insert on public.campaign_recipients
for each row execute function public.capture_quick_send_suppression_reason();
