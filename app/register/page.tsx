"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

export default function RegisterPage() {
  const [form, setForm] = useState({ name: "", email: "", company: "", password: "", confirmPassword: "" });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    if (form.password.length < 10) {
      setMessage("Use a password with at least 10 characters.");
      return;
    }
    if (form.password !== form.confirmPassword) {
      setMessage("Passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      const { data, error } = await createSupabaseBrowserClient().auth.signUp({
        email: form.email,
        password: form.password,
        options: {
          data: { full_name: form.name, workspace_name: form.company || "Personal workspace" },
          emailRedirectTo: `${window.location.origin}/login?confirmed=1`,
        },
      });
      if (error) throw error;
      setMessage(data.session
        ? "Account created. Your personal workspace is ready."
        : "Check your email to verify your account. Your personal workspace will be created after registration.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not create your account.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gradient-border mx-auto w-full max-w-xl rounded-3xl border border-slate-200 bg-white p-8 shadow-deep">
      <div className="mb-8 text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-700">Qordic</p>
        <h1 className="mt-2 text-3xl font-bold text-slate-900">Create your account</h1>
      </div>
      <form onSubmit={submit} className="grid gap-5 md:grid-cols-2">
        <label className="block md:col-span-2">
          <span className="mb-2 block text-sm font-medium text-slate-700">Full name</span>
          <input required autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 outline-none focus:border-blue-500" />
        </label>
        <label className="block md:col-span-2">
          <span className="mb-2 block text-sm font-medium text-slate-700">Work email</span>
          <input required type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 outline-none focus:border-blue-500" />
        </label>
        <label className="block md:col-span-2">
          <span className="mb-2 block text-sm font-medium text-slate-700">Company name (optional)</span>
          <input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 outline-none focus:border-blue-500" />
        </label>
        <label className="block">
          <span className="mb-2 block text-sm font-medium text-slate-700">Password</span>
          <input required type="password" minLength={10} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 outline-none focus:border-blue-500" />
        </label>
        <label className="block">
          <span className="mb-2 block text-sm font-medium text-slate-700">Confirm password</span>
          <input required type="password" minLength={10} autoComplete="new-password" value={form.confirmPassword} onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 outline-none focus:border-blue-500" />
        </label>
        {message && <p role="status" className="md:col-span-2 text-sm text-slate-600">{message}</p>}
        <button disabled={busy} className="md:col-span-2 block rounded-xl bg-blue-700 px-4 py-3 text-center font-semibold text-white hover:bg-blue-800 disabled:opacity-60">{busy ? "Creating account..." : "Create account"}</button>
      </form>
      <p className="mt-4 text-center text-sm text-slate-600">Already have an account? <Link href="/login" className="font-semibold text-blue-700">Sign in</Link></p>
    </div>
  );
}
