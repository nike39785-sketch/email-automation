import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center px-6 py-16">
      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-blue-700">Qordic</p>
      <h1 className="mt-4 text-4xl font-bold tracking-tight text-slate-950 sm:text-6xl">Your email workflows start here.</h1>
      <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-600">
        Use a production-ready email automation workspace for campaigns, contacts, automation, analytics, and delivery management.
      </p>
      <div className="mt-10 flex flex-wrap gap-4">
        <Link className="inline-flex rounded-xl bg-blue-700 px-5 py-3 font-semibold text-white hover:bg-blue-800" href="/login">Log in</Link>
        <Link className="inline-flex rounded-xl border border-slate-300 bg-white px-5 py-3 font-semibold text-slate-700 hover:bg-slate-50" href="/register">Create account</Link>
      </div>
    </main>
  );
}
