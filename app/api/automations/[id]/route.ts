import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasAdminAccess, hasEditAccess } from "@/lib/api-context";
import { automationSchema, prepareTriggerConfig, validateStepSequence } from "@/lib/automation";
import { findForeignReferences, replaceWorkflowSteps } from "@/lib/automation-server";

const patchSchema = z.union([
  z.object({ status: z.enum(["active", "paused"]) }).strict(),
  automationSchema,
]);

/** Recent contacts that went through a workflow. */
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!z.string().uuid().safeParse(params.id).success) return NextResponse.json({ error: "Automation not found." }, { status: 404 });
  const { data, error } = await context.supabase.from("automation_executions")
    .select("id, status, current_step, available_at, last_error, created_at, completed_at, contacts(email, first_name)")
    .eq("workspace_id", context.workspaceId).eq("workflow_id", params.id)
    .order("created_at", { ascending: false }).limit(100);
  if (error) return NextResponse.json({ error: "Could not load automation activity." }, { status: 500 });
  return NextResponse.json({ data });
}

/** Either switches a workflow on/off, or replaces its name, trigger and steps. */
export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot edit automations." }, { status: 403 });
  if (!z.string().uuid().safeParse(params.id).success) return NextResponse.json({ error: "Automation not found." }, { status: 404 });
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Some automation fields are missing or invalid." }, { status: 400 });

  const { data: existing } = await context.supabase.from("automation_workflows")
    .select("id, status, trigger_type, trigger_config")
    .eq("workspace_id", context.workspaceId).eq("id", params.id).neq("status", "archived").maybeSingle();
  if (!existing) return NextResponse.json({ error: "Automation not found." }, { status: 404 });

  if ("status" in parsed.data && !("steps" in parsed.data)) {
    const status = parsed.data.status;
    const values: Record<string, unknown> = { status };
    // When a group workflow is switched on for the first time, only people who join from now on start it
    // (unless "include existing members" is ticked).
    if (status === "active" && existing.trigger_type === "group_joined") {
      const config = (existing.trigger_config ?? {}) as Record<string, unknown>;
      if (!config.include_existing && !config.enroll_after) {
        values.trigger_config = { ...config, enroll_after: new Date().toISOString() };
      }
    }
    const { error } = await context.supabase.from("automation_workflows").update(values)
      .eq("workspace_id", context.workspaceId).eq("id", params.id);
    if (error) return NextResponse.json({ error: "Could not change the automation status." }, { status: 400 });
    return NextResponse.json({ ok: true });
  }

  const value = automationSchema.parse(parsed.data);
  const problems = validateStepSequence(value.steps, value.trigger.trigger_type);
  if (problems.length) return NextResponse.json({ error: problems.join(" ") }, { status: 400 });
  const foreign = await findForeignReferences(context, value.trigger, value.steps);
  if (foreign) return NextResponse.json({ error: foreign }, { status: 400 });

  const previousConfig = existing.trigger_type === value.trigger.trigger_type
    ? (existing.trigger_config ?? {}) as Record<string, unknown>
    : undefined;
  // Pause while steps change so the worker never runs a half-saved workflow.
  const { error: pauseError } = await context.supabase.from("automation_workflows").update({
    name: value.name,
    description: value.description ?? null,
    trigger_type: value.trigger.trigger_type,
    trigger_config: prepareTriggerConfig(value.trigger, value.status === "active", previousConfig),
    status: existing.status === "active" ? "paused" : existing.status,
  }).eq("workspace_id", context.workspaceId).eq("id", params.id);
  if (pauseError) return NextResponse.json({ error: "Could not save the automation." }, { status: 400 });
  const stepError = await replaceWorkflowSteps(context, params.id, value.steps);
  if (stepError) return NextResponse.json({ error: "Could not save the automation steps. It has been left paused." }, { status: 400 });
  const { error: statusError } = await context.supabase.from("automation_workflows").update({ status: value.status })
    .eq("workspace_id", context.workspaceId).eq("id", params.id);
  if (statusError) return NextResponse.json({ error: "Steps were saved, but the status could not be updated." }, { status: 400 });
  return NextResponse.json({ ok: true });
}

/** Archives a workflow; the worker no longer runs it for anyone. */
export async function DELETE(_request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasAdminAccess(context.role)) return NextResponse.json({ error: "Only workspace admins can delete automations." }, { status: 403 });
  if (!z.string().uuid().safeParse(params.id).success) return NextResponse.json({ error: "Automation not found." }, { status: 404 });
  const { error } = await context.supabase.from("automation_workflows").update({ status: "archived" })
    .eq("workspace_id", context.workspaceId).eq("id", params.id);
  if (error) return NextResponse.json({ error: "Could not delete the automation." }, { status: 400 });
  return NextResponse.json({ ok: true });
}
