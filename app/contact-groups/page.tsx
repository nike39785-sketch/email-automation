"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { parseCsvContacts, parseEmails } from "@/lib/email";
import { Card, Notice, inputClass, memberStates, primaryButton, readJson, secondaryButton } from "@/components/ui";

type Group = { id: string; name: string; description: string | null; member_count: number };
type Member = { id: string; email: string; first_name: string | null; last_name: string | null; joined_at: string; state: string };
type Summary = { total: number; ready: number; no_permission: number; unsubscribed: number; suppressed: number; archived: number };
type Entry = { email: string; first_name?: string; last_name?: string; company?: string };

const PAGE_SIZE = 50;
const BATCH_SIZE = 1000;

/** Accepts a plain list ("a@x.com, b@y.com" or one per line) or a CSV with an "email" header. */
function parsePastedEmails(text: string): { entries: Entry[]; invalid: string[] } {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim()) || "";
  if (/(^|,)\s*"?e-?mail(_address)?"?\s*(,|$)/i.test(firstLine)) {
    const { valid, invalid } = parseCsvContacts(text);
    return { entries: valid, invalid };
  }
  const { valid, invalid } = parseEmails(text);
  return { entries: valid.map((email) => ({ email })), invalid };
}

export default function GroupsPage() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [newGroupName, setNewGroupName] = useState("");
  const [creating, setCreating] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [memberTotal, setMemberTotal] = useState(0);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [pasted, setPasted] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const selectedGroup = groups.find((group) => group.id === selectedId);
  const parsed = useMemo(() => parsePastedEmails(pasted), [pasted]);

  const loadGroups = useCallback(async () => {
    try {
      const result = await readJson(await fetch("/api/contact-groups"));
      setGroups(result.data);
      setSelectedId((current) => current || result.data[0]?.id || "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load groups.");
    }
  }, []);

  const loadMembers = useCallback(async () => {
    if (!selectedId) {
      setMembers([]);
      setSummary(null);
      return;
    }
    try {
      const query = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE), search });
      const result = await readJson(await fetch(`/api/contact-groups/${selectedId}/members?${query}`));
      setMembers(result.data);
      setMemberTotal(result.total);
      setSummary(result.summary);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load group members.");
    }
  }, [selectedId, page, search]);

  useEffect(() => { void loadGroups(); }, [loadGroups]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void loadMembers(); }, 250);
    return () => window.clearTimeout(timer);
  }, [loadMembers]);

  function selectGroup(id: string) {
    setCreating(false);
    setSelectedId(id);
    setPage(0);
    setSearch("");
    setMessage("");
    setError("");
  }

  function openCreateForm() {
    setCreating(true);
    setSelectedId("");
    setNewGroupName("");
    setPasted("");
    setConfirmed(false);
    setMessage("");
    setError("");
  }

  async function createGroup() {
    const name = newGroupName.trim();
    if (!name) {
      setError("Enter a group name, for example “Customers”.");
      return;
    }
    if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(name)) {
      setError("The group name cannot be an email. Write a name like “Customers” and paste the emails in the big box below.");
      return;
    }
    if (parsed.entries.length > 0 && !confirmed) {
      setError("Tick the confirmation box before adding emails.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await readJson(await fetch("/api/contact-groups", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, entries: parsed.entries, permission_confirmed: confirmed }),
      }));
      const summary = result.data.summary;
      setCreating(false);
      setNewGroupName("");
      setPasted("");
      setConfirmed(false);
      await loadGroups();
      selectGroup(result.data.group.id);
      setMessage(summary
        ? `Group “${name}” created with ${summary.added} email${summary.added === 1 ? "" : "s"}.${summary.skipped_unsubscribed + summary.skipped_suppressed > 0 ? ` ${summary.skipped_unsubscribed + summary.skipped_suppressed} of them unsubscribed or bounced earlier and will be skipped.` : ""} You can now send a template to it.`
        : `Group “${name}” created. Paste emails below to add people.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create group.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteGroup() {
    if (!selectedGroup || !window.confirm(`Delete group "${selectedGroup.name}"? The contacts themselves are kept.`)) return;
    setBusy(true);
    setError("");
    try {
      await readJson(await fetch(`/api/data/groups?id=${encodeURIComponent(selectedGroup.id)}`, { method: "DELETE" }));
      setSelectedId("");
      await loadGroups();
      setMessage("Group deleted.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete group.");
    } finally {
      setBusy(false);
    }
  }

  async function addEmails() {
    if (!selectedId || parsed.entries.length === 0 || !confirmed) return;
    setBusy(true);
    setError("");
    setMessage("");
    const totals = { added: 0, already_in_group: 0, skipped_unsubscribed: 0, skipped_suppressed: 0 };
    try {
      for (let index = 0; index < parsed.entries.length; index += BATCH_SIZE) {
        setMessage(`Adding… ${Math.min(index + BATCH_SIZE, parsed.entries.length)} / ${parsed.entries.length}`);
        const result = await readJson(await fetch(`/api/contact-groups/${selectedId}/emails`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ entries: parsed.entries.slice(index, index + BATCH_SIZE), permission_confirmed: true }),
        }));
        totals.added += result.data.added;
        totals.already_in_group += result.data.already_in_group;
        totals.skipped_unsubscribed += result.data.skipped_unsubscribed;
        totals.skipped_suppressed += result.data.skipped_suppressed;
      }
      const notes = [
        `${totals.added} added`,
        totals.already_in_group ? `${totals.already_in_group} were already in the group` : "",
        totals.skipped_unsubscribed ? `${totals.skipped_unsubscribed} had unsubscribed earlier and will not be emailed` : "",
        totals.skipped_suppressed ? `${totals.skipped_suppressed} are blocked (bounced or complained) and will not be emailed` : "",
        parsed.invalid.length ? `${parsed.invalid.length} invalid addresses ignored` : "",
      ].filter(Boolean);
      setMessage(`Done: ${notes.join(", ")}.`);
      setPasted("");
      setConfirmed(false);
      await Promise.all([loadGroups(), loadMembers()]);
    } catch (reason) {
      setMessage("");
      setError(reason instanceof Error ? reason.message : "Could not add emails.");
    } finally {
      setBusy(false);
    }
  }

  async function removeMember(member: Member) {
    if (!window.confirm(`Remove ${member.email} from this group?`)) return;
    try {
      await readJson(await fetch(`/api/contact-groups/${selectedId}/members`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contact_id: member.id }),
      }));
      await Promise.all([loadGroups(), loadMembers()]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not remove member.");
    }
  }

  const pageCount = Math.max(1, Math.ceil(memberTotal / PAGE_SIZE));

  return (
    <div>
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-slate-900">Groups</h2>
        <p className="mt-1 text-sm text-slate-600">Step 1 — Make a group and paste the emails of the people you want to email.</p>
      </div>
      {message && <Notice kind="ok">{message}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}

      <div className="grid gap-6 xl:grid-cols-[320px_1fr]">
        <Card>
          <h3 className="font-semibold text-slate-900">Your groups</h3>
          <button onClick={openCreateForm} className={`${primaryButton} mt-3 w-full`}>+ New group</button>
          <div className="mt-4 space-y-2">
            {groups.map((group) => (
              <button key={group.id} onClick={() => selectGroup(group.id)} className={`flex w-full items-center justify-between rounded-xl border p-3 text-left ${selectedId === group.id ? "border-blue-300 bg-blue-50" : "border-slate-200 hover:bg-slate-50"}`}>
                <span className="font-medium text-slate-900">{group.name}</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{group.member_count}</span>
              </button>
            ))}
            {groups.length === 0 && <p className="py-6 text-center text-sm text-slate-500">No groups yet. Click “New group”.</p>}
          </div>
        </Card>

        {creating ? (
          <Card>
            <h3 className="text-xl font-bold text-slate-900">New group</h3>
            <label className="mt-4 block">
              <span className="mb-1.5 block text-sm font-medium text-slate-700">Group name</span>
              <input value={newGroupName} onChange={(event) => setNewGroupName(event.target.value)} maxLength={120} placeholder="e.g. Customers, Eid list, Leads December" className={inputClass} autoFocus />
            </label>
            <label className="mt-4 block">
              <span className="mb-1.5 block text-sm font-medium text-slate-700">Emails (as many as you want)</span>
              <textarea value={pasted} onChange={(event) => setPasted(event.target.value)} rows={10} placeholder={"ali@gmail.com\nsara@gmail.com\nahmed@gmail.com"} className={`${inputClass} font-mono text-sm`} />
            </label>
            <p className="mt-2 text-sm text-slate-600">
              {parsed.entries.length} valid email{parsed.entries.length === 1 ? "" : "s"} found
              {parsed.invalid.length > 0 && <span className="text-amber-800"> · {parsed.invalid.length} invalid will be ignored</span>}
              <span className="text-slate-400"> · separate with commas or new lines, or paste a CSV with an “email” column</span>
            </p>
            {parsed.entries.length > 0 && (
              <label className="mt-3 flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
                <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-0.5" />
                <span>I confirm these people agreed to receive emails from me (for example, they signed up, are customers, or asked to be contacted). This is saved as their permission record. Every email includes an unsubscribe link.</span>
              </label>
            )}
            <div className="mt-4 flex gap-2">
              <button onClick={createGroup} disabled={busy || !newGroupName.trim() || (parsed.entries.length > 0 && !confirmed)} className={primaryButton}>
                {busy ? "Creating…" : parsed.entries.length ? `Create group with ${parsed.entries.length} emails` : "Create empty group"}
              </button>
              <button onClick={() => setCreating(false)} disabled={busy} className={secondaryButton}>Cancel</button>
            </div>
          </Card>
        ) : selectedGroup ? (
          <div className="space-y-6">
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-xl font-bold text-slate-900">{selectedGroup.name}</h3>
                  {summary && (
                    <p className="mt-1 text-sm text-slate-600">
                      {summary.total} people · <span className="font-semibold text-emerald-700">{summary.ready} ready to receive email</span>
                      {summary.unsubscribed > 0 && ` · ${summary.unsubscribed} unsubscribed`}
                      {summary.suppressed > 0 && ` · ${summary.suppressed} blocked`}
                      {summary.no_permission > 0 && ` · ${summary.no_permission} without permission`}
                    </p>
                  )}
                </div>
                <div className="flex gap-2">
                  <Link href={`/send?group=${selectedGroup.id}`} className={primaryButton}>Send email to this group</Link>
                  <button onClick={deleteGroup} disabled={busy} className="rounded-xl border border-red-200 px-4 py-2.5 font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">Delete group</button>
                </div>
              </div>
            </Card>

            <Card>
              <h4 className="font-semibold text-slate-900">Add emails</h4>
              <p className="mt-1 text-sm text-slate-600">Paste emails separated by commas or new lines. You can also paste a CSV with columns like <code>email,first_name,last_name</code>.</p>
              <textarea value={pasted} onChange={(event) => setPasted(event.target.value)} rows={6} placeholder={"ali@example.com\nsara@example.com"} className={`${inputClass} mt-3 font-mono text-sm`} />
              <p className="mt-2 text-sm text-slate-600">
                {parsed.entries.length} valid email{parsed.entries.length === 1 ? "" : "s"} found
                {parsed.invalid.length > 0 && <span className="text-amber-800"> · {parsed.invalid.length} invalid will be ignored</span>}
              </p>
              <label className="mt-3 flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
                <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-0.5" />
                <span>I confirm these people agreed to receive emails from me (for example, they signed up, are customers, or asked to be contacted). This confirmation is saved as their permission record. Every email includes an unsubscribe link.</span>
              </label>
              <button onClick={addEmails} disabled={busy || !confirmed || parsed.entries.length === 0} className={`${primaryButton} mt-3`}>
                {busy ? "Adding…" : `Add ${parsed.entries.length || ""} to group`}
              </button>
            </Card>

            <Card>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h4 className="font-semibold text-slate-900">People in this group ({memberTotal})</h4>
                <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0); }} placeholder="Search" className="w-56 rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div className="mt-3 divide-y divide-slate-100">
                {members.map((member) => {
                  const state = memberStates[member.state] ?? memberStates.no_permission;
                  return (
                    <div key={member.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-slate-900">{member.email}</div>
                        <div className="text-xs text-slate-500">{[member.first_name, member.last_name].filter(Boolean).join(" ") || "—"}</div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${state.className}`}>{state.label}</span>
                        <button onClick={() => removeMember(member)} className="text-xs text-slate-500 hover:text-red-700">Remove</button>
                      </div>
                    </div>
                  );
                })}
                {members.length === 0 && <p className="py-6 text-center text-sm text-slate-500">No one here yet. Paste emails above.</p>}
              </div>
              {pageCount > 1 && (
                <div className="mt-3 flex items-center justify-end gap-2 text-sm">
                  <button onClick={() => setPage((value) => Math.max(0, value - 1))} disabled={page === 0} className={secondaryButton}>Previous</button>
                  <span className="text-slate-600">Page {page + 1} of {pageCount}</span>
                  <button onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))} disabled={page >= pageCount - 1} className={secondaryButton}>Next</button>
                </div>
              )}
            </Card>
          </div>
        ) : (
          <Card><p className="py-10 text-center text-slate-500">Click “New group” to create one, or select a group on the left.</p></Card>
        )}
      </div>
    </div>
  );
}
