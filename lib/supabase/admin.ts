import { createClient } from "@supabase/supabase-js";

type AdminTable<Row> = {
  Row: Row;
  Insert: Partial<Row>;
  Update: Partial<Row>;
  Relationships: [];
};

type AdminDatabase = {
  public: {
    Tables: {
      automation_executions: AdminTable<{ id: string; workspace_id: string; workflow_id: string; contact_id: string | null; trigger_key: string; status: string; current_step: number; available_at: string; context: Record<string, unknown>; completed_at: string | null }>;
      automation_workflows: AdminTable<{ id: string; workspace_id: string; status: string; trigger_type: string; trigger_config: Record<string, unknown> }>;
      campaign_recipients: AdminTable<{ id: string; workspace_id: string; campaign_id: string; contact_id: string | null; email: string; status: string; provider_message_id: string | null; delivered_at: string | null }>;
      contacts: AdminTable<{ id: string; workspace_id: string; email: string; consent_status: string }>;
      email_events: AdminTable<{ workspace_id: string; campaign_id: string; campaign_recipient_id: string; provider_event_id: string; event_type: string; recipient_email: string; occurred_at: string; metadata: Record<string, unknown> }>;
      email_preferences: AdminTable<{ workspace_id: string; email: string; preferences: Record<string, unknown>; updated_at: string }>;
      smtp_accounts: AdminTable<{ id: string; workspace_id: string; provider: string; host: string; port: number; username: string; encrypted_password: string; sender_name: string; sender_email: string; reply_to_email: string | null; enabled: boolean; last_tested_at: string | null; last_test_ok: boolean | null; last_test_error: string | null; created_by: string | null; created_at: string; updated_at: string }>;
      suppression_list: AdminTable<{ workspace_id: string; email: string; reason: string; source: string }>;
      unsubscribe_tokens: AdminTable<{ id: string; workspace_id: string; contact_id: string | null; email: string; expires_at: string | null; used_at: string | null; token_hash: string }>;
      webhook_events: AdminTable<{ provider: string; provider_event_id: string; event_type: string; payload: Record<string, unknown>; processed_at: string | null; processing_error: string | null }>;
      workspace_invitations: AdminTable<{ id: string; workspace_id: string; email: string; role: string; expires_at: string; accepted_at: string | null; created_at: string; token_hash: string; invited_by: string }>;
      workspace_members: AdminTable<{ id: string; workspace_id: string; user_id: string; role: string; created_at: string }>;
      workspaces: AdminTable<{ id: string; name: string }>;
    };
    Views: Record<string, never>;
    Functions: {
      record_contact_consent: {
        Args: {
          p_workspace_id: string;
          p_contact_id: string;
          p_user_id: string | null;
          p_action: string;
          p_consent_source: string;
          p_evidence: string;
        };
        Returns: undefined;
      };
      create_quick_send_campaign: {
        Args: {
          p_workspace_id: string;
          p_user_id: string;
          p_campaign: Record<string, unknown>;
          p_recipients: string[];
        };
        Returns: string;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

let adminClient: ReturnType<typeof createClient<AdminDatabase>> | undefined;

export function createSupabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error("Supabase service-role access is not configured on the server.");
  }
  if (!adminClient) {
    adminClient = createClient<AdminDatabase>(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return adminClient;
}
