"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BarChart3, Bot, BriefcaseBusiness, CalendarClock, CheckCheck, ChevronDown, Database, Inbox, LayoutGrid, LineChart,
  LogOut, Mail, Menu, Send, Settings, ShieldCheck, Sparkles, Users, X, Zap,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { CubeLogo, GlobalEffects, SceneBackground } from "@/components/fx";

type NavItem = { href: string; label: string; icon: typeof LayoutGrid; tint: string };

const navSections: Array<{ title: string; collapsible?: boolean; items: NavItem[] }> = [
  {
    title: "Workflow",
    items: [
      { href: "/dashboard", label: "Home", icon: LayoutGrid, tint: "from-indigo-500 to-violet-500" },
      { href: "/contact-groups", label: "1. Groups", icon: Users, tint: "from-sky-500 to-cyan-400" },
      { href: "/templates", label: "2. Templates", icon: Sparkles, tint: "from-fuchsia-500 to-pink-400" },
      { href: "/send", label: "3. Send to group", icon: Send, tint: "from-violet-500 to-indigo-400" },
      { href: "/automation", label: "Automations", icon: Zap, tint: "from-amber-400 to-orange-500" },
      { href: "/assistant", label: "AI assistant", icon: Bot, tint: "from-emerald-400 to-teal-500" },
      { href: "/analytics", label: "Reports", icon: LineChart, tint: "from-cyan-400 to-blue-500" },
    ],
  },
  {
    title: "Setup",
    items: [
      { href: "/smtp", label: "SMTP account", icon: Database, tint: "from-slate-500 to-slate-400" },
      { href: "/settings", label: "Sending limits", icon: Settings, tint: "from-slate-500 to-slate-400" },
      { href: "/workspaces", label: "Team & workspaces", icon: BarChart3, tint: "from-slate-500 to-slate-400" },
    ],
  },
  {
    title: "Advanced",
    collapsible: true,
    items: [
      { href: "/campaigns", label: "Campaigns", icon: Mail, tint: "from-slate-500 to-slate-400" },
      { href: "/send-email", label: "Quick email (max 5)", icon: Send, tint: "from-slate-500 to-slate-400" },
      { href: "/scheduled", label: "Scheduled emails", icon: CalendarClock, tint: "from-slate-500 to-slate-400" },
      { href: "/recipients", label: "All contacts", icon: BriefcaseBusiness, tint: "from-slate-500 to-slate-400" },
      { href: "/logs", label: "Email logs", icon: Inbox, tint: "from-slate-500 to-slate-400" },
      { href: "/suppression", label: "Blocked emails", icon: ShieldCheck, tint: "from-slate-500 to-slate-400" },
    ],
  },
];

/** Pages shown without the sidebar (signed-out / public pages). */
const publicRoutes = ["/", "/login", "/register", "/reset-password", "/accept-invitation", "/unsubscribe"];

