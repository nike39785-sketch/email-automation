"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Bot, CheckCircle2, Clock3, Inbox, MailCheck, Rocket, Send, Sparkles, Users, Zap } from "lucide-react";
import { MetricCard } from "@/components/metric-card";
import { CountUp, OrbitScene, Tilt } from "@/components/fx";

type Summary = { campaigns: number; attempted: number; accepted: number; delivered: number; failed: number; pending: number; opened: number | null };
type Campaign = { id: string; name: string; status: string; recipient_count: number; sent_count: number; failed_count: number; scheduled_at: string | null };

const steps = [
  { href: "/contact-groups", step: "01", title: "Make a group", text: "Paste the emails of the people you want to reach.", icon: Users, accent: "from-sky-500 to-cyan-400" },
  { href: "/templates", step: "02", title: "Save a template", text: "Name, subject and message — write it once.", icon: Sparkles, accent: "from-fuchsia-500 to-pink-400" },
  { href: "/send", step: "03", title: "Send to the group", text: "Pick the group and template, press Send.", icon: Send, accent: "from-violet-500 to-indigo-400" },
  { href: "/automation", step: "∞", title: "Automate", text: "Welcome series and follow-ups that run by themselves.", icon: Zap, accent: "from-amber-400 to-orange-500" },
];

