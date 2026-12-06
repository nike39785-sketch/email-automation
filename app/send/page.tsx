"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { renderTemplate } from "@/lib/email";
import { zonedDateTimeToUtc } from "@/lib/date-time";
import { Card, Notice, inputClass, primaryButton, readJson, secondaryButton } from "@/components/ui";

type Group = { id: string; name: string; member_count: number };
type Template = { id: string; name: string; category: string; subject: string; html_body: string };
type Summary = { total: number; ready: number; no_permission: number; unsubscribed: number; suppressed: number; archived: number };
type Limits = { daily_limit: number; max_recipients_per_campaign: number; limits_enabled: boolean } | null;
type Counts = { waiting: number; sent: number; delivered: number; opened: number; clicked: number; failed: number; skipped: number };
type Send = { id: string; name: string; status: string; recipient_count: number; scheduled_at: string | null; created_at: string; counts?: Counts };

const sample = { first_name: "Ali", last_name: "Khan", email: "ali@example.com", company: "Example Co" };
const statusLabels: Record<string, string> = {
  scheduled: "Scheduled", queued: "Waiting to send", sending: "Sending", paused: "Paused", sent: "Sent", completed: "Sent",
  partially_sent: "Sent (some failed)", partially_completed: "Sent (some failed)", failed: "Failed", cancelled: "Cancelled", all_suppressed: "Nobody eligible",
};
const runningStatuses = ["scheduled", "queued", "sending", "paused"];

