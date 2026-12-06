"use client";

import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type Analytics = {
  campaigns: number;
  attempted: number;
  accepted: number;
  delivered: number;
  failed: number;
  bounced: number;
  opened: number;
  clicked: number;
  complaints: number;
  unsubscribed: number;
  pending: number;
  deliveryRate: number | null;
  openRate: number | null;
  clickRate: number | null;
  openTrackingEnabled: boolean;
  clickTrackingEnabled: boolean;
  daily: Array<{ date: string; delivered: number }>;
};

function percentage(value: number | null) {
  return value === null ? "Unavailable" : `${(value * 100).toFixed(1)}%`;
}

export default function AnalyticsPage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch(`/api/analytics?days=${days}`)
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load analytics.");
        if (active) setData(result.data);
      })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "Could not load analytics."); });
    return () => { active = false; };
  }, [days]);

  const cards: Array<[string, number | string]> = data ? [
    ["Campaigns", data.campaigns],
    ["Attempted", data.attempted],
    ["SMTP accepted", data.accepted],
    ["Delivered", data.delivered],
    ["Failed", data.failed],
    ["Bounced", data.bounced],
    ["Opened", data.openTrackingEnabled ? data.opened : "Unavailable"],
    ["Clicked", data.clickTrackingEnabled ? data.clicked : "Unavailable"],
    ["Complaints", data.complaints],
    ["Unsubscribed", data.unsubscribed],
    ["Pending", data.pending],
  ] : [];

  return (
    <div>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div><h2 className="text-2xl font-bold text-slate-900">Analytics</h2><p className="text-sm text-slate-600">Provider event counts for the selected period; SMTP acceptance is not delivery.</p></div>
        <select value={days} onChange={(event) => setDays(Number(event.target.value))} aria-label="Analytics date range" className="rounded-xl border border-slate-300 px-3 py-2"><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last year</option></select>
      </div>
      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, value]) => <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="text-sm text-slate-500">{label}</div><div className="mt-3 text-2xl font-bold">{value}</div></div>)}
      </div>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        <RateCard label="Delivery rate" value={percentage(data?.deliveryRate ?? null)} />
        <RateCard label="Open rate" value={percentage(data?.openRate ?? null)} />
        <RateCard label="Click rate" value={percentage(data?.clickRate ?? null)} />
      </div>
      <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-lg font-semibold">Delivered per day</h3>
        {data?.daily.length ? <div className="mt-5 h-72"><ResponsiveContainer width="100%" height="100%"><BarChart data={data.daily}><defs><linearGradient id="barGlow" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#22d3ee" /><stop offset="100%" stopColor="#6c5cff" /></linearGradient></defs><CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,255,0.12)" vertical={false} /><XAxis dataKey="date" tick={{ fill: "#8a94b8", fontSize: 12 }} axisLine={false} tickLine={false} tickFormatter={(value: string) => value.slice(5)} /><YAxis allowDecimals={false} tick={{ fill: "#8a94b8", fontSize: 12 }} axisLine={false} tickLine={false} /><Tooltip cursor={{ fill: "rgba(124,140,255,0.08)" }} contentStyle={{ background: "rgba(15,20,48,0.95)", border: "1px solid rgba(124,140,255,0.3)", borderRadius: 12, color: "#eef1fb" }} labelStyle={{ color: "#a4aed0" }} /><Bar dataKey="delivered" fill="url(#barGlow)" radius={[8, 8, 0, 0]} animationDuration={1200} /></BarChart></ResponsiveContainer></div> : <p className="py-12 text-center text-sm text-slate-500">{error ? "Analytics are unavailable." : "No provider delivery events in this period."}</p>}
        <p className="mt-2 text-xs text-slate-500">Open and click values are unavailable when their tracking options were not enabled.</p>
      </div>
    </div>
  );
}

function RateCard({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="text-sm text-slate-500">{label}</div><div className="mt-3 text-2xl font-bold">{value}</div></div>;
}
