"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { describeDelay } from "@/lib/automation";
import { Card, Notice, inputClass, primaryButton, readJson, secondaryButton } from "@/components/ui";

type Group = { id: string; name: string };
type Template = { id: string; name: string; active: boolean };
type StepType = "send_email" | "wait" | "condition" | "add_to_group" | "remove_from_group" | "add_tag" | "stop";
type Step = { step_type: StepType; config: Record<string, unknown> };
type Trigger =
  | { trigger_type: "group_joined"; trigger_config: { group_id: string; include_existing: boolean } }
  | { trigger_type: "event"; trigger_config: { event_type: string } };
type Stats = { active: number; completed: number; stopped: number; failed: number };
type Workflow = {
  id: string;
  name: string;
  status: string;
  trigger_type: string;
  trigger_config: Record<string, unknown>;
  steps: Step[];
  stats: Stats;
};
type Activity = { id: string; status: string; current_step: number; available_at: string; last_error: string | null; created_at: string; contacts: { email: string; first_name: string | null } | null };
type Draft = { id: string | null; name: string; trigger: Trigger; steps: Step[] };

const stepLabels: Record<StepType, string> = {
  send_email: "Send email",
  wait: "Wait",
  condition: "Check (if…)",
  add_to_group: "Add to group",
  remove_from_group: "Remove from group",
  add_tag: "Add tag",
  stop: "End",
};
const checkLabels: Record<string, string> = {
  opened: "opened the last email",
  not_opened: "did NOT open the last email",
  clicked: "clicked a link in the last email",
  not_clicked: "did NOT click the last email",
};
const eventLabels: Record<string, string> = {
  delivered: "receives any email", opened: "opens any email", clicked: "clicks a link in any email",
  soft_bounce: "has a soft bounce", hard_bounce: "has a hard bounce", blocked: "is blocked",
};
const activityLabels: Record<string, string> = {
  pending: "In progress", running: "In progress", waiting: "Waiting", completed: "Finished", stopped: "Stopped", failed: "Error",
};
const DAY = 86400;

function waitParts(seconds: number): { amount: number; unit: number } {
  if (seconds % DAY === 0) return { amount: seconds / DAY, unit: DAY };
  if (seconds % 3600 === 0) return { amount: seconds / 3600, unit: 3600 };
  return { amount: Math.max(1, Math.round(seconds / 60)), unit: 60 };
}

/** Converts saved steps (including older formats) into the builder's format. */
function normalizeSteps(steps: Step[]): Step[] {
  return steps.map((step) => {
    if (step.step_type === "condition" && !step.config.check) {
      return { step_type: "condition", config: { check: step.config.condition === "not_clicked_since_trigger" ? "not_clicked" : "opened", otherwise: "stop" } };
    }
    return step;
  });
}

function newStep(type: StepType, templates: Template[], groups: Group[]): Step {
  switch (type) {
    case "send_email": return { step_type: type, config: { template_id: templates[0]?.id ?? "" } };
    case "wait": return { step_type: type, config: { delay_seconds: 2 * DAY } };
    case "condition": return { step_type: type, config: { check: "not_opened", otherwise: "stop" } };
    case "add_to_group":
    case "remove_from_group": return { step_type: type, config: { group_id: groups[0]?.id ?? "" } };
    case "add_tag": return { step_type: type, config: { tag: "" } };
    default: return { step_type: "stop", config: {} };
  }
}

function describeTrigger(workflow: Workflow, groups: Group[]): string {
  if (workflow.trigger_type === "group_joined") {
    const group = groups.find((item) => item.id === workflow.trigger_config.group_id);
    return `Starts when someone joins “${group?.name ?? "a deleted group"}”${workflow.trigger_config.include_existing ? " (including people already in it)" : ""}`;
  }
  if (workflow.trigger_type === "event") return `Starts when someone ${eventLabels[String(workflow.trigger_config.event_type)] ?? "triggers an event"}`;
  return `Trigger: ${workflow.trigger_type}`;
}

