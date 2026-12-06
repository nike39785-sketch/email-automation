import type { ReactNode } from "react";

export function PageHeader({ title, description, eyebrow, action }: { title: string; description: string; eyebrow?: string; action?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <p className="mb-2 text-xs font-semibold uppercase tracking-[0.3em] text-blue-700">{eyebrow}</p>}
        <h2 className="text-gradient font-display text-3xl font-bold md:text-4xl">{title}</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">{description}</p>
        <div className="mt-4 h-px w-24 bg-gradient-to-r from-indigo-400 via-cyan-300 to-transparent" />
      </div>
      {action}
    </div>
  );
}
