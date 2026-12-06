"use client";

import { useEffect, useMemo, useState } from "react";
import { parseCsvContacts } from "@/lib/email";

type Contact = {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  phone: string | null;
  tags: string[];
  consent_status: string;
  consent_source: string | null;
  consent_at: string | null;
  consent_evidence: string | null;
  consent_withdrawn_at: string | null;
  status: string;
};

const emptyForm = { email: "", first_name: "", last_name: "", company: "", phone: "", tags: "", consent_source: "", consent_evidence: "" };

export default function RecipientsPage() {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [csvInput, setCsvInput] = useState("");
  const [search, setSearch] = useState("");
  const [consentVerified, setConsentVerified] = useState(false);
  const [confirmImport, setConfirmImport] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function loadContacts() {
    setLoading(true);
    try {
      const response = await fetch(`/api/data/contacts?limit=100&search=${encodeURIComponent(search)}`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load contacts.");
      setContacts(result.data);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load contacts.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadContacts(); }, [search]);

  const activeCount = useMemo(() => contacts.filter((contact) => contact.status === "active").length, [contacts]);
  const csvPreview = useMemo(() => parseCsvContacts(csvInput), [csvInput]);

  async function saveContact() {
    setBusy(true);
    setError("");
    setMessage("");
    const body = {
      email: form.email.trim().toLowerCase(),
      first_name: form.first_name,
      last_name: form.last_name,
      company: form.company,
      phone: form.phone,
      tags: form.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
    };
    if (consentVerified && (!form.consent_source.trim() || !form.consent_evidence.trim())) {
      setBusy(false);
      setError("Record both the consent source and an evidence/reference before granting consent.");
      return;
    }
    try {
      const response = await fetch("/api/data/contacts", {
        method: editingId ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(editingId ? {
          id: editingId,
          values: {
            email: body.email,
            first_name: body.first_name,
            last_name: body.last_name,
            company: body.company,
            phone: body.phone,
            tags: body.tags,
          },
        } : body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save contact.");
      if (consentVerified) {
        const consentResponse = await fetch(`/api/contacts/${result.data.id}/consent`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "granted",
            consent_source: form.consent_source.trim(),
            evidence: form.consent_evidence.trim(),
          }),
        });
        const consentResult = await consentResponse.json();
        if (!consentResponse.ok) throw new Error(consentResult.error || "Contact saved but consent could not be recorded.");
      }
      setMessage(editingId ? "Contact updated." : "Contact added. Marketing consent remains pending unless recorded above.");
      setForm(emptyForm);
      setConsentVerified(false);
      setEditingId(null);
      await loadContacts();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save contact.");
    } finally {
      setBusy(false);
    }
  }

  function editContact(contact: Contact) {
    setEditingId(contact.id);
    setForm({
      email: contact.email,
      first_name: contact.first_name || "",
      last_name: contact.last_name || "",
      company: contact.company || "",
      phone: contact.phone || "",
      tags: contact.tags.join(", "),
      consent_source: contact.consent_source || "",
      consent_evidence: contact.consent_evidence || "",
    });
    setConsentVerified(false);
  }

  async function withdrawConsent(contact: Contact) {
    const evidence = window.prompt("Enter the withdrawal request source or reference (required):");
    if (!evidence?.trim()) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/contacts/${contact.id}/consent`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "withdrawn",
          consent_source: "recipient_withdrawal",
          evidence: evidence.trim(),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not record consent withdrawal.");
      setMessage(result.message);
      await loadContacts();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not record consent withdrawal.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteContact(contactId: string) {
    if (!window.confirm("Archive this contact? It will no longer be eligible for campaigns.")) return;
    const response = await fetch(`/api/data/contacts?id=${contactId}`, { method: "DELETE" });
    const result = await response.json();
    if (!response.ok) {
      setError(result.error || "Could not archive contact.");
      return;
    }
    setMessage("Contact archived.");
    await loadContacts();
  }

  async function importCsv() {
    if (!confirmImport) {
      setError("Confirm that the addresses were collected appropriately. Imported contacts will remain pending consent.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/contacts/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contacts: csvPreview.valid }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not import contacts.");
      setConfirmImport(false);
      setMessage(`Imported ${result.imported} contact(s); ${result.skippedDuplicates} duplicate(s) skipped. Imported addresses remain pending consent. ${csvPreview.invalid.length} invalid row(s) were not imported.`);
      await loadContacts();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not import contacts.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="mb-6 flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Recipients</h2>
          <p className="text-sm text-slate-600">Manage saved contacts, imports, and consent records.</p>
        </div>
        <div className="rounded-full bg-blue-50 px-3 py-1 text-sm font-medium text-blue-700">{activeCount} active contacts on this page</div>
      </div>
      {message && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      <div className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold text-slate-900">{editingId ? "Edit contact" : "Add individual contact"}</h3>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <input type="email" required value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="Email" className="rounded-xl border border-slate-300 px-3 py-2.5" />
            <input value={form.company} onChange={(event) => setForm({ ...form, company: event.target.value })} placeholder="Company" className="rounded-xl border border-slate-300 px-3 py-2.5" />
            <input value={form.first_name} onChange={(event) => setForm({ ...form, first_name: event.target.value })} placeholder="First name" className="rounded-xl border border-slate-300 px-3 py-2.5" />
            <input value={form.last_name} onChange={(event) => setForm({ ...form, last_name: event.target.value })} placeholder="Last name" className="rounded-xl border border-slate-300 px-3 py-2.5" />
            <input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder="Phone (optional)" className="rounded-xl border border-slate-300 px-3 py-2.5" />
            <input value={form.tags} onChange={(event) => setForm({ ...form, tags: event.target.value })} placeholder="Tags (comma separated)" className="rounded-xl border border-slate-300 px-3 py-2.5" />
          </div>
          <label className="mt-4 flex items-start gap-2 text-sm text-slate-600">
            <input type="checkbox" checked={consentVerified} onChange={(event) => setConsentVerified(event.target.checked)} />
            I have recorded affirmative marketing consent for this contact.
          </label>
          {consentVerified && <div className="mt-3 grid gap-3">
            <label className="block text-sm text-slate-700">Consent source (signup form, double opt-in, or documented offline source)
              <input value={form.consent_source} onChange={(event) => setForm({ ...form, consent_source: event.target.value })} maxLength={120} placeholder="e.g. Website signup form" className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5" />
            </label>
            <label className="block text-sm text-slate-700">Evidence/reference (required)
              <input value={form.consent_evidence} onChange={(event) => setForm({ ...form, consent_evidence: event.target.value })} maxLength={1000} placeholder="Form submission ID, opt-in record, or evidence location" className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5" />
            </label>
          </div>}
          <p className="mt-2 text-xs text-slate-500">Do not grant consent based only on contact entry, an import, or an unverified claim. Consent is timestamped and audited.</p>
          <div className="mt-4 flex gap-3">
            <button disabled={busy} onClick={saveContact} className="rounded-xl bg-blue-700 px-4 py-2.5 font-semibold text-white disabled:opacity-50">{busy ? "Saving..." : editingId ? "Save changes" : "Add contact"}</button>
            {editingId && <button onClick={() => { setEditingId(null); setForm(emptyForm); }} className="rounded-xl border border-slate-300 px-4 py-2.5 font-medium text-slate-700">Cancel edit</button>}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold text-slate-900">CSV import</h3>
          <input type="file" accept=".csv,text/csv" className="mt-4 block w-full text-sm" onChange={async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            if (file.size > 5 * 1024 * 1024) {
              setError("CSV file exceeds the 5 MB limit.");
              return;
            }
            setCsvInput(await file.text());
            setError("");
          }} />
          <textarea value={csvInput} onChange={(event) => setCsvInput(event.target.value)} rows={7} placeholder="Upload a CSV or paste rows with an email column" className="mt-4 w-full rounded-xl border border-slate-300 p-3" />
          <div className="mt-3 flex items-center justify-between text-sm text-slate-600">
            <span>{csvPreview.valid.length} valid unique emails</span><span>{csvPreview.invalid.length} invalid</span>
          </div>
          <label className="mt-3 flex items-start gap-2 text-sm text-slate-600">
            <input type="checkbox" checked={confirmImport} onChange={(event) => setConfirmImport(event.target.checked)} />
            I confirm these addresses were collected appropriately. Imported contacts remain pending consent.
          </label>
          <button disabled={busy || csvPreview.valid.length === 0} onClick={importCsv} className="mt-4 w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 font-semibold text-slate-700 disabled:opacity-50">{busy ? "Importing..." : "Import valid contacts"}</button>
        </div>
      </div>

      <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-lg font-semibold text-slate-900">Recipient directory</h3>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search email" className="rounded-xl border border-slate-300 px-3 py-2" />
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-slate-600"><tr>
              <th className="px-3 py-2">Email</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Company</th><th className="px-3 py-2">Consent / evidence</th><th className="px-3 py-2">Actions</th>
            </tr></thead>
            <tbody>
              {!loading && contacts.length === 0 && <tr><td className="px-3 py-8 text-center text-slate-500" colSpan={5}>No contacts found for this workspace.</td></tr>}
              {contacts.map((contact) => (
                <tr key={contact.id} className="border-t border-slate-200">
                  <td className="px-3 py-3 font-medium text-slate-900">{contact.email}</td>
                  <td className="px-3 py-3">{contact.first_name} {contact.last_name}</td>
                  <td className="px-3 py-3">{contact.company}</td>
                  <td className="px-3 py-3">
                    <span className="capitalize">{contact.consent_status}{contact.consent_withdrawn_at ? " (withdrawn)" : ""}</span>
                    {contact.consent_at && <div className="text-xs text-slate-500">{new Date(contact.consent_at).toLocaleString()}</div>}
                    {contact.consent_source && <div className="text-xs text-slate-500">Source: {contact.consent_source}</div>}
                    {contact.consent_evidence && <div className="max-w-56 truncate text-xs text-slate-500" title={contact.consent_evidence}>Evidence: {contact.consent_evidence}</div>}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex gap-2">
                      <button onClick={() => editContact(contact)} className="text-blue-700">Edit</button>
                      {contact.consent_status === "explicit" && <button disabled={busy} onClick={() => { void withdrawConsent(contact); }} className="text-amber-700 disabled:opacity-50">Withdraw consent</button>}
                      <button onClick={() => deleteContact(contact.id)} className="text-red-700">Archive</button>
                    </div>
                  </td>
                </tr>
              ))}
              {loading && <tr><td className="px-3 py-8 text-center text-slate-500" colSpan={5}>Loading contacts...</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
