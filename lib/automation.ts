import { z } from "zod";

export const conditionChecks = ["opened", "not_opened", "clicked", "not_clicked"] as const;

const uuid = z.string().uuid();

export const automationStepSchema = z.discriminatedUnion("step_type", [
  z.object({ step_type: z.literal("send_email"), config: z.object({ template_id: uuid }).strict() }).strict(),
  z.object({
    step_type: z.literal("wait"),
    config: z.object({ delay_seconds: z.number().int().min(60).max(30 * 24 * 3600) }).strict(),
  }).strict(),
  z.object({
    step_type: z.literal("condition"),
    config: z.object({
      check: z.enum(conditionChecks),
      otherwise: z.enum(["stop", "skip_to"]).default("stop"),
      skip_to: z.number().int().min(0).max(49).optional(),
    }).strict(),
  }).strict(),
  z.object({ step_type: z.literal("add_to_group"), config: z.object({ group_id: uuid }).strict() }).strict(),
  z.object({ step_type: z.literal("remove_from_group"), config: z.object({ group_id: uuid }).strict() }).strict(),
  z.object({ step_type: z.literal("add_tag"), config: z.object({ tag: z.string().trim().min(1).max(60) }).strict() }).strict(),
  z.object({ step_type: z.literal("stop"), config: z.object({}).strict().default({}) }).strict(),
]);

export type AutomationStep = z.infer<typeof automationStepSchema>;

export const automationTriggerSchema = z.discriminatedUnion("trigger_type", [
  z.object({
    trigger_type: z.literal("group_joined"),
    trigger_config: z.object({
      group_id: uuid,
      include_existing: z.boolean().default(false),
      start_at: z.string().datetime().nullable().optional(),
    }).strict(),
  }).strict(),
  z.object({
    trigger_type: z.literal("event"),
    trigger_config: z.object({
      event_type: z.enum(["delivered", "opened", "clicked", "soft_bounce", "hard_bounce", "blocked"]),
    }).strict(),
  }).strict(),
]);

export type AutomationTrigger = z.infer<typeof automationTriggerSchema>;

export const automationSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().max(2000).nullable().optional(),
  status: z.enum(["draft", "active", "paused"]).default("draft"),
  trigger: automationTriggerSchema,
  steps: z.array(automationStepSchema).min(1).max(50),
}).strict();

/** Returns a list of human-readable problems with the step sequence (empty when valid). */
export function validateStepSequence(steps: AutomationStep[], triggerType: AutomationTrigger["trigger_type"] = "group_joined"): string[] {
  const problems: string[] = [];
  if (!steps.some((step) => step.step_type === "send_email")) {
    problems.push("Add at least one Send email step.");
  }
  steps.forEach((step, index) => {
    if (step.step_type === "condition") {
      // Event-triggered workflows can check the email that triggered them.
      const sentBefore = triggerType === "event" || steps.slice(0, index).some((item) => item.step_type === "send_email");
      if (!sentBefore) problems.push(`Step ${index + 1}: a condition needs a Send email step before it.`);
      if (step.config.otherwise === "skip_to") {
        const target = step.config.skip_to;
        if (target === undefined || target <= index || target >= steps.length) {
          problems.push(`Step ${index + 1}: "skip to" must point to a later step.`);
        }
      }
    }
  });
  return problems;
}

/** Stamps trigger settings that must be decided on the server when a workflow is (re)activated. */
export function prepareTriggerConfig(trigger: AutomationTrigger, activating: boolean, previous?: Record<string, unknown>) {
  if (trigger.trigger_type !== "group_joined") return trigger.trigger_config;
  const previousEnrollAfter = typeof previous?.enroll_after === "string" ? previous.enroll_after : undefined;
  return {
    ...trigger.trigger_config,
    enroll_after: trigger.trigger_config.include_existing
      ? null
      : activating && !previousEnrollAfter ? new Date().toISOString() : previousEnrollAfter ?? null,
  };
}

export function describeDelay(seconds: number): string {
  if (seconds % 86400 === 0) return `${seconds / 86400} day(s)`;
  if (seconds % 3600 === 0) return `${seconds / 3600} hour(s)`;
  return `${Math.round(seconds / 60)} minute(s)`;
}
