"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export default function AcceptInvitationPage() {
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token") || "");
  }, []);

  async function accept() {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/invitations/accept", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not accept invitation.");
      setAccepted(true);
      setMessage("Invitation accepted. You can now switch to the new workspace.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not accept invitation.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gradient-border mx-auto w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-deep">
      <h1 className="text-2xl font-bold text-slate-900">Join a workspace</h1>
      <p className="mt-3 text-slate-600">Sign in using the invited email address, then accept the invitation.</p>
      {message && <p role="status" className="mt-4 text-sm text-slate-700">{message}</p>}
      {accepted ? (
        <Link href="/workspaces" className="mt-6 inline-block rounded-xl bg-blue-700 px-5 py-3 font-semibold text-white">Open workspaces</Link>
      ) : (
        <div className="mt-6 flex justify-center gap-3">
          <button onClick={accept} disabled={!token || busy} className="rounded-xl bg-blue-700 px-5 py-3 font-semibold text-white disabled:opacity-50">{busy ? "Accepting..." : "Accept invitation"}</button>
          <Link href="/login" className="rounded-xl border border-slate-300 px-5 py-3 font-semibold text-slate-700">Sign in</Link>
        </div>
      )}
    </div>
  );
}
