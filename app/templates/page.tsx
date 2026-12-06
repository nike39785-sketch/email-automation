"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { renderTemplate } from "@/lib/email";
import { htmlToPlainText, plainTextToHtml } from "@/lib/plain-text";
import { Card, Notice, inputClass, primaryButton, readJson, secondaryButton } from "@/components/ui";

type Template = {
  id: string;
  name: string;
  category: string;
  subject: string;
  html_body: string;
  text_body: string;
  active: boolean;
};

type Form = { name: string; subject: string; body: string; htmlMode: boolean; category: string };

const blankForm = (): Form => ({ name: "", subject: "", body: "", htmlMode: false, category: "General" });
const sample = { first_name: "Ali", last_name: "Khan", email: "ali@example.com", company: "Example Co" };
const variables = ["first_name", "last_name", "email", "company"];

/** Templates written in the simple editor only contain <p> and <br>; open those in simple mode. */
function toForm(template: Template): Form {
  const onlySimpleTags = !/<(?!\/?(p|br)\b)[a-z]/i.test(template.html_body);
  return onlySimpleTags
    ? { name: template.name, subject: template.subject, body: template.text_body || htmlToPlainText(template.html_body), htmlMode: false, category: template.category }
    : { name: template.name, subject: template.subject, body: template.html_body, htmlMode: true, category: template.category };
}

