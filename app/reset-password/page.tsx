"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

export default function ResetPasswordPage() {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < 10 || password !== confirmation) {
      setMessage(password !== confirmation ? "Passwords do not match." : "Use at least 10 characters.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await createSupabaseBrowserClient().auth.updateUser({ password });
      if (error) throw error;
      setMessage("Password updated. You can now sign in with your new password.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update your password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gradient-border mx-auto w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 shadow-deep">
      <h1 className="text-2xl font-bold text-slate-900">Set a new password</h1>
      <form onSubmit={submit} className="mt-6 space-y-4">
        <label className="block">
          <span className="mb-2 block text-sm font-medium text-slate-700">New password</span>
          <input required minLength={10} type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" />
        </label>
        <label className="block">
          <span className="mb-2 block text-sm font-medium text-slate-700">Confirm password</span>
          <input required minLength={10} type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" />
        </label>
        {message && <p role="status" className="text-sm text-slate-600">{message}</p>}
        <button disabled={busy} className="w-full rounded-xl bg-blue-700 px-4 py-3 font-semibold text-white disabled:opacity-60">{busy ? "Updating..." : "Update password"}</button>
      </form>
      <Link href="/login" className="mt-4 block text-center text-sm font-medium text-blue-700">Back to sign in</Link>
    </div>
  );
}
