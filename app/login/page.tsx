"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center text-slate-600 shadow-sm">Loading sign-in...</div>}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setUnconfirmed(false);
    try {
      const { error } = await createSupabaseBrowserClient().auth.signInWithPassword({ email, password });
      if (error) throw error;
      const next = searchParams.get("next");
      router.replace(next?.startsWith("/") && !next.startsWith("//") ? next : "/dashboard");
      router.refresh();
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Could not sign in.";
      if (errorMessage.toLowerCase().includes("email not confirmed")) {
        setUnconfirmed(true);
        setMessage("Your email is not confirmed yet. Open the confirmation link we emailed you (check Spam too), then sign in again. No email? Use the button below to send a new link.");
      } else if (errorMessage.toLowerCase().includes("email rate limit exceeded")) {
        setMessage("Supabase email rate limit was reached. Sign-in does not send email; wait before requesting any email from Supabase, then try signing in again.");
      } else {
        setMessage(errorMessage);
      }
    } finally {
      setBusy(false);
    }
  }

  async function resendConfirmation() {
    if (!email) {
      setMessage("Enter your email address first.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await createSupabaseBrowserClient().auth.resend({
        type: "signup",
        email,
        options: { emailRedirectTo: `${window.location.origin}/login?confirmed=1` },
      });
      if (error) throw error;
      setMessage("A new confirmation link has been sent. Open it, then come back and sign in.");
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Could not send the confirmation email.";
      setMessage(/rate limit|security purposes/i.test(errorMessage)
        ? "Too many emails were requested. Please wait a few minutes and try again."
        : errorMessage);
    } finally {
      setBusy(false);
    }
  }

  async function sendReset() {
    if (!email) {
      setMessage("Enter your email address first to request a reset link.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await createSupabaseBrowserClient().auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) throw error;
      setMessage("If an account exists for that address, a password reset link has been sent.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not request a password reset.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gradient-border mx-auto w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 shadow-deep">
      <div className="mb-8 text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-700">Qordic</p>
        <h1 className="mt-2 text-3xl font-bold text-slate-900">Welcome back</h1>
      </div>

      <form onSubmit={submit} className="space-y-5">
        <label className="block">
          <span className="mb-2 block text-sm font-medium text-slate-700">Email</span>
          <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 outline-none focus:border-blue-500" />
        </label>
        <label className="block">
          <span className="mb-2 block text-sm font-medium text-slate-700">Password</span>
          <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 outline-none focus:border-blue-500" />
        </label>

        <div className="flex items-center justify-between text-sm text-slate-600">
          <span>Secure Supabase sign-in</span>
          <button type="button" onClick={sendReset} disabled={busy} className="text-blue-700 disabled:opacity-50">Forgot password?</button>
        </div>

        <button disabled={busy} className="block w-full rounded-xl bg-blue-700 px-4 py-3 text-center font-semibold text-white hover:bg-blue-800 disabled:opacity-60">{busy ? "Please wait..." : "Sign in"}</button>
        {searchParams.get("confirmed") && !message && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">Email confirmed. You can sign in now.</p>}
        {message && <p role="status" className={`rounded-xl p-3 text-sm ${unconfirmed ? "bg-amber-50 text-amber-900" : "bg-slate-50 text-slate-700"}`}>{message}</p>}
        {unconfirmed && (
          <button type="button" onClick={resendConfirmation} disabled={busy} className="block w-full rounded-xl border border-blue-200 px-4 py-2.5 text-center text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-60">
            Resend confirmation email
          </button>
        )}
        <p className="text-center text-sm text-slate-600">
          Need an account? <Link href="/register" className="font-semibold text-blue-700">Create one</Link>
        </p>
      </form>
    </div>
  );
}