const allItems = navSections.flatMap((section) => section.items);

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const [workspaces, setWorkspaces] = useState<Array<{ workspace_id: string; role: string; workspaces: { id: string; name: string; type: string } | null }>>([]);
  const [activeWorkspace, setActiveWorkspace] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const isPublic = publicRoutes.includes(pathname);

  useEffect(() => {
    if (isPublic) return;
    let active = true;
    const loadWorkspaces = () => fetch("/api/workspaces")
      .then(async (response) => response.ok ? response.json() : null)
      .then((result) => {
        if (!active || !result) return;
        setWorkspaces(result.data || []);
        setActiveWorkspace(result.activeId || "");
      })
      .catch(() => undefined)
      .finally(() => active && setLoaded(true));
    void loadWorkspaces();
    window.addEventListener("qordic:workspacesChanged", loadWorkspaces);
    return () => {
      active = false;
      window.removeEventListener("qordic:workspacesChanged", loadWorkspaces);
    };
  }, [isPublic]);

  // Close the mobile drawer whenever the page changes.
  useEffect(() => setDrawerOpen(false), [pathname]);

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

  if (isPublic) {
    return (
      <div className="relative min-h-screen text-slate-900">
        <SceneBackground />
        <GlobalEffects />
        <div className="relative z-10 flex min-h-screen flex-col">
          <header className="safe-top flex items-center justify-between gap-3 px-4 py-4 sm:px-6 sm:py-5 md:px-10">
            <Link href="/" className="flex items-center gap-2 sm:gap-3">
              <CubeLogo />
              <span className="hidden font-display text-lg font-bold tracking-tight text-white min-[380px]:inline">Qordic</span>
            </Link>
            <nav className="flex items-center gap-2 text-sm">
              <Link href="/login" className="rounded-full border border-slate-300 px-3 py-2 font-medium text-slate-800 sm:px-4">Log in</Link>
              <Link href="/register" className="whitespace-nowrap rounded-full bg-blue-700 px-3 py-2 font-semibold text-white sm:px-4"><span className="sm:hidden">Sign up</span><span className="hidden sm:inline">Create account</span></Link>
            </nav>
          </header>
          <main className="flex flex-1 flex-col justify-center px-4 pb-12 pt-2 md:px-10">{children}</main>
        </div>
      </div>
    );
  }

  const current = allItems.find((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
  const workspaceName = workspaces.find((item) => item.workspace_id === activeWorkspace)?.workspaces?.name;

  return (
    <div className="relative min-h-screen text-slate-900">
      <SceneBackground />
      <GlobalEffects />

      <div className="relative z-10 mx-auto flex max-w-[1680px]">
        {/* Desktop sidebar */}
        <aside className="sticky top-0 hidden h-screen w-[280px] shrink-0 p-4 lg:block">
          <Sidebar pathname={pathname} workspaceName={workspaceName} />
        </aside>

        {/* Mobile drawer */}
        <div className={`fixed inset-0 z-40 lg:hidden ${drawerOpen ? "" : "pointer-events-none"}`} aria-hidden={!drawerOpen}>
          <div onClick={() => setDrawerOpen(false)} className={`absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-300 ${drawerOpen ? "opacity-100" : "opacity-0"}`} />
          <div className={`safe-top absolute inset-y-0 left-0 w-[min(290px,85vw)] p-3 transition-transform duration-500 ease-[cubic-bezier(.22,1,.36,1)] ${drawerOpen ? "translate-x-0" : "-translate-x-full"}`}>
            <button onClick={() => setDrawerOpen(false)} aria-label="Close menu" className="absolute right-6 top-7 z-10 rounded-lg p-1 text-slate-600 hover:text-white"><X size={18} /></button>
            <Sidebar pathname={pathname} workspaceName={workspaceName} />
          </div>
        </div>

        <main className="safe-top min-w-0 flex-1 px-3 pb-16 pt-3 sm:px-4 sm:pt-4 md:px-8">
          {/* Top bar */}
          <div className="sticky top-2 z-30 mb-6 flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm sm:top-3 sm:mb-8 sm:px-4 sm:py-3">
            <div className="flex min-w-0 items-center gap-3">
              <button onClick={() => setDrawerOpen(true)} aria-label="Open menu" className="rounded-xl border border-slate-300 p-2 text-slate-700 lg:hidden"><Menu size={18} /></button>
              {current && (
                <span className={`hidden h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br ${current.tint} text-white shadow-glow sm:grid`}>
                  <current.icon size={18} />
                </span>
              )}
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.25em] text-slate-500">Workspace</p>
                {workspaces.length > 0 ? (
                  <div className="relative">
                    <select aria-label="Active workspace" value={activeWorkspace} onChange={(event) => switchWorkspace(event.target.value)} className="max-w-[170px] sm:max-w-[220px] cursor-pointer appearance-none truncate rounded-lg border border-transparent bg-transparent py-0.5 pl-0 pr-6 font-display text-base font-bold text-slate-900 hover:border-slate-300">
                      {workspaces.map((item) => <option key={item.workspace_id} value={item.workspace_id}>{item.workspaces?.name || "Workspace"}</option>)}
                    </select>
                    <ChevronDown size={14} className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-slate-500" />
                  </div>
                ) : loaded ? <h1 className="font-display text-base font-bold">Qordic operations</h1> : <div className="skeleton mt-1 h-5 w-36 rounded-md" />}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="hidden items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 md:flex">
                <span className="live-dot" /> Live
              </div>
              {workspaces.length > 0 ? (
                <button onClick={signOut} className="flex items-center gap-2 rounded-full border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">
                  <LogOut size={15} /> <span className="hidden sm:inline">Sign out</span>
                </button>
              ) : !loaded ? (
                <div className="skeleton h-9 w-28 rounded-full" />
              ) : (
                <>
                  <Link href="/login" className="rounded-full border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">Log in</Link>
                  <Link href="/register" className="rounded-full bg-blue-700 px-4 py-2 text-sm font-semibold text-white">Create account</Link>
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

function Sidebar({ pathname, workspaceName }: { pathname: string; workspaceName?: string }) {
  const advancedActive = navSections[2].items.some((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
  const [advancedOpen, setAdvancedOpen] = useState(advancedActive);
  useEffect(() => {
    if (advancedActive) setAdvancedOpen(true);
  }, [advancedActive]);

  return (
    <div className="gradient-border flex h-full flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white">
      <Link href="/dashboard" className="flex items-center gap-3 px-5 pb-5 pt-6">
        <CubeLogo />
        <div>
          <div className="font-display text-lg font-bold leading-none tracking-tight text-white">Qordic</div>
          <div className="mt-1 text-xs font-medium text-slate-500">Email automation</div>
        </div>
      </Link>

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-4">
        {navSections.map((section) => {
          const open = !section.collapsible || advancedOpen;
          return (
            <div key={section.title}>
              {section.collapsible ? (
                <button onClick={() => setAdvancedOpen((value) => !value)} className="flex w-full items-center justify-between px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-400 hover:text-slate-700">
                  {section.title}
                  <ChevronDown size={14} className={`transition-transform duration-300 ${open ? "rotate-180" : ""}`} />
                </button>
              ) : (
                <div className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-400">{section.title}</div>
              )}
              <div className={`grid transition-[grid-template-rows] duration-500 ease-[cubic-bezier(.22,1,.36,1)] ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                <div className="space-y-1 overflow-hidden">
                  {section.items.map(({ href, label, icon: Icon, tint }) => {
                    const isActive = pathname === href || pathname.startsWith(`${href}/`);
                    return (
                      <Link
                        key={href}
                        href={href}
                        className={`nav-link flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium ${isActive ? "active bg-blue-50 text-slate-950" : "text-slate-600 hover:text-slate-900"}`}
                      >
                        <span className={`relative grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br ${tint} text-white ${isActive ? "shadow-glow" : "opacity-80"}`}>
                          <Icon size={15} />
                        </span>
                        <span className="relative truncate">{label}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </nav>

      <div className="m-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-700"><CheckCheck size={14} className="text-emerald-700" /> {workspaceName || "Workspace"}</div>
        <p className="mt-1 text-xs leading-5 text-slate-500">Group → Template → Send. Automations run on their own.</p>
      </div>
    </div>
  );
}
