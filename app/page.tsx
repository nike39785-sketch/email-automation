import Link from "next/link";
import { ArrowRight, Bot, Send, Sparkles, Users, Zap } from "lucide-react";
import { OrbitScene, Tilt } from "@/components/fx";

const features = [
  { icon: Users, title: "Groups", text: "Paste a list of emails once. Permission is recorded for every address.", accent: "from-sky-500 to-cyan-400" },
  { icon: Sparkles, title: "Templates", text: "Plain text or HTML with live preview and personal fields.", accent: "from-fuchsia-500 to-pink-400" },
  { icon: Send, title: "One-click send", text: "Pick a group and a template — sending, limits and retries are handled.", accent: "from-violet-500 to-indigo-400" },
  { icon: Zap, title: "Automations", text: "Welcome series, follow-ups if not opened, tags and group moves.", accent: "from-amber-400 to-orange-500" },
  { icon: Bot, title: "AI assistant", text: "Tell it what to send and to whom. You confirm before anything happens.", accent: "from-emerald-400 to-teal-500" },
];

export default function Home() {
  return (
    <div className="mx-auto w-full max-w-6xl">
      <section className="grid grid-cols-1 items-center gap-6 py-4 sm:gap-10 sm:py-6 lg:grid-cols-[1.15fr_1fr]">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
            <span className="live-dot" /> Email automation, simplified
          </div>
          <h1 className="mt-6 font-display text-[2.6rem] font-bold leading-[1.05] tracking-tight text-slate-950 sm:text-6xl lg:text-7xl">
            Reach everyone.
            <br />
            <span className="text-gradient">In one click.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-8 text-slate-600">
            Groups, templates, one-click sends and automations that keep working while you sleep — with an AI assistant that does the busywork.
          </p>
          <div className="mt-10 flex flex-wrap gap-4">
            <Link className="inline-flex items-center gap-2 rounded-xl bg-blue-700 px-6 py-3.5 font-semibold text-white" href="/register">
              Get started <ArrowRight size={18} />
            </Link>
            <Link className="inline-flex rounded-xl border border-slate-300 px-6 py-3.5 font-semibold text-slate-800" href="/login">Log in</Link>
          </div>
        </div>
        <div className="flex min-w-0 justify-center overflow-hidden lg:overflow-visible">
          <div className="animate-float-y">
            <OrbitScene size={420} />
          </div>
        </div>
      </section>

      <section className="stagger mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-5">
        {features.map((feature) => (
          <Tilt key={feature.title} className="fx-card rounded-2xl border border-slate-200 bg-white p-5" max={16}>
            <span className={`pop grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br ${feature.accent} text-white shadow-glow`}>
              <feature.icon size={22} />
            </span>
            <div className="pop-sm mt-4 font-display font-semibold text-slate-950">{feature.title}</div>
            <p className="pop-sm mt-1 text-sm leading-6 text-slate-600">{feature.text}</p>
          </Tilt>
        ))}
      </section>
    </div>
  );
}
