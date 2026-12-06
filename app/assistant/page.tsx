"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Notice, readJson } from "@/components/ui";

type Action = Record<string, unknown> & { kind: "create_template" | "add_emails" | "send" };
type Result = { label: string; ok: boolean; detail: string };
type Entry = {
  role: "user" | "assistant";
  content: string;
  actions?: Action[];
  labels?: string[];
  state?: "pending" | "running" | "done" | "cancelled";
  results?: Result[];
};

const examples = [
  "Make a group called Customers with these emails: ali@gmail.com, sara@gmail.com",
  "Send the template “Eid offer” to the Customers group",
  "Write a short Eid greeting template with the subject “Eid Mubarak {{first_name}}”",
  "Send “Eid offer” to these emails tomorrow at 10am: ahmed@gmail.com, zara@gmail.com",
];

function displayText(text: string): string {
  const emails = text.match(/[^\s,;]+@[^\s,;]+\.[^\s,;]+/g) ?? [];
  if (emails.length <= 6) return text;
  // Keep long pasted lists readable in the chat.
  let shown = 0;
  return text.replace(/[^\s,;]+@[^\s,;]+\.[^\s,;]+/g, (email) => {
    shown += 1;
    if (shown <= 3) return email;
    return shown === 4 ? `… (+${emails.length - 3} more emails)` : "";
  }).replace(/[,;\s]{3,}/g, ", ");
}

export default function AssistantPage() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [permission, setPermission] = useState<Record<number, boolean>>({});
  const bottomRef = useRef<HTMLDivElement>(null);
  const timezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [entries, busy]);

  async function ask(text: string) {
    const content = text.trim();
    if (!content || busy) return;
    const next: Entry[] = [
      ...entries.map((entry) => entry.state === "pending" ? { ...entry, state: "cancelled" as const } : entry),
      { role: "user", content },
    ];
    setEntries(next);
    setInput("");
    setBusy(true);
    setError("");
    try {
      const result = await readJson(await fetch("/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          timezone,
          messages: next.map((entry) => ({
            role: entry.role,
            content: entry.results ? `${entry.content}\n\nResult: ${entry.results.map((item) => `${item.label} — ${item.ok ? "done" : "failed"}: ${item.detail}`).join("; ")}` : entry.content,
          })),
        }),
      }));
      setEntries([...next, {
        role: "assistant",
        content: result.reply,
        actions: result.actions?.length ? result.actions : undefined,
        labels: result.action_labels,
        state: result.actions?.length ? "pending" : undefined,
      }]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The assistant failed.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm(index: number) {
    const entry = entries[index];
    if (!entry.actions) return;
    setEntries((current) => current.map((item, position) => position === index ? { ...item, state: "running" } : item));
    setError("");
    try {
      const result = await readJson(await fetch("/api/assistant/execute", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ actions: entry.actions, permission_confirmed: Boolean(permission[index]), timezone }),
      }));
      setEntries((current) => current.map((item, position) => position === index ? { ...item, state: "done", results: result.results } : item));
    } catch (reason) {
      setEntries((current) => current.map((item, position) => position === index ? { ...item, state: "pending" } : item));
      setError(reason instanceof Error ? reason.message : "Could not run these actions.");
    }
  }

  function cancel(index: number) {
    setEntries((current) => current.map((item, position) => position === index ? { ...item, state: "cancelled" } : item));
  }

  return (
    <div className="flex h-[calc(100vh-10rem)] flex-col">
      <div className="mb-4">
        <h2 className="text-2xl font-bold text-slate-900">AI assistant</h2>
        <p className="mt-1 text-sm text-slate-600">Tell it what to do in your own words — e.g. “these are the emails, send them the Eid offer template”. Nothing is sent until you press Confirm.</p>
      </div>
      {error && <Notice kind="error">{error}</Notice>}

      <div className="flex-1 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        {entries.length === 0 && (
          <div className="py-8 text-center">
            <p className="text-slate-600">Try one of these:</p>
            <div className="mx-auto mt-4 flex max-w-2xl flex-col gap-2">
              {examples.map((example) => (
                <button key={example} onClick={() => setInput(example)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-left text-sm text-slate-700 hover:bg-slate-50">{example}</button>
              ))}
            </div>
          </div>
        )}
        <div className="space-y-4">
          {entries.map((entry, index) => (
            <div key={index} className={entry.role === "user" ? "flex justify-end" : "flex justify-start"}>
              <div className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${entry.role === "user" ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-900"}`}>
                <div className="whitespace-pre-wrap break-words">{entry.role === "user" ? displayText(entry.content) : entry.content}</div>
                {entry.actions && (
                  <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3 text-slate-800">
                    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Ready to do</div>
                    <ol className="mt-2 list-decimal space-y-1 pl-5">
                      {(entry.labels ?? []).map((label, position) => (
                        <li key={position}>
                          {label}
                          {entry.results?.[position] && (
                            <span className={entry.results[position].ok ? "text-emerald-700" : "text-red-700"}> — {entry.results[position].ok ? "✓" : "✗"} {entry.results[position].detail}</span>
                          )}
                        </li>
                      ))}
                    </ol>
                    {entry.state === "pending" && (
                      <>
                        {entry.actions.some((action) => action.kind === "add_emails") && (
                          <label className="mt-3 flex items-start gap-2 rounded-lg bg-slate-50 p-2 text-xs text-slate-700">
                            <input type="checkbox" checked={Boolean(permission[index])} onChange={(event) => setPermission({ ...permission, [index]: event.target.checked })} className="mt-0.5" />
                            <span>I confirm these people agreed to receive emails from me. This is saved as their permission record.</span>
                          </label>
                        )}
                        <div className="mt-3 flex gap-2">
                          <button onClick={() => confirm(index)} disabled={entry.actions.some((action) => action.kind === "add_emails") && !permission[index]} className="rounded-lg bg-blue-700 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">Confirm</button>
                          <button onClick={() => cancel(index)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm">Cancel</button>
                        </div>
                      </>
                    )}
                    {entry.state === "running" && <p className="mt-2 text-xs text-slate-500">Working…</p>}
                    {entry.state === "cancelled" && <p className="mt-2 text-xs text-slate-500">Cancelled.</p>}
                    {entry.state === "done" && entry.actions.some((action) => action.kind === "send") && (
                      <p className="mt-2 text-xs"><Link href="/send" className="text-blue-700 underline">See progress on Send to group</Link></p>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
          {busy && <div className="text-sm text-slate-500">Thinking…</div>}
          <div ref={bottomRef} />
        </div>
      </div>

      <form onSubmit={(event) => { event.preventDefault(); void ask(input); }} className="mt-4 flex gap-2">
        <textarea
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void ask(input); } }}
          rows={2}
          placeholder="Type here… paste emails, name a template, say “send”. Enter to send, Shift+Enter for a new line."
          className="flex-1 rounded-xl border border-slate-300 px-3 py-2.5 focus:border-blue-500 focus:outline-none"
        />
        <button disabled={busy || !input.trim()} className="rounded-xl bg-blue-700 px-5 font-semibold text-white hover:bg-blue-800 disabled:opacity-50">Send</button>
      </form>
    </div>
  );
}
