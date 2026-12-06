"use client";

import { useEffect, useState } from "react";

type Limits = {
  daily_limit: number;
  hourly_limit: number;
  per_minute_limit: number;
  max_recipients_per_campaign: number;
  per_recipient_daily_limit: number;
  limits_enabled: boolean;
  pause_when_reached: boolean;
  timezone: string;
};

const initial: Limits = {
  daily_limit: 10,
  hourly_limit: 200,
  per_minute_limit: 20,
  max_recipients_per_campaign: 1000,
  per_recipient_daily_limit: 1,
  limits_enabled: true,
  pause_when_reached: true,
  timezone: "UTC",
};

export default function SettingsPage() {
  const [settings, setSettings] = useState(initial);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/settings/limits").then(async (response) => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load limits.");
      if (result.data) setSettings(result.data);
    }).catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load limits."));
  }, []);

  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/settings/limits", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(settings),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save limits.");
      setSettings(result.data);
      setMessage("Workspace sending limits updated.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save limits.");
    } finally {
      setBusy(false);
    }
  }

  const numericFields: Array<[keyof Limits, string]> = [
    ["daily_limit", "Daily maximum"],
    ["hourly_limit", "Hourly maximum"],
    ["per_minute_limit", "Per-minute maximum"],
    ["max_recipients_per_campaign", "Maximum recipients per campaign"],
    ["per_recipient_daily_limit", "Maximum per recipient per day"],
  ];

  return (
    <div>
      <div className="mb-6"><h2 className="text-2xl font-bold text-slate-900">Settings</h2><p className="text-sm text-slate-600">Workspace limits are reserved atomically by the queue worker and never override Brevo quotas.</p></div>
      {message && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="grid gap-5 md:grid-cols-2">
          {numericFields.map(([key, label]) => <label key={key} className="block"><span className="mb-2 block text-sm font-medium text-slate-700">{label}</span><input type="number" min={0} value={settings[key] as number} onChange={(event) => setSettings({ ...settings, [key]: Number(event.target.value) })} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>)}
          <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Workspace timezone</span><select value={settings.timezone} onChange={(event) => setSettings({ ...settings, timezone: event.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2.5"><option value="UTC">UTC</option><option value="America/New_York">America/New_York</option><option value="America/Los_Angeles">America/Los_Angeles</option><option value="Europe/London">Europe/London</option><option value="Asia/Kolkata">Asia/Kolkata</option></select></label>
        </div>
        <div className="mt-5 space-y-3">
          <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={settings.limits_enabled} onChange={(event) => setSettings({ ...settings, limits_enabled: event.target.checked })} />Enforce application sending limits</label>
          <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={settings.pause_when_reached} onChange={(event) => setSettings({ ...settings, pause_when_reached: event.target.checked })} />Pause campaigns when a limit is reached</label>
        </div>
        <button disabled={busy} onClick={save} className="mt-6 rounded-xl bg-blue-700 px-4 py-2.5 font-semibold text-white disabled:opacity-50">{busy ? "Saving..." : "Save settings"}</button>
      </div>
    </div>
  );
}
