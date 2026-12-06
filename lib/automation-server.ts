import type { ApiContext } from "@/lib/api-context";
import type { AutomationStep, AutomationTrigger } from "@/lib/automation";

/** Checks that every template and group referenced by a workflow belongs to the active workspace. */
export async function findForeignReferences(
  context: ApiContext,
  trigger: AutomationTrigger,
  steps: AutomationStep[],
): Promise<string | null> {
  const templateIds = new Set<string>();
  const groupIds = new Set<string>();
  if (trigger.trigger_type === "group_joined") groupIds.add(trigger.trigger_config.group_id);
  for (const step of steps) {
    if (step.step_type === "send_email") templateIds.add(step.config.template_id);
    if (step.step_type === "add_to_group" || step.step_type === "remove_from_group") groupIds.add(step.config.group_id);
  }
  if (templateIds.size) {
    const { data, error } = await context.supabase.from("email_templates").select("id")
      .eq("workspace_id", context.workspaceId).eq("active", true).is("deleted_at", null)
      .in("id", Array.from(templateIds));
    if (error || (data ?? []).length !== templateIds.size) return "One of the selected templates was not found or is inactive.";
  }
  if (groupIds.size) {
    const { data, error } = await context.supabase.from("contact_groups").select("id")
      .eq("workspace_id", context.workspaceId).in("id", Array.from(groupIds));
    if (error || (data ?? []).length !== groupIds.size) return "One of the selected groups was not found.";
  }
  return null;
}

/** Replaces a workflow's steps: upserts the new list by position, then removes any leftover later steps. */
export async function replaceWorkflowSteps(context: ApiContext, workflowId: string, steps: AutomationStep[]) {
  const { error } = await context.supabase.from("automation_steps").upsert(
    steps.map((step, index) => ({ workflow_id: workflowId, step_order: index, step_type: step.step_type, config: step.config })),
    { onConflict: "workflow_id,step_order" },
  );
  if (error) return error;
  const { error: cleanupError } = await context.supabase.from("automation_steps").delete()
    .eq("workflow_id", workflowId).gte("step_order", steps.length);
  return cleanupError;
}

export async function getWorkflowStats(context: ApiContext, workflowIds: string[]) {
  const stats = new Map<string, { active: number; completed: number; stopped: number; failed: number }>();
  await Promise.all(workflowIds.map(async (workflowId) => {
    const count = async (statuses: string[]) => {
      const { count: total } = await context.supabase.from("automation_executions")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", context.workspaceId).eq("workflow_id", workflowId).in("status", statuses);
      return total ?? 0;
    };
    const [active, completed, stopped, failed] = await Promise.all([
      count(["pending", "waiting", "running"]), count(["completed"]), count(["stopped"]), count(["failed"]),
    ]);
    stats.set(workflowId, { active, completed, stopped, failed });
  }));
  return stats;
}
