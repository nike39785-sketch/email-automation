const { createClient, safeConnectionError } = require("./migration-utils");

const requiredTables = [
  "profiles", "workspaces", "workspace_members", "workspace_invitations", "smtp_accounts",
  "email_limits", "email_usage", "contacts", "contact_groups", "contact_group_members",
  "saved_segments", "email_templates", "campaigns", "campaign_recipients", "email_queue",
  "email_logs", "email_events", "suppression_list", "automation_workflows", "automation_steps",
  "automation_executions", "scheduled_tasks", "webhook_events", "audit_logs",
  "unsubscribe_tokens", "email_preferences",
  "contact_consent_events",
];

const requiredIndexes = [
  "workspace_members_user_idx", "workspace_invitations_workspace_idx",
  "contacts_workspace_status_idx", "contacts_workspace_email_idx",
  "contact_group_members_contact_idx", "email_templates_workspace_active_idx",
  "campaigns_workspace_status_idx", "campaigns_scheduled_idx",
  "campaign_recipients_campaign_status_idx", "email_queue_claim_idx",
  "email_queue_expired_lock_idx", "email_logs_workspace_created_idx",
  "email_events_campaign_type_idx", "email_events_provider_event_uidx",
  "suppression_workspace_email_idx", "automation_steps_order_idx",
  "automation_executions_due_idx", "scheduled_tasks_due_idx",
  "webhook_events_unprocessed_idx", "audit_logs_workspace_created_idx",
  "contacts_workspace_id_uidx", "contact_groups_workspace_id_uidx",
  "templates_workspace_id_uidx", "campaigns_workspace_id_uidx",
  "campaign_recipients_workspace_id_uidx", "contact_group_members_workspace_idx",
  "campaigns_workspace_idempotency_key_uidx", "campaigns_quick_send_workspace_created_idx",
  "contact_consent_events_workspace_contact_idx",
];
const requiredForeignKeys = [
  "contact_group_members_group_workspace_fk",
  "contact_group_members_contact_workspace_fk",
  "campaigns_template_workspace_fk",
  "campaign_recipients_campaign_workspace_fk",
  "campaign_recipients_contact_workspace_fk",
];
const rlsPolicyNames = [
  "profiles_read_self", "webhook_events_service_only", "automation_steps_manage_editor",
  "smtp_accounts_read_member", "workspace_invitations_insert_admin",
  "contact_consent_events_read_member",
];
const updatedAtTables = [
  "profiles", "workspaces", "workspace_members", "workspace_invitations",
  "smtp_accounts", "email_limits", "email_usage", "contacts", "contact_groups",
  "saved_segments", "email_templates", "campaigns", "campaign_recipients",
  "email_queue", "automation_workflows", "automation_steps",
  "automation_executions", "scheduled_tasks", "email_preferences",
];

async function main() {
  const client = createClient();
  try {
    await client.connect();
    const [tables, foreignKeys, indexes, policies, functions, triggers, rlsTables, columns] = await Promise.all([
      client.query("select tablename from pg_tables where schemaname = 'public'"),
      client.query("select conname from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace"),
      client.query("select indexname from pg_indexes where schemaname = 'public'"),
      client.query("select policyname from pg_policies where schemaname = 'public'"),
      client.query("select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'"),
      client.query("select n.nspname as schema_name, c.relname as table_name, t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public','auth') and not t.tgisinternal"),
      client.query("select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and c.relrowsecurity"),
      client.query("select table_name, column_name from information_schema.columns where table_schema='public' and ((table_name='email_templates' and column_name='description') or (table_name='campaigns' and column_name in ('quick_send','requires_marketing_consent','idempotency_key','transactional_reference')) or (table_name='contacts' and column_name in ('consent_status','consent_source','consent_at','consent_evidence','consent_withdrawn_at')))"),
    ]);

    const tableNames = new Set(tables.rows.map((row) => row.tablename));
    const missingTables = requiredTables.filter((name) => !tableNames.has(name));
    const rlsEnabled = new Set(rlsTables.rows.map((row) => row.relname));
    const missingRls = requiredTables.filter((name) => !rlsEnabled.has(name));
    const indexNames = new Set(indexes.rows.map((row) => row.indexname));
    const missingIndexes = requiredIndexes.filter((name) => !indexNames.has(name));
    const foreignKeyNames = new Set(foreignKeys.rows.map((row) => row.conname));
    const missingForeignKeys = requiredForeignKeys.filter((name) => !foreignKeyNames.has(name));
    const policyNames = new Set(policies.rows.map((row) => row.policyname));
    const missingPolicies = rlsPolicyNames.filter((name) => !policyNames.has(name));
    const functionNames = new Set(functions.rows.map((row) => row.proname));
    const missingFunctions = [
      "set_updated_at", "handle_new_auth_user", "reserve_email_quota",
      "finish_email_quota", "create_company_workspace", "create_campaign_transaction",
      "create_quick_send_campaign", "capture_quick_send_suppression_reason",
      "record_contact_consent", "set_campaign_state", "schedule_campaign",
      "has_workspace_access", "has_workspace_role",
    ]
      .filter((name) => !functionNames.has(name));
    const requiredColumns = new Set([
      "email_templates.description",
      "campaigns.quick_send",
      "campaigns.requires_marketing_consent",
      "campaigns.idempotency_key",
      "campaigns.transactional_reference",
      "contacts.consent_status",
      "contacts.consent_source",
      "contacts.consent_at",
      "contacts.consent_evidence",
      "contacts.consent_withdrawn_at",
    ]);
    for (const row of columns.rows) requiredColumns.delete(`${row.table_name}.${row.column_name}`);
    const triggerNames = new Set(triggers.rows.map((row) => `${row.schema_name}.${row.table_name}:${row.tgname}`));
    const missingTriggers = [
      "auth.users:auth_user_created_profile",
      ...updatedAtTables.map((table) => `public.${table}:${table}_updated_at`),
      "public.campaign_recipients:campaign_recipients_quick_send_suppression_reason",
    ].filter((trigger) => !triggerNames.has(trigger));
    const checks = [
      ["required tables", missingTables.length === 0, missingTables.join(", ")],
      ["foreign keys", foreignKeys.rows.length >= requiredTables.length && missingForeignKeys.length === 0, missingForeignKeys.join(", ") || `${foreignKeys.rows.length} found`],
      ["required indexes", missingIndexes.length === 0, missingIndexes.join(", ")],
      ["quick-send columns", requiredColumns.size === 0, Array.from(requiredColumns).join(", ")],
      ["RLS enabled", missingRls.length === 0, missingRls.join(", ")],
      ["RLS policies", policies.rows.length >= 50 && missingPolicies.length === 0, missingPolicies.join(", ") || `${policies.rows.length} found`],
      ["functions", missingFunctions.length === 0, missingFunctions.join(", ")],
      ["triggers", missingTriggers.length === 0, missingTriggers.join(", ") || `${triggers.rows.length} found`],
    ];
    for (const [label, passed, detail] of checks) {
      process.stdout.write(`${passed ? "PASS" : "FAIL"} ${label}${detail ? `: ${detail}` : ""}\n`);
    }
    if (checks.some(([, passed]) => !passed)) process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`Database verification failed (${safeConnectionError(error)}). No database schema changes were made.\n`);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

main();