const statusStyles: Record<string, string> = {
  completed: "bg-emerald-50 text-emerald-700",
  sending: "bg-blue-50 text-blue-700",
  scheduled: "bg-amber-50 text-amber-800",
  failed: "bg-red-50 text-red-700",
  cancelled: "bg-slate-100 text-slate-600",
  paused: "bg-slate-100 text-slate-600",
};

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export default function DashboardPage() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [workspaceName, setWorkspaceName] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [hello, setHello] = useState("Welcome");

  useEffect(() => {
    setHello(greeting());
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

  const attempted = summary?.attempted ?? 0;
  const value = (key: keyof Summary) => (loading ? null : (summary?.[key] as number | null | undefined) ?? 0);

  return (
    <div>
      {/* Hero */}
      <section className="fx-card relative mb-8 overflow-hidden rounded-3xl border border-slate-200 bg-white px-6 py-8 md:px-10 md:py-10">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-indigo-500/30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/3 h-60 w-60 rounded-full bg-cyan-400/20 blur-3xl" />
        <div className="relative grid items-center gap-8 lg:grid-cols-[1.3fr_1fr]">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
              <Rocket size={13} /> {workspaceName || "Your workspace"}
            </div>
            <h1 className="mt-4 font-display text-4xl font-bold leading-tight tracking-tight md:text-5xl">
              <span className="text-slate-950">{hello},</span>
              <br />
              <span className="text-gradient">let&apos;s send something great.</span>
            </h1>
            <p className="mt-4 max-w-xl text-base leading-7 text-slate-600">
              Build a group, save a template and reach everyone in one click — or let automations and the AI assistant do it for you.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/send" className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-5 py-3 font-semibold text-white">
                <Send size={17} /> Send to a group
              </Link>
              <Link href="/assistant" className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-5 py-3 font-semibold text-slate-800">
                <Bot size={17} /> Ask the AI assistant <ArrowRight size={15} />
              </Link>
            </div>
          </div>
          <div className="hidden justify-center lg:flex">
            <div className="animate-float-y">
              <OrbitScene size={330} />
            </div>
          </div>
        </div>
      </section>

      {error && <p role="alert" className="mb-6 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      {/* Steps */}
      <section className="relative mb-10">
        <div className="pointer-events-none absolute left-[12%] right-[12%] top-[52px] hidden h-px xl:block">
          <div className="h-full w-full bg-gradient-to-r from-cyan-400/0 via-indigo-400/70 to-pink-400/0 bg-[length:200%_100%] animate-shimmer" />
        </div>
        <div className="stagger grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          {steps.map((item) => (
            <Link key={item.href} href={item.href} className="group block">
              <Tilt className="fx-card h-full rounded-2xl border border-slate-200 bg-white p-6" max={14}>
                <div className="pop flex items-center justify-between">
                  <span className={`grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br ${item.accent} text-white shadow-glow transition-transform duration-500 group-hover:rotate-[-8deg] group-hover:scale-110`}>
                    <item.icon size={24} />
                  </span>
                  <span className="font-display text-3xl font-bold text-slate-300 transition-colors group-hover:text-slate-500">{item.step}</span>
                </div>
                <div className="pop-sm mt-5 font-display text-lg font-semibold text-slate-950">{item.title}</div>
                <div className="pop-sm mt-1 text-sm leading-6 text-slate-600">{item.text}</div>
                <div className="pop-sm mt-4 inline-flex items-center gap-1 text-sm font-semibold text-blue-700 opacity-0 transition-all duration-300 group-hover:translate-x-1 group-hover:opacity-100">
                  Open <ArrowRight size={14} />
                </div>
              </Tilt>
            </Link>
          ))}
        </div>
      </section>

      {/* Metrics */}
      <section className="stagger mb-10 grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Campaigns" value={value("campaigns")} hint="Saved campaigns in this workspace" icon={Inbox} accent="from-indigo-500 to-violet-500" />
        <MetricCard label="SMTP accepted" value={value("accepted")} hint="Provider acceptance, not delivery" icon={MailCheck} accent="from-sky-500 to-cyan-400" />
        <MetricCard label="Delivered" value={value("delivered")} hint="Confirmed by provider events" icon={CheckCircle2} accent="from-emerald-400 to-teal-500" />
        <MetricCard label="Pending queue" value={value("pending")} hint="Jobs waiting for the worker" icon={Clock3} accent="from-amber-400 to-orange-500" />
      </section>

      <section className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold">Recent campaigns</h3>
            <Link href="/campaigns" className="inline-flex items-center gap-1 text-sm font-semibold text-blue-700 hover:gap-2">View all <ArrowRight size={14} /></Link>
          </div>
          <div className="stagger mt-5 space-y-3">
            {campaigns.map((campaign) => {
              const progress = campaign.recipient_count ? Math.round(((campaign.sent_count + campaign.failed_count) / campaign.recipient_count) * 100) : 0;
              return (
                <div key={campaign.id} className="fx-lift rounded-xl border border-slate-200 bg-slate-50 p-4 hover:border-blue-300">
                  <div className="flex items-center justify-between gap-3">
                    <div className="truncate font-semibold text-slate-900">{campaign.name}</div>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${statusStyles[campaign.status] || "bg-blue-50 text-blue-700"}`}>{campaign.status}</span>
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-3 text-sm text-slate-700">
                    <div><span className="block text-xs text-slate-500">Recipients</span>{campaign.recipient_count}</div>
                    <div><span className="block text-xs text-slate-500">Accepted</span>{campaign.sent_count}</div>
                    <div><span className="block text-xs text-slate-500">Failed</span>{campaign.failed_count}</div>
                  </div>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-200">
                    <div className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400 transition-[width] duration-1000" style={{ width: `${progress}%` }} />
                  </div>
                  {campaign.scheduled_at && <div className="mt-2 text-xs text-slate-500">Scheduled {new Date(campaign.scheduled_at).toLocaleString()}</div>}
                </div>
              );
            })}
            {!loading && campaigns.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 py-10 text-center">
                <Send className="mx-auto mb-3 text-slate-400 animate-float-y" size={28} />
                <p className="text-sm text-slate-600">Nothing sent yet.</p>
                <Link href="/send" className="mt-2 inline-block text-sm font-semibold text-blue-700">Send your first email →</Link>
              </div>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6">
          <h3 className="text-lg font-semibold">Delivery snapshot</h3>
          <p className="mt-1 text-xs text-slate-500">Share of attempted emails</p>
          <div className="mt-6 space-y-5">
            <Bar label="Attempted" value={summary?.attempted} total={attempted} accent="from-indigo-500 to-violet-500" />
            <Bar label="Delivered" value={summary?.delivered} total={attempted} accent="from-emerald-400 to-teal-400" />
            <Bar label="Opened" value={summary?.opened} total={attempted} accent="from-sky-400 to-cyan-300" />
            <Bar label="Failed" value={summary?.failed} total={attempted} accent="from-rose-500 to-pink-400" />
          </div>
          <p className="mt-6 text-xs leading-5 text-slate-500">Metrics reflect stored provider events. Unavailable tracking is shown as “—”, not zero.</p>
        </div>
      </section>
    </div>
  );
}

function Bar({ label, value, total, accent }: { label: string; value: number | null | undefined; total: number; accent: string }) {
  const [width, setWidth] = useState(0);
  const percent = value && total ? Math.min(100, Math.round((value / total) * 100)) : 0;
  useEffect(() => {
    const id = window.setTimeout(() => setWidth(percent), 150);
    return () => window.clearTimeout(id);
  }, [percent]);
  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-sm">
        <span className="text-slate-600">{label}</span>
        <span className="font-display font-semibold text-slate-950"><CountUp value={value} /></span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-slate-100">
        <div className={`relative h-full rounded-full bg-gradient-to-r ${accent} transition-[width] duration-[1400ms] ease-out`} style={{ width: `${width}%` }}>
          <span className="absolute inset-0 animate-shimmer bg-[linear-gradient(90deg,transparent,rgba(255,255,255,.45),transparent)] bg-[length:200%_100%]" />
        </div>
      </div>
    </div>
  );
}
