"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { MetricCard } from "@/components/metric-card";

type Summary = { campaigns: number; attempted: number; accepted: number; delivered: number; failed: number; pending: number; opened: number | null };
type Campaign = { id: string; name: string; status: string; recipient_count: number; sent_count: number; failed_count: number; scheduled_at: string | null };

export default function DashboardPage() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [workspaceName, setWorkspaceName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([fetch("/api/analytics"), fetch("/api/campaigns"), fetch("/api/workspaces")])
      .then(async (responses) => {
        const results = await Promise.all(responses.map((response) => response.json()));
        const failed = responses.findIndex((response) => !response.ok);
        if (failed >= 0) throw new Error(results[failed].error || "Could not load dashboard data.");
        setSummary(results[0].data);
        setCampaigns(results[1].data.slice(0, 5));
        const active = results[2].data.find((item: { workspace_id: string }) => item.workspace_id === results[2].activeId);
        setWorkspaceName(active?.workspaces?.name || "Workspace");
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load dashboard data."))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <PageHeader title="Dashboard" description={`Live delivery and campaign data for ${workspaceName || "your workspace"}.`} />
      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="mb-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {[
          { href: "/contact-groups", step: "1", title: "Make a group", text: "Paste the emails of the people you want to email." },
          { href: "/templates", step: "2", title: "Save a template", text: "Name, subject and message — write it once." },
          { href: "/send", step: "3", title: "Send to the group", text: "Pick the group and template, press Send." },
          { href: "/automation", step: "★", title: "Automate", text: "Welcome series and follow-ups that run by themselves." },
        ].map((item) => (
          <Link key={item.href} href={item.href} className="group rounded-2xl border border-blue-100 bg-white p-5 shadow-sm transition hover:border-blue-300 hover:shadow">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-700 text-sm font-bold text-white">{item.step}</div>
            <div className="mt-3 font-semibold text-slate-900 group-hover:text-blue-700">{item.title}</div>
            <div className="mt-1 text-sm text-slate-600">{item.text}</div>
          </Link>
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Campaigns" value={loading ? "—" : String(summary?.campaigns ?? 0)} hint="Saved campaigns in this workspace" />
        <MetricCard label="SMTP accepted" value={loading ? "—" : String(summary?.accepted ?? 0)} hint="Provider acceptance, not delivery" />
        <MetricCard label="Delivered" value={loading ? "—" : String(summary?.delivered ?? 0)} hint="Confirmed by provider events" />
        <MetricCard label="Pending queue" value={loading ? "—" : String(summary?.pending ?? 0)} hint="Persistent jobs waiting for processing" />
      </div>
      <div className="mt-8 grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between"><h3 className="text-lg font-semibold">Recent campaigns</h3><Link href="/campaigns" className="text-sm font-semibold text-blue-700">View all</Link></div>
          <div className="mt-5 space-y-3">
            {campaigns.map((campaign) => <div key={campaign.id} className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between gap-3"><div className="font-semibold">{campaign.name}</div><span className="rounded-full bg-blue-50 px-2 py-1 text-xs capitalize text-blue-700">{campaign.status}</span></div>
              <div className="mt-3 grid grid-cols-3 gap-3 text-sm text-slate-600"><div><span className="block text-slate-400">Recipients</span>{campaign.recipient_count}</div><div><span className="block text-slate-400">Accepted</span>{campaign.sent_count}</div><div><span className="block text-slate-400">Failed</span>{campaign.failed_count}</div></div>
              {campaign.scheduled_at && <div className="mt-2 text-xs text-slate-500">Scheduled {new Date(campaign.scheduled_at).toLocaleString()}</div>}
            </div>)}
            {!loading && campaigns.length === 0 && <p className="py-6 text-center text-sm text-slate-500">No campaigns yet. <Link href="/campaigns" className="text-blue-700">Create your first campaign.</Link></p>}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold">Delivery snapshot</h3>
          <div className="mt-4 space-y-3 text-sm">
            <Snapshot label="Attempted" value={summary?.attempted} />
            <Snapshot label="Failed" value={summary?.failed} />
            <Snapshot label="Opened" value={summary?.opened} />
          </div>
          <p className="mt-4 text-xs text-slate-500">Metrics reflect stored provider events. Unavailable tracking is not treated as zero.</p>
        </div>
      </div>
    </div>
  );
}

function Snapshot({ label, value }: { label: string; value: number | null | undefined }) {
  return <div className="flex items-center justify-between rounded-xl border border-slate-200 p-3"><span className="text-slate-600">{label}</span><span className="font-semibold">{value === null || value === undefined ? "—" : value}</span></div>;
}
