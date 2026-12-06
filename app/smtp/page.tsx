"use client";

import { useEffect, useState } from "react";
import { isValidEmail } from "@/lib/email";

type SmtpView = {
  id: string;
  host: string;
  port: number;
  username: string;
  sender_name: string;
  sender_email: string;
  reply_to_email: string | null;
  enabled: boolean;
  last_tested_at: string | null;
  last_test_ok: boolean | null;
  last_test_error: string | null;
  source?: "workspace" | "environment";
};

export default function SmtpPage() {
  const [form, setForm] = useState({ username: "", password: "", senderName: "", senderEmail: "", replyToEmail: "", enabled: true, testRecipient: "" });
  const [configuration, setConfiguration] = useState<SmtpView | null>(null);
  const [limits, setLimits] = useState<{ daily_limit: number; hourly_limit: number; per_minute_limit: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const hasConnectionConfiguration = Boolean(
    (form.username.trim() || configuration?.username)
    && (configuration?.source === "workspace" || configuration?.source === "environment" || form.password),
  );

  async function load() {
    try {
      const [smtpResponse, limitsResponse] = await Promise.all([fetch("/api/smtp"), fetch("/api/settings/limits")]);
      const [smtp, limitData] = await Promise.all([smtpResponse.json(), limitsResponse.json()]);
      if (!smtpResponse.ok) throw new Error(smtp.error || "Could not load SMTP settings.");
      setConfiguration(smtp.data);
      setLimits(limitData.data || null);
      if (smtp.data) setForm((current) => ({
        ...current,
        username: smtp.data.username,
        senderName: smtp.data.sender_name,
        senderEmail: smtp.data.sender_email,
        replyToEmail: smtp.data.reply_to_email || "",
        enabled: smtp.data.enabled,
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load SMTP settings.");
    }
  }

  useEffect(() => { void load(); }, []);

  async function save() {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/smtp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          username: form.username,
          password: form.password,
          senderName: form.senderName,
          senderEmail: form.senderEmail,
          replyToEmail: form.replyToEmail || undefined,
          enabled: form.enabled,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save SMTP configuration.");
      setForm({ ...form, password: "" });
      setMessage(result.connectionOk
        ? "SMTP settings saved, credentials encrypted, and connection verified."
        : "SMTP settings were saved securely, but the connection check failed. Sending has been disabled until valid credentials are verified.");
      if (!result.connectionOk) setError(result.message || "SMTP connection verification failed.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save SMTP configuration.");
    } finally {
      setBusy(false);
    }
  }

  async function testConnection() {
    const recipient = form.testRecipient.trim();
    if (recipient && !isValidEmail(recipient)) {
      setMessage("");
      setError("Enter a valid test recipient email address, or leave the field empty to check the connection only.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/smtp/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(recipient ? { testRecipient: recipient } : {}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "SMTP test failed.");
      setMessage(result.message);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "SMTP test failed.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("Disconnect Brevo SMTP for this workspace? Queued jobs will remain queued.")) return;
    const response = await fetch("/api/smtp", { method: "DELETE" });
    const result = await response.json();
    if (!response.ok) setError(result.error || "Could not disconnect SMTP.");
    else {
      setConfiguration(null);
      setForm({ username: "", password: "", senderName: "", senderEmail: "", replyToEmail: "", enabled: false, testRecipient: "" });
      setMessage("SMTP account disconnected. Queued messages were preserved.");
    }
  }

  return (
    <div>
      <div className="mb-6"><h2 className="text-2xl font-bold text-slate-900">SMTP configuration</h2><p className="text-sm text-slate-600">Brevo STARTTLS on port 587. SMTP keys are encrypted at rest and never returned to the browser.</p></div>
      {message && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold">Brevo SMTP settings</h3>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <label className="block"><span className="mb-2 block text-sm font-medium">SMTP host</span><input disabled value="smtp-relay.brevo.com" className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5" /></label>
            <label className="block"><span className="mb-2 block text-sm font-medium">Port / encryption</span><input disabled value="587 · STARTTLS" className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5" /></label>
            <label className="block md:col-span-2"><span className="mb-2 block text-sm font-medium">SMTP username</span><input value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
            <label className="block md:col-span-2"><span className="mb-2 block text-sm font-medium">SMTP key</span><input type="password" autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder={configuration?.source === "workspace" ? "Leave blank to keep saved key" : "Leave blank to use BREVO_SMTP_KEY from server environment"} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
            <label className="block"><span className="mb-2 block text-sm font-medium">Sender name</span><input value={form.senderName} onChange={(event) => setForm({ ...form, senderName: event.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
            <label className="block"><span className="mb-2 block text-sm font-medium">Verified sender email</span><input type="email" value={form.senderEmail} onChange={(event) => setForm({ ...form, senderEmail: event.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
            <label className="block md:col-span-2"><span className="mb-2 block text-sm font-medium">Reply-to</span><input type="email" value={form.replyToEmail} onChange={(event) => setForm({ ...form, replyToEmail: event.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
            <label className="flex items-center gap-2 text-sm text-slate-700 md:col-span-2"><input type="checkbox" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} />SMTP account enabled for sending</label>
            <label className="block md:col-span-2"><span className="mb-2 block text-sm font-medium">Optional test recipient</span><input type="email" value={form.testRecipient} onChange={(event) => setForm({ ...form, testRecipient: event.target.value })} placeholder="Leave empty for connection verification only" className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
          </div>
          <div className="mt-5 flex flex-wrap gap-3">
            <button disabled={busy} onClick={save} className="rounded-xl bg-blue-700 px-4 py-2.5 font-semibold text-white disabled:opacity-50">{busy ? "Working..." : "Save SMTP settings"}</button>
            <button disabled={busy || !hasConnectionConfiguration} onClick={testConnection} className="rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 font-semibold text-slate-700 disabled:opacity-50">Check connection / send optional test</button>
            {configuration && <button onClick={disconnect} className="rounded-xl border border-red-200 px-4 py-2.5 font-semibold text-red-700">Disconnect</button>}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold">Connection health and limits</h3>
          <div className={`mt-4 rounded-xl border p-4 text-sm ${configuration?.last_test_ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : configuration?.last_tested_at ? "border-red-200 bg-red-50 text-red-800" : "border-slate-200 bg-slate-50 text-slate-600"}`}>
            {configuration?.last_test_ok
              ? `Connected${configuration.enabled ? " · sending enabled" : " · sending disabled"}${configuration.last_tested_at ? ` · checked ${new Date(configuration.last_tested_at).toLocaleString()}` : ""}.`
              : configuration?.last_tested_at
                ? `Connection failed${configuration.last_test_error ? `: ${configuration.last_test_error}` : ""}`
                      : configuration?.source === "environment" && configuration.enabled
                        ? "SMTP credentials are available from the server environment; run a connection check to verify them."
                      : "SMTP connection has not been tested yet."}
          </div>
          <div className="mt-5 space-y-3 text-sm text-slate-600">
            <div className="flex justify-between rounded-xl border border-slate-200 p-3"><span>Daily application limit</span><span>{limits?.daily_limit ?? "—"}</span></div>
            <div className="flex justify-between rounded-xl border border-slate-200 p-3"><span>Hourly application limit</span><span>{limits?.hourly_limit ?? "—"}</span></div>
            <div className="flex justify-between rounded-xl border border-slate-200 p-3"><span>Per-minute application limit</span><span>{limits?.per_minute_limit ?? "—"}</span></div>
            <p className="text-xs text-slate-500">Application limits do not override the provider account quota.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
