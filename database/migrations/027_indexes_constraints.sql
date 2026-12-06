create index if not exists workspace_members_user_idx on public.workspace_members(user_id, workspace_id);
create index if not exists workspace_invitations_workspace_idx on public.workspace_invitations(workspace_id, expires_at);
create index if not exists contacts_workspace_status_idx on public.contacts(workspace_id, status) where deleted_at is null;
create index if not exists contacts_workspace_email_idx on public.contacts(workspace_id, lower(email));
create index if not exists contact_group_members_contact_idx on public.contact_group_members(contact_id);
create index if not exists email_templates_workspace_active_idx on public.email_templates(workspace_id, active) where deleted_at is null;
create index if not exists campaigns_workspace_status_idx on public.campaigns(workspace_id, status) where deleted_at is null;
create index if not exists campaigns_scheduled_idx on public.campaigns(scheduled_at) where status = 'scheduled';
create index if not exists campaign_recipients_campaign_status_idx on public.campaign_recipients(campaign_id, status);
create index if not exists email_queue_claim_idx on public.email_queue(status, available_at) where status in ('pending', 'retry');
create index if not exists email_queue_expired_lock_idx on public.email_queue(locked_at) where status = 'processing';
create index if not exists email_logs_workspace_created_idx on public.email_logs(workspace_id, created_at desc);
create index if not exists email_events_campaign_type_idx on public.email_events(campaign_id, event_type, occurred_at desc);
create unique index if not exists email_events_provider_event_uidx on public.email_events(provider_event_id) where provider_event_id is not null;
create index if not exists suppression_workspace_email_idx on public.suppression_list(workspace_id, lower(email));
create index if not exists automation_steps_order_idx on public.automation_steps(workflow_id, step_order);
create index if not exists automation_executions_due_idx on public.automation_executions(status, available_at) where status in ('pending', 'waiting');
create index if not exists scheduled_tasks_due_idx on public.scheduled_tasks(status, run_at) where status = 'scheduled';
create index if not exists webhook_events_unprocessed_idx on public.webhook_events(received_at) where processed_at is null;
create index if not exists audit_logs_workspace_created_idx on public.audit_logs(workspace_id, created_at desc);
create unique index if not exists contacts_workspace_id_uidx on public.contacts(workspace_id, id);
create unique index if not exists contact_groups_workspace_id_uidx on public.contact_groups(workspace_id, id);
create unique index if not exists templates_workspace_id_uidx on public.email_templates(workspace_id, id);
create unique index if not exists campaigns_workspace_id_uidx on public.campaigns(workspace_id, id);
create unique index if not exists campaign_recipients_workspace_id_uidx on public.campaign_recipients(workspace_id, id);
create index if not exists contact_group_members_workspace_idx on public.contact_group_members(workspace_id);

alter table public.contact_group_members
  add constraint contact_group_members_group_workspace_fk
  foreign key (workspace_id, group_id) references public.contact_groups(workspace_id, id) on delete cascade;
alter table public.contact_group_members
  add constraint contact_group_members_contact_workspace_fk
  foreign key (workspace_id, contact_id) references public.contacts(workspace_id, id) on delete cascade;
alter table public.campaigns
  add constraint campaigns_template_workspace_fk
  foreign key (workspace_id, template_id) references public.email_templates(workspace_id, id) on delete set null (template_id);
alter table public.campaign_recipients
  add constraint campaign_recipients_campaign_workspace_fk
  foreign key (workspace_id, campaign_id) references public.campaigns(workspace_id, id) on delete cascade;
alter table public.campaign_recipients
  add constraint campaign_recipients_contact_workspace_fk
  foreign key (workspace_id, contact_id) references public.contacts(workspace_id, id) on delete set null (contact_id);
