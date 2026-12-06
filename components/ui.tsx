"use client";

import type { ReactNode } from "react";

export async function readJson(response: Response) {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "The request could not be completed.");
  return result;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm ${className}`}>{children}</div>;
}

export function Notice({ kind, children }: { kind: "ok" | "error" | "info"; children: ReactNode }) {
  const styles = {
    ok: "bg-emerald-50 text-emerald-800",
    error: "bg-red-50 text-red-800",
    info: "bg-blue-50 text-blue-800",
  }[kind];
  return <p role={kind === "error" ? "alert" : "status"} className={`mb-4 rounded-xl p-3 text-sm ${styles}`}>{children}</p>;
}

export const inputClass = "w-full rounded-xl border border-slate-300 px-3 py-2.5 focus:border-blue-500 focus:outline-none";
export const primaryButton = "rounded-xl bg-blue-700 px-4 py-2.5 font-semibold text-white hover:bg-blue-800 disabled:opacity-50";
export const secondaryButton = "rounded-xl border border-slate-300 px-4 py-2.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";

export const memberStates: Record<string, { label: string; className: string }> = {
  ready: { label: "Ready", className: "bg-emerald-50 text-emerald-700" },
  no_permission: { label: "No permission", className: "bg-amber-50 text-amber-800" },
  unsubscribed: { label: "Unsubscribed", className: "bg-slate-100 text-slate-600" },
  suppressed: { label: "Blocked (bounce/complaint)", className: "bg-red-50 text-red-700" },
  archived: { label: "Archived", className: "bg-slate-100 text-slate-600" },
};