function describeStep(step: Step, templates: Template[], groups: Group[]): string {
  const config = step.config;
  switch (step.step_type) {
    case "send_email": return `Send “${templates.find((item) => item.id === config.template_id)?.name ?? "template"}”`;
    case "wait": return `Wait ${describeDelay(Number(config.delay_seconds) || 0)}`;
    case "condition": return `If they ${checkLabels[String(config.check)] ?? "match"} → continue, otherwise ${config.otherwise === "skip_to" ? `jump to step ${Number(config.skip_to) + 1}` : "end"}`;
    case "add_to_group": return `Add to “${groups.find((item) => item.id === config.group_id)?.name ?? "group"}”`;
    case "remove_from_group": return `Remove from “${groups.find((item) => item.id === config.group_id)?.name ?? "group"}”`;
    case "add_tag": return `Tag “${String(config.tag)}”`;
    default: return "End";
  }
}

export default function AutomationPage() {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [activityFor, setActivityFor] = useState<string | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [workflowResult, groupResult, templateResult] = await Promise.all([
        readJson(await fetch("/api/automations")),
        readJson(await fetch("/api/contact-groups")),
        readJson(await fetch("/api/data/templates?limit=100")),
      ]);
      setWorkflows(workflowResult.data);
      setGroups(groupResult.data);
      setTemplates((templateResult.data as Template[]).filter((item) => item.active));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load automations.");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  function startDraft(recipe: "blank" | "welcome" | "followup") {
    const first = templates[0]?.id ?? "";
    const second = templates[1]?.id ?? first;
    const third = templates[2]?.id ?? second;
    const trigger: Trigger = { trigger_type: "group_joined", trigger_config: { group_id: groups[0]?.id ?? "", include_existing: false } };
    const recipes: Record<typeof recipe, { name: string; steps: Step[] }> = {
      blank: { name: "", steps: [{ step_type: "send_email", config: { template_id: first } }] },
      welcome: {
        name: "Welcome series",
        steps: [
          { step_type: "send_email", config: { template_id: first } },
          { step_type: "wait", config: { delay_seconds: 2 * DAY } },
          { step_type: "send_email", config: { template_id: second } },
          { step_type: "wait", config: { delay_seconds: 3 * DAY } },
          { step_type: "send_email", config: { template_id: third } },
        ],
      },
      followup: {
        name: "Follow up if not opened",
        steps: [
          { step_type: "send_email", config: { template_id: first } },
          { step_type: "wait", config: { delay_seconds: 3 * DAY } },
          { step_type: "condition", config: { check: "not_opened", otherwise: "stop" } },
          { step_type: "send_email", config: { template_id: second } },
        ],
      },
    };
    setDraft({ id: null, name: recipes[recipe].name, trigger, steps: recipes[recipe].steps });
    setMessage("");
    setError("");
  }

  function editWorkflow(workflow: Workflow) {
    const trigger: Trigger = workflow.trigger_type === "event"
      ? { trigger_type: "event", trigger_config: { event_type: String(workflow.trigger_config.event_type || "opened") } }
      : {
        trigger_type: "group_joined",
        trigger_config: {
          group_id: String(workflow.trigger_config.group_id || groups[0]?.id || ""),
          include_existing: Boolean(workflow.trigger_config.include_existing),
        },
      };
    setDraft({ id: workflow.id, name: workflow.name, trigger, steps: normalizeSteps(workflow.steps) });
    setMessage("");
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function updateStep(index: number, config: Record<string, unknown>) {
    if (!draft) return;
    setDraft({ ...draft, steps: draft.steps.map((step, position) => position === index ? { ...step, config: { ...step.config, ...config } } : step) });
  }

  function moveStep(index: number, direction: -1 | 1) {
    if (!draft) return;
    const target = index + direction;
    if (target < 0 || target >= draft.steps.length) return;
    const steps = [...draft.steps];
    [steps[index], steps[target]] = [steps[target], steps[index]];
    setDraft({ ...draft, steps });
  }

  function removeStep(index: number) {
    if (!draft) return;
    setDraft({ ...draft, steps: draft.steps.filter((_step, position) => position !== index) });
  }

  async function save(status: "draft" | "active") {
    if (!draft) return;
    setBusy(true);
    setError("");
    setMessage("");
    const steps = draft.steps.map((step) => {
      if (step.step_type === "condition") {
        const config: Record<string, unknown> = { check: step.config.check, otherwise: step.config.otherwise };
        if (step.config.otherwise === "skip_to") config.skip_to = Number(step.config.skip_to);
        return { step_type: step.step_type, config };
      }
      if (step.step_type === "add_tag") return { step_type: step.step_type, config: { tag: String(step.config.tag || "").trim() } };
      return step;
    });
    try {
      await readJson(await fetch(draft.id ? `/api/automations/${draft.id}` : "/api/automations", {
        method: draft.id ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: draft.name.trim(), status, trigger: draft.trigger, steps }),
      }));
      setDraft(null);
      setMessage(status === "active" ? "Automation is ON. It will start for people as they qualify." : "Automation saved (off).");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save automation.");
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(workflow: Workflow, status: "active" | "paused") {
    try {
      await readJson(await fetch(`/api/automations/${workflow.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      }));
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not change status.");
    }
  }

  async function remove(workflow: Workflow) {
    if (!window.confirm(`Delete automation “${workflow.name}”? People inside it will not receive further emails.`)) return;
    try {
      await readJson(await fetch(`/api/automations/${workflow.id}`, { method: "DELETE" }));
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete automation.");
    }
  }

  async function showActivity(workflow: Workflow) {
    if (activityFor === workflow.id) {
      setActivityFor(null);
      return;
    }
    setActivityFor(workflow.id);
    setActivity([]);
    try {
      const result = await readJson(await fetch(`/api/automations/${workflow.id}`));
      setActivity(result.data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load activity.");
    }
  }

  const missingBasics = templates.length === 0 || groups.length === 0;

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Automations</h2>
          <p className="mt-1 text-sm text-slate-600">Send a series of emails automatically — for example a welcome series, or a follow-up to people who did not open. Prefer to just type what you want? Use the <Link href="/assistant" className="font-medium text-blue-700 underline">AI assistant</Link>.</p>
        </div>
        {!draft && (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => startDraft("welcome")} disabled={missingBasics} className={secondaryButton}>Welcome series</button>
            <button onClick={() => startDraft("followup")} disabled={missingBasics} className={secondaryButton}>Follow up if not opened</button>
            <button onClick={() => startDraft("blank")} disabled={missingBasics} className={primaryButton}>New automation</button>
          </div>
        )}
      </div>
      {message && <Notice kind="ok">{message}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {missingBasics && <Notice kind="info">First create at least one <Link href="/contact-groups" className="underline">group</Link> and one <Link href="/templates" className="underline">template</Link>.</Notice>}

      {draft && (
        <Card className="mb-6">
          <h3 className="text-lg font-semibold text-slate-900">{draft.id ? "Edit automation" : "New automation"}</h3>
          <label className="mt-4 block max-w-xl">
            <span className="mb-1.5 block text-sm font-medium text-slate-700">Name</span>
            <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} maxLength={160} placeholder="e.g. Welcome series for new customers" className={inputClass} />
          </label>

          <div className="mt-5 rounded-xl border border-blue-100 bg-blue-50/50 p-4">
            <div className="text-sm font-semibold text-slate-800">Start when</div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <select value={draft.trigger.trigger_type} onChange={(event) => setDraft({
                ...draft,
                trigger: event.target.value === "event"
                  ? { trigger_type: "event", trigger_config: { event_type: "opened" } }
                  : { trigger_type: "group_joined", trigger_config: { group_id: groups[0]?.id ?? "", include_existing: false } },
              })} className="rounded-lg border border-slate-300 px-2 py-1.5">
                <option value="group_joined">someone is added to group</option>
                <option value="event">someone does something with an email</option>
              </select>
              {draft.trigger.trigger_type === "group_joined" ? (
                <>
                  <select value={draft.trigger.trigger_config.group_id} onChange={(event) => setDraft({ ...draft, trigger: { trigger_type: "group_joined", trigger_config: { ...(draft.trigger.trigger_config as { group_id: string; include_existing: boolean }), group_id: event.target.value } } })} className="rounded-lg border border-slate-300 px-2 py-1.5">
                    {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
                  </select>
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" checked={draft.trigger.trigger_config.include_existing} onChange={(event) => setDraft({ ...draft, trigger: { trigger_type: "group_joined", trigger_config: { ...(draft.trigger.trigger_config as { group_id: string; include_existing: boolean }), include_existing: event.target.checked } } })} />
                    also start for people already in the group
                  </label>
                </>
              ) : (
                <select value={draft.trigger.trigger_config.event_type} onChange={(event) => setDraft({ ...draft, trigger: { trigger_type: "event", trigger_config: { event_type: event.target.value } } })} className="rounded-lg border border-slate-300 px-2 py-1.5">
                  {Object.entries(eventLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              )}
            </div>
            <p className="mt-2 text-xs text-slate-500">Each person goes through an automation only once. People who unsubscribe are taken out automatically.</p>
          </div>

          <div className="mt-5 space-y-3">
            {draft.steps.map((step, index) => {
              const wait = waitParts(Number(step.config.delay_seconds) || DAY);
              return (
                <div key={index} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 p-3 text-sm">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">{index + 1}</span>
                  <select value={step.step_type} onChange={(event) => setDraft({ ...draft, steps: draft.steps.map((item, position) => position === index ? newStep(event.target.value as StepType, templates, groups) : item) })} className="rounded-lg border border-slate-300 px-2 py-1.5 font-medium">
                    {Object.entries(stepLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>

                  {step.step_type === "send_email" && (
                    <select value={String(step.config.template_id)} onChange={(event) => updateStep(index, { template_id: event.target.value })} className="rounded-lg border border-slate-300 px-2 py-1.5">
                      {templates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
                    </select>
                  )}
                  {step.step_type === "wait" && (
                    <>
                      <input type="number" min={1} value={wait.amount} onChange={(event) => updateStep(index, { delay_seconds: Math.max(1, Number(event.target.value) || 1) * wait.unit })} className="w-20 rounded-lg border border-slate-300 px-2 py-1.5" />
                      <select value={wait.unit} onChange={(event) => updateStep(index, { delay_seconds: wait.amount * Number(event.target.value) })} className="rounded-lg border border-slate-300 px-2 py-1.5">
                        <option value={60}>minutes</option>
                        <option value={3600}>hours</option>
                        <option value={DAY}>days</option>
                      </select>
                    </>
                  )}
                  {step.step_type === "condition" && (
                    <>
                      <span>if they</span>
                      <select value={String(step.config.check)} onChange={(event) => updateStep(index, { check: event.target.value })} className="rounded-lg border border-slate-300 px-2 py-1.5">
                        {Object.entries(checkLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                      <span>→ continue, otherwise</span>
                      <select value={step.config.otherwise === "skip_to" ? String(step.config.skip_to) : "stop"} onChange={(event) => updateStep(index, event.target.value === "stop" ? { otherwise: "stop", skip_to: undefined } : { otherwise: "skip_to", skip_to: Number(event.target.value) })} className="rounded-lg border border-slate-300 px-2 py-1.5">
                        <option value="stop">end the automation</option>
                        {draft.steps.map((_item, target) => target > index + 1 ? <option key={target} value={target}>jump to step {target + 1}</option> : null)}
                      </select>
                    </>
                  )}
                  {(step.step_type === "add_to_group" || step.step_type === "remove_from_group") && (
                    <select value={String(step.config.group_id)} onChange={(event) => updateStep(index, { group_id: event.target.value })} className="rounded-lg border border-slate-300 px-2 py-1.5">
                      {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
                    </select>
                  )}
                  {step.step_type === "add_tag" && (
                    <input value={String(step.config.tag ?? "")} onChange={(event) => updateStep(index, { tag: event.target.value })} maxLength={60} placeholder="tag name" className="rounded-lg border border-slate-300 px-2 py-1.5" />
                  )}

                  <div className="ml-auto flex gap-1 text-xs">
                    <button type="button" onClick={() => moveStep(index, -1)} disabled={index === 0} className="rounded border border-slate-200 px-2 py-1 disabled:opacity-30">↑</button>
                    <button type="button" onClick={() => moveStep(index, 1)} disabled={index === draft.steps.length - 1} className="rounded border border-slate-200 px-2 py-1 disabled:opacity-30">↓</button>
                    <button type="button" onClick={() => removeStep(index)} disabled={draft.steps.length === 1} className="rounded border border-red-200 px-2 py-1 text-red-700 disabled:opacity-30">✕</button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            <span className="py-1.5 text-slate-500">Add step:</span>
            {(Object.keys(stepLabels) as StepType[]).map((type) => (
              <button key={type} type="button" onClick={() => setDraft({ ...draft, steps: [...draft.steps, newStep(type, templates, groups)] })} disabled={draft.steps.length >= 50} className="rounded-lg border border-slate-200 px-2.5 py-1.5 hover:bg-slate-50">+ {stepLabels[type]}</button>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">Tip: put a Wait (for example 2 days) before a Check, so people have time to open the email. Open and click tracking comes from Brevo webhooks.</p>

          <div className="mt-6 flex flex-wrap gap-2">
            <button onClick={() => save("active")} disabled={busy || !draft.name.trim()} className={primaryButton}>{busy ? "Saving…" : "Save and turn ON"}</button>
            <button onClick={() => save("draft")} disabled={busy || !draft.name.trim()} className={secondaryButton}>Save (keep off)</button>
            <button onClick={() => setDraft(null)} disabled={busy} className="px-4 py-2.5 text-sm text-slate-600">Cancel</button>
          </div>
        </Card>
      )}

      <div className="space-y-4">
        {workflows.map((workflow) => (
          <Card key={workflow.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-semibold text-slate-900">{workflow.name}</h3>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${workflow.status === "active" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{workflow.status === "active" ? "ON" : "OFF"}</span>
                </div>
                <p className="mt-1 text-sm text-slate-600">{describeTrigger(workflow, groups)}</p>
              </div>
              <div className="flex flex-wrap gap-2 text-sm">
                {workflow.status === "active"
                  ? <button onClick={() => setStatus(workflow, "paused")} className={secondaryButton}>Turn off</button>
                  : <button onClick={() => setStatus(workflow, "active")} disabled={workflow.steps.length === 0} className={primaryButton}>Turn on</button>}
                <button onClick={() => editWorkflow(workflow)} className={secondaryButton}>Edit</button>
                <button onClick={() => showActivity(workflow)} className={secondaryButton}>{activityFor === workflow.id ? "Hide people" : "People"}</button>
                <button onClick={() => remove(workflow)} className="rounded-xl border border-red-200 px-4 py-2.5 font-medium text-red-700 hover:bg-red-50">Delete</button>
              </div>
            </div>
            <ol className="mt-4 flex flex-wrap items-center gap-2 text-xs">
              {normalizeSteps(workflow.steps).map((step, index) => (
                <li key={index} className="flex items-center gap-2">
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-slate-700"><b>{index + 1}.</b> {describeStep(step, templates, groups)}</span>
                  {index < workflow.steps.length - 1 && <span className="text-slate-400">→</span>}
                </li>
              ))}
            </ol>
            <div className="mt-4 flex flex-wrap gap-4 text-sm">
              <span><b className="text-blue-700">{workflow.stats.active}</b> in progress</span>
              <span><b className="text-emerald-700">{workflow.stats.completed}</b> finished</span>
              <span><b className="text-slate-600">{workflow.stats.stopped}</b> stopped</span>
              {workflow.stats.failed > 0 && <span><b className="text-red-700">{workflow.stats.failed}</b> errors</span>}
            </div>
            {activityFor === workflow.id && (
              <div className="mt-4 max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
                {activity.map((item) => (
                  <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span className="font-medium text-slate-800">{item.contacts?.email ?? "deleted contact"}</span>
                    <span className="text-xs text-slate-500">
                      {activityLabels[item.status] ?? item.status}
                      {["pending", "waiting", "running"].includes(item.status) && ` · step ${item.current_step + 1}`}
                      {item.status === "waiting" && ` · next ${new Date(item.available_at).toLocaleString()}`}
                      {item.last_error && ` · ${item.last_error}`}
                    </span>
                  </div>
                ))}
                {activity.length === 0 && <p className="p-4 text-center text-sm text-slate-500">Nobody has started this automation yet.</p>}
              </div>
            )}
          </Card>
        ))}
        {workflows.length === 0 && !draft && <Card><p className="py-8 text-center text-slate-500">No automations yet. Start with “Welcome series”.</p></Card>}
      </div>
    </div>
  );
}
