"use client";

import { useEffect, useState } from "react";

type Suppression = { id: string; email: string; reason: string; suppressed_at: string };

export default function SuppressionPage() {
  const [records, setRecords] = useState<Suppression[]>([]);
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function load() {
    const response = await fetch("/api/data/suppressions?limit=100");
    const result = await response.json();
    if (!response.ok) {
      setError(result.error || "Could not load suppressions.");
      return;
    }
    setRecords(result.data);
  }

  useEffect(() => { void load(); }, []);

  async function suppress() {
    setError("");
    const response = await fetch("/api/data/suppressions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, reason: "manual", source: "workspace_admin" }),
    });
    const result = await response.json();
    if (!response.ok) {
      setError(result.error || "Could not suppress this address.");
      return;
    }
    setEmail("");
    setMessage("Address added to the workspace suppression list.");
    await load();
  }

  async function remove(record: Suppression) {
    if (record.reason !== "manual") return;
    if (!window.confirm(`Remove manual suppression for ${record.email}?`)) return;
    const response = await fetch(`/api/data/suppressions?id=${record.id}`, { method: "DELETE" });
    const result = await response.json();
    if (!response.ok) setError(result.error || "Could not remove suppression.");
    else {
      setMessage("Manual suppression removed.");
      await load();
    }
  }

  return (
    <div>
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-slate-900">Suppression list</h2>
        <p className="text-sm text-slate-600">Unsubscribes, complaints, and hard bounces are enforced before every send.</p>
      </div>
      {message && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="grid gap-6 lg:grid-cols-[0.8fr_1.2fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold">Add manual suppression</h3>
          <label className="mt-4 block"><span className="mb-2 block text-sm font-medium">Email address</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
          <button onClick={suppress} disabled={!email} className="mt-4 w-full rounded-xl bg-blue-700 px-4 py-2.5 font-semibold text-white disabled:opacity-50">Suppress recipient</button>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold">Active suppressions</h3>
          <div className="mt-4 space-y-3">
            {records.map((record) => <div key={record.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
              <div><div className="font-medium text-slate-900">{record.email}</div><div className="text-sm capitalize text-slate-500">{record.reason.replaceAll("_", " ")} · {new Date(record.suppressed_at).toLocaleDateString()}</div></div>
              {record.reason === "manual" && <button onClick={() => remove(record)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-700">Remove</button>}
            </div>)}
            {records.length === 0 && <p className="py-6 text-center text-sm text-slate-500">No suppressed addresses.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
