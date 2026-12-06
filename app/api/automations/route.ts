import { NextResponse } from "next/server";
import { getApiContext, hasEditAccess } from "@/lib/api-context";
import { automationSchema, prepareTriggerConfig, validateStepSequence } from "@/lib/automation";
import { findForeignReferences, getWorkflowStats, replaceWorkflowSteps } from "@/lib/automation-server";

/** Lists workflows with their steps and how many contacts are in each state. */
export async function GET() {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { data: workflows, error } = await context.supabase.from("automation_workflows")
    .select("id, name, description, trigger_type, trigger_config, status, created_at, updated_at")
    .eq("workspace_id", context.workspaceId).neq("status", "archived")
    .order("created_at", { ascending: false }).limit(100);
  if (error) return NextResponse.json({ error: "Could not load automations." }, { status: 500 });
  const ids = (workflows ?? []).map((workflow) => workflow.id);
  const { data: steps, error: stepError } = ids.length
    ? await context.supabase.from("automation_steps").select("workflow_id, step_order, step_type, config")
      .in("workflow_id", ids).order("step_order", { ascending: true })
    : { data: [], error: null };
  if (stepError) return NextResponse.json({ error: "Could not load automation steps." }, { status: 500 });
  const stats = await getWorkflowStats(context, ids);
  return NextResponse.json({
    data: (workflows ?? []).map((workflow) => ({
      ...workflow,
      steps: (steps ?? []).filter((step) => step.workflow_id === workflow.id)
        .map(({ step_type, config }) => ({ step_type, config })),
      stats: stats.get(workflow.id) ?? { active: 0, completed: 0, stopped: 0, failed: 0 },
    })),
  });
}

/** Creates a workflow together with its trigger and steps. */
export async function POST(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot create automations." }, { status: 403 });
  const parsed = automationSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Some automation fields are missing or invalid.", details: parsed.error.flatten() }, { status: 400 });
  const value = parsed.data;
  const problems = validateStepSequence(value.steps, value.trigger.trigger_type);
  if (problems.length) return NextResponse.json({ error: problems.join(" ") }, { status: 400 });
  const foreign = await findForeignReferences(context, value.trigger, value.steps);
  if (foreign) return NextResponse.json({ error: foreign }, { status: 400 });

  const { data: workflow, error } = await context.supabase.from("automation_workflows").insert({
    workspace_id: context.workspaceId,
    name: value.name,
    description: value.description ?? null,
    trigger_type: value.trigger.trigger_type,
    trigger_config: prepareTriggerConfig(value.trigger, value.status === "active"),
    // Saved as draft until the steps exist, so the worker never sees a step-less active workflow.
    status: "draft",
    created_by: context.userId,
  }).select("id").single();
  if (error || !workflow) {
    return NextResponse.json({ error: "Could not create the automation. Has database migration 033 been applied?" }, { status: 400 });
  }
  const stepError = await replaceWorkflowSteps(context, workflow.id, value.steps);
  if (stepError) return NextResponse.json({ error: "Automation was created, but its steps could not be saved." }, { status: 400 });
  if (value.status !== "draft") {
    await context.supabase.from("automation_workflows").update({ status: value.status })
      .eq("workspace_id", context.workspaceId).eq("id", workflow.id);
  }
  return NextResponse.json({ data: { id: workflow.id } }, { status: 201 });
}
