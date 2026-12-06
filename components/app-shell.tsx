"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BarChart3, Bot, BriefcaseBusiness, CheckCheck, Database, Inbox, LayoutGrid, LineChart, Mail, Send, Settings, ShieldCheck, Sparkles, Users } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

const navSections = [
  {
    title: "",
    items: [
      { href: "/dashboard", label: "Home", icon: LayoutGrid },
      { href: "/contact-groups", label: "1. Groups", icon: Users },
      { href: "/templates", label: "2. Templates", icon: Sparkles },
      { href: "/send", label: "3. Send to group", icon: Send },
      { href: "/automation", label: "Automations", icon: CheckCheck },
      { href: "/assistant", label: "AI assistant (bot)", icon: Bot },
      { href: "/analytics", label: "Reports", icon: LineChart },
    ],
  },
  {
    title: "Setup",
    items: [
      { href: "/smtp", label: "SMTP (sending account)", icon: Database },
      { href: "/settings", label: "Sending limits", icon: Settings },
      { href: "/workspaces", label: "Team & workspaces", icon: BarChart3 },
    ],
  },
  {
    title: "Advanced",
    items: [
      { href: "/campaigns", label: "Campaigns (advanced)", icon: Mail },
      { href: "/send-email", label: "Quick email (max 5)", icon: Send },
      { href: "/scheduled", label: "Scheduled emails", icon: Send },
      { href: "/recipients", label: "All contacts", icon: BriefcaseBusiness },
      { href: "/logs", label: "Email logs", icon: Inbox },
      { href: "/suppression", label: "Blocked emails", icon: ShieldCheck },
    ],
  },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [workspaces, setWorkspaces] = useState<Array<{ workspace_id: string; role: string; workspaces: { id: string; name: string; type: string } | null }>>([]);
  const [activeWorkspace, setActiveWorkspace] = useState("");

  useEffect(() => {
    let active = true;
    const loadWorkspaces = () => fetch("/api/workspaces")
      .then(async (response) => response.ok ? response.json() : null)
      .then((result) => {
        if (!active || !result) return;
        setWorkspaces(result.data || []);
        setActiveWorkspace(result.activeId || "");
      })
      .catch(() => undefined);
    void loadWorkspaces();
    window.addEventListener("qordic:workspacesChanged", loadWorkspaces);
    return () => {
      active = false;
      window.removeEventListener("qordic:workspacesChanged", loadWorkspaces);
    };
  }, []);

  async function switchWorkspace(workspaceId: string) {
    const response = await fetch("/api/workspaces/active", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId }),
    });
    if (response.ok) {
      setActiveWorkspace(workspaceId);
      router.refresh();
    }
  }

  async function signOut() {
    await createSupabaseBrowserClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <div className="mx-auto flex max-w-[1600px]">
        <aside className="hidden w-72 shrink-0 border-r border-slate-200 bg-white lg:block">
          <div className="border-b border-slate-200 px-6 py-5">
            <div className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-700">Qordic</div>
            <div className="mt-2 text-2xl font-bold text-slate-900">Email Automation</div>
          </div>
          <nav className="space-y-5 p-4">
            {navSections.map((section) => (
              <div key={section.title || "main"} className="space-y-1">
                {section.title && <div className="px-3 pb-1 text-xs font-semibold uppercase tracking-[0.15em] text-slate-400">{section.title}</div>}
                {section.items.map(({ href, label, icon: Icon }) => {
                  const isActive = pathname === href || pathname.startsWith(`${href}/`);
                  return (
                    <Link
                      key={href}
                      href={href}
                      className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                        isActive ? "bg-blue-50 text-blue-700" : "text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      <Icon size={16} />
                      {label}
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>
        </aside>

        <main className="flex-1 p-4 md:p-8">
          <div className="mb-6 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-4 shadow-sm sm:rounded-2xl">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Workspace</p>
              {workspaces.length > 0 ? (
                <select aria-label="Active workspace" value={activeWorkspace} onChange={(event) => switchWorkspace(event.target.value)} className="mt-1 max-w-[220px] truncate rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm font-bold">
                  {workspaces.map((item) => <option key={item.workspace_id} value={item.workspace_id}>{item.workspaces?.name || "Workspace"}</option>)}
                </select>
              ) : <h1 className="mt-1 text-xl font-bold">Qordic operations</h1>}
            </div>
            <div className="flex items-center gap-3">
              {workspaces.length > 0 ? (
                <button onClick={signOut} className="rounded-full border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Sign out</button>
              ) : (
                <>
                  <Link href="/login" className="rounded-full border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Log in</Link>
                  <Link href="/register" className="rounded-full bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">Create account</Link>
                </>
              )}
            </div>
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
