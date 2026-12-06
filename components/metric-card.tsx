"use client";

import type { LucideIcon } from "lucide-react";
import { CountUp, Tilt } from "@/components/fx";

export function MetricCard({
  label,
  value,
  hint,
  icon: Icon,
  accent = "from-indigo-500 to-cyan-400",
}: {
  label: string;
  value: number | string | null | undefined;
  hint: string;
  icon?: LucideIcon;
  accent?: string;
}) {
  return (
    <Tilt className="fx-card rounded-2xl border border-slate-200 bg-white p-5" max={12}>
      <div className="pop-sm flex items-center justify-between">
        <div className="text-sm font-medium text-slate-600">{label}</div>
        {Icon && (
          <span className={`grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br ${accent} text-white shadow-glow`}>
            <Icon size={16} />
          </span>
        )}
      </div>
      <div className="pop mt-4 font-display text-4xl font-bold tracking-tight text-slate-950">
        {typeof value === "number" || value === null || value === undefined ? <CountUp value={value} /> : value}
      </div>
      <div className="pop-sm mt-2 text-xs text-slate-500">{hint}</div>
      <div className={`absolute inset-x-6 bottom-0 h-px bg-gradient-to-r ${accent} opacity-60`} />
    </Tilt>
  );
}
