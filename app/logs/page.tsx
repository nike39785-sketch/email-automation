"use client";

import { useEffect, useState } from "react";

type EmailLog = { id: string; recipient_email: string; campaign_id: string | null; subject: string; provider: string; status: string; attempt_count: number; provider_message_id: string | null; safe_error: string | null; sent_at: string | null; created_at: string };

export default function LogsPage() {
  const [logs, setLogs] = useState<EmailLog[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch(`/api/data/logs?limit=100&search=${encodeURIComponent(search)}`)
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load email logs.");
        if (active) setLogs(result.data);
      })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "Could not load email logs."); });
    return () => { active = false; };
  }, [search]);

  return (
    <div>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div><h2 className="text-2xl font-bold text-slate-900">Email logs</h2><p className="text-sm text-slate-600">Recipient-level SMTP outcomes and provider event history.</p></div>
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search recipient email" className="rounded-xl border border-slate-300 px-3 py-2" />
      </div>
      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-600"><tr>
            <th className="px-3 py-2">Recipient</th><th className="px-3 py-2">Campaign</th><th className="px-3 py-2">Subject</th><th className="px-3 py-2">Provider/status</th><th className="px-3 py-2">Attempts</th><th className="px-3 py-2">Sent at</th>
          </tr></thead>
          <tbody>
            {logs.map((log) => <tr key={log.id} className="border-t border-slate-200">
              <td className="px-3 py-3 font-medium text-slate-900">{log.recipient_email}</td>
              <td className="px-3 py-3 text-xs text-slate-500">{log.campaign_id || "—"}</td>
              <td className="max-w-64 truncate px-3 py-3">{log.subject}</td>
              <td className="px-3 py-3"><span className="capitalize">{log.provider} · {log.status}</span>{log.safe_error && <div title={log.safe_error} className="mt-1 max-w-48 truncate text-xs text-red-700">{log.safe_error}</div>}</td>
              <td className="px-3 py-3">{log.attempt_count}</td>
              <td className="px-3 py-3">{log.sent_at ? new Date(log.sent_at).toLocaleString() : new Date(log.created_at).toLocaleString()}</td>
            </tr>)}
            {logs.length === 0 && <tr><td colSpan={6} className="px-3 py-10 text-center text-slate-500">No delivery logs found.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
