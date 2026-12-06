"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { zonedDateTimeToUtc } from "@/lib/date-time";

type Task = { id: string; campaign_id: string | null; status: string; run_at: string; timezone: string; campaigns: { name: string; status: string } | null };
type Campaign = { id: string; name: string; status: string };

export default function ScheduledPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [campaignId, setCampaignId] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const responses = await Promise.all([fetch("/api/scheduled"), fetch("/api/campaigns")]);
      const results = await Promise.all(responses.map((response) => response.json()));
      if (responses.some((response) => !response.ok)) throw new Error(results.find((result) => result.error)?.error || "Could not load schedules.");
      setTasks(results[0].data.filter((task: Task) => ["scheduled", "processing"].includes(task.status)));
      setCampaigns(results[1].data.filter((campaign: Campaign) => ["draft", "scheduled"].includes(campaign.status)));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load schedules.");
    }
  }

  useEffect(() => { void load(); }, []);

  async function schedule() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const runAt = zonedDateTimeToUtc(date, time, timezone).toISOString();
      const response = await fetch("/api/scheduled", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ campaign_id: campaignId, run_at: runAt, timezone }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not schedule campaign.");
      setMessage("Campaign scheduled. The persistent worker will enqueue it when due.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not schedule campaign.");
    } finally {
      setBusy(false);
    }
  }

  async function cancel(campaignIdValue: string) {
    if (!window.confirm("Cancel this scheduled campaign?")) return;
    const response = await fetch(`/api/campaigns/${campaignIdValue}/state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "cancel" }),
    });
    const result = await response.json();
    if (!response.ok) setError(result.error || "Could not cancel scheduled campaign.");
    else {
      setMessage("Scheduled campaign cancelled.");
      await load();
    }
  }

  return (
    <div>
      <div className="mb-6 flex items-end justify-between gap-3">
        <div><h2 className="text-2xl font-bold text-slate-900">Scheduled emails</h2><p className="text-sm text-slate-600">Schedule and reschedule campaigns; execution times are stored in UTC with the selected timezone retained.</p></div>
        <Link href="/campaigns" className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700">Create campaign</Link>
      </div>
      {message && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="grid gap-6 lg:grid-cols-[1fr_0.8fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold">Upcoming campaigns</h3>
          <div className="mt-4 space-y-3">
            {tasks.map((task) => <div key={task.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4">
              <div><div className="font-medium">{task.campaigns?.name || "Scheduled campaign"}</div><div className="text-sm text-slate-500">{new Date(task.run_at).toLocaleString()} · {task.timezone}</div><div className="text-xs capitalize text-slate-500">{task.status} · {task.campaigns?.status}</div></div>
              {task.campaign_id && <button onClick={() => cancel(task.campaign_id!)} className="rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-700">Cancel</button>}
            </div>)}
            {tasks.length === 0 && <p className="py-8 text-center text-sm text-slate-500">No upcoming scheduled emails.</p>}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold">Schedule or reschedule a campaign</h3>
          <div className="mt-4 space-y-4">
            <label className="block"><span className="mb-2 block text-sm font-medium">Campaign</span><select value={campaignId} onChange={(event) => setCampaignId(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5"><option value="">Select draft/scheduled campaign</option>{campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name} · {campaign.status}</option>)}</select></label>
            <label className="block"><span className="mb-2 block text-sm font-medium">Date</span><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
            <label className="block"><span className="mb-2 block text-sm font-medium">Time</span><input type="time" value={time} onChange={(event) => setTime(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
            <label className="block"><span className="mb-2 block text-sm font-medium">Timezone</span><select value={timezone} onChange={(event) => setTimezone(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5"><option>UTC</option><option>America/New_York</option><option>America/Los_Angeles</option><option>Europe/London</option><option>Asia/Kolkata</option></select></label>
            <button disabled={busy || !campaignId || !date || !time} onClick={schedule} className="w-full rounded-xl bg-blue-700 px-4 py-2.5 font-semibold text-white disabled:opacity-50">{busy ? "Scheduling..." : "Schedule campaign"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