export default function TemplatesPage() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(blankForm());
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const [lastFocused, setLastFocused] = useState<"subject" | "body">("body");

  const loadTemplates = useCallback(async () => {
    try {
      const result = await readJson(await fetch("/api/data/templates?limit=100"));
      setTemplates(result.data);
      return result.data as Template[];
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load templates.");
      return [];
    }
  }, []);

  useEffect(() => { void loadTemplates(); }, [loadTemplates]);

  const html = form.htmlMode ? form.body : plainTextToHtml(form.body);
  const previewHtml = useMemo(() => renderTemplate(html, sample), [html]);
  const previewSubject = useMemo(() => renderTemplate(form.subject, sample), [form.subject]);

  function select(template: Template) {
    setSelectedId(template.id);
    setForm(toForm(template));
    setMessage("");
    setError("");
  }

  function startNew() {
    setSelectedId(null);
    setForm(blankForm());
    setMessage("");
    setError("");
  }

  function insertVariable(name: string) {
    const token = `{{${name}}}`;
    const target = lastFocused === "subject" ? subjectRef.current : bodyRef.current;
    const field = lastFocused === "subject" ? "subject" : "body";
    const current = form[field];
    const start = target?.selectionStart ?? current.length;
    const end = target?.selectionEnd ?? current.length;
    setForm({ ...form, [field]: `${current.slice(0, start)}${token}${current.slice(end)}` });
    requestAnimationFrame(() => {
      target?.focus();
      target?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  function switchMode() {
    setForm(form.htmlMode
      ? { ...form, htmlMode: false, body: htmlToPlainText(form.body) }
      : { ...form, htmlMode: true, body: plainTextToHtml(form.body) });
  }

  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    const values = {
      name: form.name.trim(),
      subject: form.subject.trim(),
      category: form.category || "General",
      html_body: html,
      text_body: form.htmlMode ? htmlToPlainText(form.body) : form.body,
      active: true,
    };
    try {
      const result = await readJson(await fetch("/api/data/templates", {
        method: selectedId ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(selectedId ? { id: selectedId, values } : values),
      }));
      setSelectedId(result.data.id);
      await loadTemplates();
      setMessage("Template saved. You can now send it to a group.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save template.");
    } finally {
      setBusy(false);
    }
  }

  async function duplicate() {
    if (!selectedId) return;
    setBusy(true);
    try {
      const result = await readJson(await fetch("/api/data/templates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: `${form.name} (copy)`, subject: form.subject, category: form.category, html_body: html, text_body: form.htmlMode ? htmlToPlainText(form.body) : form.body, active: true }),
      }));
      await loadTemplates();
      select(result.data);
      setMessage("Copy created.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not copy template.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!selectedId || !window.confirm("Delete this template? Emails already sent keep their own copy.")) return;
    try {
      await readJson(await fetch(`/api/data/templates?id=${selectedId}`, { method: "DELETE" }));
      startNew();
      await loadTemplates();
      setMessage("Template deleted.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete template.");
    }
  }

  const isTransactional = ["transactional", "notification"].includes(form.category.toLowerCase());

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Templates</h2>
          <p className="mt-1 text-sm text-slate-600">Step 2 — Save the email once (name, subject, message) and reuse it for any group.</p>
        </div>
        <button onClick={startNew} className={primaryButton}>New template</button>
      </div>
      {message && <Notice kind="ok">{message}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}

      <div className="grid gap-6 xl:grid-cols-[300px_1fr]">
        <Card>
          <h3 className="font-semibold text-slate-900">Saved templates</h3>
          <div className="mt-3 space-y-2">
            {templates.map((template) => (
              <button key={template.id} onClick={() => select(template)} className={`w-full rounded-xl border p-3 text-left ${selectedId === template.id ? "border-blue-300 bg-blue-50" : "border-slate-200 hover:bg-slate-50"}`}>
                <div className="font-medium text-slate-900">{template.name}</div>
                <div className="mt-0.5 truncate text-xs text-slate-500">{template.subject}</div>
              </button>
            ))}
            {templates.length === 0 && <p className="py-6 text-center text-sm text-slate-500">No templates yet.</p>}
          </div>
        </Card>

        <div className="grid gap-6 2xl:grid-cols-2">
          <Card>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-900">{selectedId ? "Edit template" : "New template"}</h3>
              {selectedId && (
                <div className="flex gap-2">
                  <button onClick={duplicate} disabled={busy} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-700">Copy</button>
                  <button onClick={remove} disabled={busy} className="rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-700">Delete</button>
                </div>
              )}
            </div>
            <label className="mt-4 block">
              <span className="mb-1.5 block text-sm font-medium text-slate-700">Template name (only you see this)</span>
              <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} maxLength={120} placeholder="e.g. Eid offer" className={inputClass} />
            </label>
            <label className="mt-4 block">
              <span className="mb-1.5 block text-sm font-medium text-slate-700">Subject</span>
              <input ref={subjectRef} onFocus={() => setLastFocused("subject")} value={form.subject} onChange={(event) => setForm({ ...form, subject: event.target.value })} maxLength={500} placeholder="e.g. {{first_name}}, a special offer for you" className={inputClass} />
            </label>
            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-sm font-medium text-slate-700">Message</span>
                <button type="button" onClick={switchMode} className="text-xs text-blue-700 hover:underline">{form.htmlMode ? "Switch to simple text" : "Switch to HTML"}</button>
              </div>
              <textarea ref={bodyRef} onFocus={() => setLastFocused("body")} value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} rows={14} placeholder={"Hi {{first_name}},\n\nWrite your message here.\n\nThanks"} className={`${inputClass} ${form.htmlMode ? "font-mono text-sm" : ""}`} />
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-500">Insert:</span>
                {variables.map((name) => (
                  <button key={name} type="button" onClick={() => insertVariable(name)} className="rounded-lg border border-slate-200 px-2 py-1 text-slate-700 hover:bg-slate-50">{`{{${name}}}`}</button>
                ))}
              </div>
            </div>
            {isTransactional && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-800">This template is marked “{form.category}”. Group sends and automations need a normal template; save a copy to use it there.</p>}
            <div className="mt-5 flex gap-2">
              <button onClick={save} disabled={busy || !form.name.trim() || !form.subject.trim() || !form.body.trim()} className={primaryButton}>{busy ? "Saving…" : "Save template"}</button>
              {selectedId && <a href={`/send?template=${selectedId}`} className={secondaryButton}>Send to a group</a>}
            </div>
          </Card>

          <Card>
            <h3 className="font-semibold text-slate-900">Preview</h3>
            <p className="mt-1 text-xs text-slate-500">Shown with sample values. Each person sees their own name.</p>
            <div className="mt-4 rounded-xl border border-slate-200">
              <div className="border-b border-slate-200 px-4 py-3 font-semibold text-slate-900">{previewSubject || "(no subject)"}</div>
              <iframe title="Email preview" sandbox="" srcDoc={`<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1e293b">${previewHtml}</div>`} className="h-96 w-full rounded-b-xl bg-white" />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