export default function SendToGroupPage() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [groupId, setGroupId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [limits, setLimits] = useState<Limits>(null);
  const [audience, setAudience] = useState<"all" | "first">("all");
  const [firstCount, setFirstCount] = useState(100);
  const [when, setWhen] = useState<"now" | "later">("now");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("09:00");
  const [sends, setSends] = useState<Send[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const timezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);

  const template = templates.find((item) => item.id === templateId);
  const ready = summary?.ready ?? 0;
  const recipients = audience === "all" ? ready : Math.min(firstCount, ready);

  const loadSends = useCallback(async () => {
    try {
      const result = await readJson(await fetch("/api/send-to-group"));
      const list: Send[] = result.data;
      const withCounts = await Promise.all(list.slice(0, 10).map(async (send) => {
        const detail = await fetch(`/api/send-to-group?campaign_id=${send.id}`).then((response) => response.ok ? response.json() : null);
        return detail?.data ? { ...send, ...detail.data } : send;
      }));
      setSends(withCounts);
    } catch {
      // Recent sends are optional; the page still works without them.
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    void (async () => {
      try {
        const [groupResult, templateResult] = await Promise.all([
          readJson(await fetch("/api/contact-groups")),
          readJson(await fetch("/api/data/templates?limit=100")),
        ]);
        setGroups(groupResult.data);
        const usable = (templateResult.data as Array<Template & { active: boolean }>).filter((item) => item.active);
        setTemplates(usable);
        setGroupId(params.get("group") || groupResult.data[0]?.id || "");
        setTemplateId(params.get("template") || usable[0]?.id || "");
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Could not load groups and templates.");
      }
    })();
    void loadSends();
  }, [loadSends]);

  // Refresh progress while anything is still going out.
  useEffect(() => {
    if (!sends.some((send) => runningStatuses.includes(send.status))) return;
    const timer = window.setInterval(() => { void loadSends(); }, 5000);
    return () => window.clearInterval(timer);
  }, [sends, loadSends]);

  useEffect(() => {
    setSummary(null);
    if (!groupId) return;
    let active = true;
    fetch(`/api/send-to-group?group_id=${groupId}`).then(readJson).then((result) => {
      if (!active) return;
      setSummary(result.data);
      setLimits(result.limits ?? null);
    }).catch((reason) => active && setError(reason instanceof Error ? reason.message : "Could not count group."));
    return () => { active = false; };
  }, [groupId]);

  async function send() {
    if (!groupId || !template || recipients < 1) return;
    let scheduledAt: string | null = null;
    if (when === "later") {
      try {
        scheduledAt = zonedDateTimeToUtc(date, time, timezone).toISOString();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Choose a valid date and time.");
        return;
      }
    }
    const groupName = groups.find((group) => group.id === groupId)?.name;
    const prompt = `${when === "now" ? "Send" : "Schedule"} "${template.name}" to ${recipients} people in "${groupName}"?`;
    if (!window.confirm(prompt)) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await readJson(await fetch("/api/send-to-group", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          group_id: groupId,
          template_id: template.id,
          max_recipients: audience === "first" ? firstCount : null,
          scheduled_at: scheduledAt,
          timezone,
        }),
      }));
      setMessage(when === "now"
        ? `Started! ${recipients} emails are going out. Progress is shown below.`
        : `Scheduled for ${date} ${time}.`);
      await loadSends();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not send.");
    } finally {
      setBusy(false);
    }
  }

  async function changeState(send: Send, action: "pause" | "resume" | "cancel") {
    if (action === "cancel" && !window.confirm("Cancel the emails that have not gone out yet?")) return;
    try {
      await readJson(await fetch(`/api/campaigns/${send.id}/state`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      }));
      await loadSends();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not change this send.");
    }
  }

  const overDailyLimit = limits?.limits_enabled && recipients > limits.daily_limit;
  const overMaxRecipients = limits?.limits_enabled && recipients > limits.max_recipients_per_campaign;

  return (
    <div>
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-slate-900">Send to group</h2>
        <p className="mt-1 text-sm text-slate-600">Step 3 — Pick a group, pick a template, press Send.</p>
      </div>
      {message && <Notice kind="ok">{message}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-800">1. Group</span>
            <select value={groupId} onChange={(event) => setGroupId(event.target.value)} className={inputClass}>
              {groups.length === 0 && <option value="">No groups yet</option>}
              {groups.map((group) => <option key={group.id} value={group.id}>{group.name} ({group.member_count})</option>)}
            </select>
          </label>
          {groups.length === 0 && <p className="mt-2 text-sm"><Link href="/contact-groups" className="text-blue-700 underline">Create a group first</Link></p>}
          {summary && (
            <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
              <span className="font-semibold text-emerald-700">{summary.ready} will receive it</span> out of {summary.total}.
              {summary.total - summary.ready > 0 && (
                <span className="text-slate-500"> Skipped: {[
                  summary.unsubscribed && `${summary.unsubscribed} unsubscribed`,
                  summary.suppressed && `${summary.suppressed} blocked`,
                  summary.no_permission && `${summary.no_permission} no permission`,
                  summary.archived && `${summary.archived} archived`,
                ].filter(Boolean).join(", ")}.</span>
              )}
            </div>
          )}

          <label className="mt-5 block">
            <span className="mb-1.5 block text-sm font-semibold text-slate-800">2. Template</span>
            <select value={templateId} onChange={(event) => setTemplateId(event.target.value)} className={inputClass}>
              {templates.length === 0 && <option value="">No templates yet</option>}
              {templates.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          {templates.length === 0 && <p className="mt-2 text-sm"><Link href="/templates" className="text-blue-700 underline">Create a template first</Link></p>}

          <div className="mt-5">
            <span className="mb-1.5 block text-sm font-semibold text-slate-800">3. How many people</span>
            <label className="flex items-center gap-2 text-sm"><input type="radio" checked={audience === "all"} onChange={() => setAudience("all")} /> Everyone who can receive it ({ready})</label>
            <label className="mt-2 flex items-center gap-2 text-sm">
              <input type="radio" checked={audience === "first"} onChange={() => setAudience("first")} /> Only the first
              <input type="number" min={1} value={firstCount} onChange={(event) => { setFirstCount(Math.max(1, Number(event.target.value) || 1)); setAudience("first"); }} className="w-24 rounded-lg border border-slate-300 px-2 py-1" />
              people
            </label>
          </div>

          <div className="mt-5">
            <span className="mb-1.5 block text-sm font-semibold text-slate-800">4. When</span>
            <label className="flex items-center gap-2 text-sm"><input type="radio" checked={when === "now"} onChange={() => setWhen("now")} /> Now</label>
            <label className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <input type="radio" checked={when === "later"} onChange={() => setWhen("later")} /> Later:
              <input type="date" value={date} onChange={(event) => { setDate(event.target.value); setWhen("later"); }} className="rounded-lg border border-slate-300 px-2 py-1" />
              <input type="time" value={time} onChange={(event) => { setTime(event.target.value); setWhen("later"); }} className="rounded-lg border border-slate-300 px-2 py-1" />
              <span className="text-xs text-slate-500">{timezone}</span>
            </label>
          </div>

          {overDailyLimit && <p className="mt-4 rounded-xl bg-amber-50 p-3 text-xs text-amber-800">Your daily sending limit is {limits?.daily_limit}. When it is reached, this send pauses — press Resume the next day, or raise the limit in <Link href="/settings" className="underline">Settings</Link>.</p>}
          {overMaxRecipients && <p className="mt-4 rounded-xl bg-red-50 p-3 text-xs text-red-800">One send can have at most {limits?.max_recipients_per_campaign} people. Choose a smaller number or raise it in <Link href="/settings" className="underline">Settings</Link>.</p>}

          <button onClick={send} disabled={busy || !groupId || !template || recipients < 1 || (when === "later" && !date)} className={`${primaryButton} mt-6 w-full py-3 text-base`}>
            {busy ? "Starting…" : when === "now" ? `Send to ${recipients} people` : `Schedule for ${recipients} people`}
          </button>
        </Card>

        <Card>
          <h3 className="font-semibold text-slate-900">Preview</h3>
          {template ? (
            <div className="mt-3 rounded-xl border border-slate-200">
              <div className="border-b border-slate-200 px-4 py-3 font-semibold text-slate-900">{renderTemplate(template.subject, sample)}</div>
              <iframe title="Email preview" sandbox="" srcDoc={`<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1e293b">${renderTemplate(template.html_body, sample)}</div>`} className="h-[28rem] w-full rounded-b-xl bg-white" />
            </div>
          ) : <p className="mt-3 text-sm text-slate-500">Choose a template to see it here.</p>}
          <p className="mt-2 text-xs text-slate-500">An unsubscribe link is added at the bottom of every email automatically.</p>
        </Card>
      </div>

      <Card className="mt-6">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-slate-900">Recent sends</h3>
          <button onClick={() => void loadSends()} className={secondaryButton}>Refresh</button>
        </div>
        <div className="mt-3 divide-y divide-slate-100">
          {sends.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="font-medium text-slate-900">{item.name}</div>
                <div className="text-xs text-slate-500">
                  {new Date(item.scheduled_at || item.created_at).toLocaleString()} · {statusLabels[item.status] || item.status}
                </div>
              </div>
              {item.counts && (
                <div className="flex flex-wrap gap-3 text-xs">
                  <span>{item.recipient_count} total</span>
                  {item.counts.waiting > 0 && <span className="text-slate-600">{item.counts.waiting} waiting</span>}
                  <span className="text-blue-700">{item.counts.sent + item.counts.delivered + item.counts.opened + item.counts.clicked} sent</span>
                  <span className="text-emerald-700">{item.counts.opened + item.counts.clicked} opened</span>
                  <span className="text-violet-700">{item.counts.clicked} clicked</span>
                  {item.counts.failed > 0 && <span className="text-red-700">{item.counts.failed} failed</span>}
                  {item.counts.skipped > 0 && <span className="text-slate-500">{item.counts.skipped} skipped</span>}
                </div>
              )}
              <div className="flex gap-2 text-xs">
                {["queued", "sending"].includes(item.status) && <button onClick={() => changeState(item, "pause")} className="rounded-lg border border-slate-200 px-2.5 py-1">Pause</button>}
                {item.status === "paused" && <button onClick={() => changeState(item, "resume")} className="rounded-lg border border-slate-200 px-2.5 py-1">Resume</button>}
                {runningStatuses.includes(item.status) && <button onClick={() => changeState(item, "cancel")} className="rounded-lg border border-red-200 px-2.5 py-1 text-red-700">Cancel</button>}
              </div>
            </div>
          ))}
          {sends.length === 0 && <p className="py-6 text-center text-sm text-slate-500">Nothing sent yet.</p>}
        </div>
      </Card>
    </div>
  );
}
