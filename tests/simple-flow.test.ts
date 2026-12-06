import { describe, expect, it } from "vitest";
import { automationSchema, describeDelay, prepareTriggerConfig, validateStepSequence, type AutomationStep } from "@/lib/automation";
import { htmlToPlainText, looksLikeHtml, plainTextToHtml } from "@/lib/plain-text";

const templateId = "7f1d1c55-9f61-4a0b-9d5e-2b6b0e6f4a11";
const groupId = "1b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b";

describe("plain text templates", () => {
  it("turns typed text into paragraphs and line breaks, escaping HTML", () => {
    expect(plainTextToHtml("Hi {{first_name}},\nline two\n\nBye <you> & me"))
      .toBe("<p>Hi {{first_name}},<br>line two</p>\n<p>Bye &lt;you&gt; &amp; me</p>");
  });

  it("round-trips simple HTML back to readable text", () => {
    expect(htmlToPlainText("<p>Hello<br>there</p><p>Thanks &amp; bye</p>")).toBe("Hello\nthere\n\nThanks & bye");
  });

  it("detects HTML", () => {
    expect(looksLikeHtml("Hello there")).toBe(false);
    expect(looksLikeHtml("<p>Hello</p>")).toBe(true);
  });
});

describe("automation builder validation", () => {
  const base = {
    name: "Welcome",
    status: "active" as const,
    trigger: { trigger_type: "group_joined" as const, trigger_config: { group_id: groupId, include_existing: false } },
  };

  it("accepts a welcome series with waits and a condition", () => {
    const parsed = automationSchema.safeParse({
      ...base,
      steps: [
        { step_type: "send_email", config: { template_id: templateId } },
        { step_type: "wait", config: { delay_seconds: 2 * 86400 } },
        { step_type: "condition", config: { check: "not_opened", otherwise: "stop" } },
        { step_type: "send_email", config: { template_id: templateId } },
        { step_type: "add_to_group", config: { group_id: groupId } },
      ],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(validateStepSequence(parsed.data.steps)).toEqual([]);
  });

  it("rejects waits longer than the worker supports and unknown step fields", () => {
    expect(automationSchema.safeParse({ ...base, steps: [{ step_type: "wait", config: { delay_seconds: 31 * 86400 } }] }).success).toBe(false);
    expect(automationSchema.safeParse({ ...base, steps: [{ step_type: "send_email", config: { template_id: templateId, extra: 1 } }] }).success).toBe(false);
  });

  it("requires an email step and a sent email before a condition", () => {
    const steps: AutomationStep[] = [
      { step_type: "condition", config: { check: "opened", otherwise: "stop" } },
      { step_type: "wait", config: { delay_seconds: 3600 } },
    ];
    const problems = validateStepSequence(steps);
    expect(problems.some((problem) => problem.includes("Send email"))).toBe(true);
    expect(problems.some((problem) => problem.includes("Step 1"))).toBe(true);
    // Event-triggered workflows may check the triggering email.
    expect(validateStepSequence([...steps, { step_type: "send_email", config: { template_id: templateId } }], "event")).toEqual([]);
  });

  it("only allows jumping forward, so automations cannot loop", () => {
    const steps: AutomationStep[] = [
      { step_type: "send_email", config: { template_id: templateId } },
      { step_type: "condition", config: { check: "clicked", otherwise: "skip_to", skip_to: 0 } },
      { step_type: "send_email", config: { template_id: templateId } },
    ];
    expect(validateStepSequence(steps)).toEqual(['Step 2: "skip to" must point to a later step.']);
  });

  it("starts group workflows only for new joiners unless existing members are included", () => {
    const fresh = prepareTriggerConfig(base.trigger, true) as Record<string, unknown>;
    expect(typeof fresh.enroll_after).toBe("string");
    const kept = prepareTriggerConfig(base.trigger, true, { enroll_after: "2026-01-01T00:00:00.000Z" }) as Record<string, unknown>;
    expect(kept.enroll_after).toBe("2026-01-01T00:00:00.000Z");
    const everyone = prepareTriggerConfig({ ...base.trigger, trigger_config: { group_id: groupId, include_existing: true } }, true) as Record<string, unknown>;
    expect(everyone.enroll_after).toBeNull();
  });

  it("describes delays in friendly units", () => {
    expect(describeDelay(2 * 86400)).toBe("2 day(s)");
    expect(describeDelay(7200)).toBe("2 hour(s)");
    expect(describeDelay(900)).toBe("15 minute(s)");
  });
});
