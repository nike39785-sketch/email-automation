"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { HtmlEmailEditor } from "@/components/html-email-editor";
import { isValidEmail, parseEmails, renderTemplate } from "@/lib/email";

type Template = {
  id: string;
  name: string;
  category: string;
  subject: string;
  html_body: string;
  text_body: string;
  active: boolean;
};

type Contact = {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  consent_status: string;
  consent_source: string | null;
  consent_at: string | null;
  consent_evidence: string | null;
  consent_withdrawn_at: string | null;
  status: string;
};
type ContactGroup = { id: string; name: string; member_count: number };
type GroupMember = { contact_id: string; contact: Contact; suppression_reason: string | null };

type Eligibility = {
  email: string;
  status: "eligible" | "suppressed" | "invalid";
  reason: string;
  contact_id: string | null;
  name: string | null;
  consent_status: string | null;
  consent_source: string | null;
  consent_at: string | null;
  consent_evidence: string | null;
  has_documented_consent: boolean;
  suppression_reason: string | null;
};

type SmtpSettings = {
  enabled: boolean;
  sender_name: string;
  sender_email: string;
  last_test_ok: boolean | null;
  source: string;
} | null;

type RecipientResult = { email: string; status: string; error_message: string | null };
type SendJob = {
  id: string;
  name?: string;
  status: string;
  subject?: string;
  recipient_count?: number;
  recipient_status_counts?: Record<string, number>;
  recipients?: RecipientResult[];
};

const sample = { first_name: "Alex", last_name: "Nguyen", email: "alex@example.com", company: "Example Co" };

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character] || character);
}

export default function SendEmailPage() {
  const [recipients, setRecipients] = useState<string[]>([]);
  const [recipientInput, setRecipientInput] = useState("");
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactSearch, setContactSearch] = useState("");
  const [groups, setGroups] = useState<ContactGroup[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState("");
  const [groupMembers, setGroupMembers] = useState<GroupMember[]>([]);
  const [groupMemberSelection, setGroupMemberSelection] = useState<string[]>([]);
  const [groupMembersLoading, setGroupMembersLoading] = useState(false);
  const [eligibilityRefresh, setEligibilityRefresh] = useState(0);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [templateSearch, setTemplateSearch] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [category, setCategory] = useState("General");
  const [transactionalReference, setTransactionalReference] = useState("");
  const [eligibility, setEligibility] = useState<Eligibility[]>([]);
  const [eligibilityLoading, setEligibilityLoading] = useState(false);
  const [subject, setSubject] = useState("");
  const [bodyHtml, setBodyHtml] = useState("");
  const [bodyText, setBodyText] = useState("");
  const [smtp, setSmtp] = useState<SmtpSettings>(null);
  const [history, setHistory] = useState<SendJob[]>([]);
  const [activeJob, setActiveJob] = useState<SendJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const sendRequestRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const activeJobId = activeJob?.id;
  const activeJobStatus = activeJob?.status;

  async function loadHistory() {
    const response = await fetch("/api/send-email?limit=10");
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not load sending history.");
    setHistory(result.data);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/api/smtp").then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load SMTP status.");
        return result.data as SmtpSettings;
      }),
      fetch("/api/send-email?limit=10").then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load sending history.");
        return result.data as SendJob[];
      }),
      fetch("/api/contact-groups").then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load contact groups.");
        return result.data as ContactGroup[];
      }),
    ]).then(([smtpData, historyData, groupData]) => {
      if (!active) return;
      setSmtp(smtpData);
      setHistory(historyData);
      setGroups(groupData);
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : "Could not load email settings.");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/data/contacts?limit=100&search=${encodeURIComponent(contactSearch)}`);
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load saved contacts.");
        if (active) setContacts(result.data as Contact[]);
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load saved contacts.");
      }
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [contactSearch]);

  useEffect(() => {
    const refreshEligibility = () => {
      if (document.visibilityState === "visible") {
        setEligibilityRefresh((current) => current + 1);
      }
    };
    window.addEventListener("focus", refreshEligibility);
    document.addEventListener("visibilitychange", refreshEligibility);
    return () => {
      window.removeEventListener("focus", refreshEligibility);
      document.removeEventListener("visibilitychange", refreshEligibility);
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetch(`/api/data/templates?limit=100&search=${encodeURIComponent(templateSearch)}`)
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load templates.");
        if (active) setTemplates((result.data as Template[]).filter((template) => template.active));
      })
      .catch((reason) => {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load templates.");
      });
    return () => { active = false; };
  }, [templateSearch]);

  useEffect(() => {
    if (recipients.length === 0) {
      setEligibility([]);
      return;
    }
    let active = true;
    setEligibilityLoading(true);
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams();
      recipients.forEach((email) => params.append("email", email));
      params.set("category", category);
      if (templateId) params.set("templateId", templateId);
      if (transactionalReference.trim()) params.set("transactionalReference", transactionalReference.trim());
      try {
        const response = await fetch(`/api/send-email/eligibility?${params.toString()}`);
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not check recipient eligibility.");
        if (active) setEligibility(result.data as Eligibility[]);
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Could not check recipient eligibility.");
      } finally {
        if (active) setEligibilityLoading(false);
      }
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [category, recipients, templateId, transactionalReference, eligibilityRefresh]);

  useEffect(() => {
    if (!activeJobId || !activeJobStatus || ["sent", "partially_sent", "completed", "partially_completed", "all_suppressed", "failed", "cancelled"].includes(activeJobStatus)) return;
    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch(`/api/campaigns/${activeJobId}`);
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not refresh sending status.");
        if (!active) return;
        const statusCounts = (result.recipients as RecipientResult[]).reduce<Record<string, number>>((counts, recipient) => {
          counts[recipient.status] = (counts[recipient.status] ?? 0) + 1;
          return counts;
        }, {});
        const updated: SendJob = { ...result.data, recipients: result.recipients, recipient_status_counts: statusCounts };
        setActiveJob(updated);
        await loadHistory();
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Could not refresh sending status.");
      }
    };
    const timer = window.setInterval(() => { void refresh(); }, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [activeJobId, activeJobStatus]);

  const visibleTemplates = useMemo(() => templates.filter((template) =>
    `${template.name} ${template.category}`.toLowerCase().includes(templateSearch.trim().toLowerCase())
  ), [templateSearch, templates]);
  const previewSubject = useMemo(() => renderTemplate(subject, sample), [subject]);
  const previewHtml = useMemo(() => {
    if (bodyHtml.trim()) return renderTemplate(bodyHtml, sample);
    const previewText = renderTemplate(bodyText, sample);
    return `<pre style="white-space:pre-wrap;font:14px/1.5 sans-serif">${escapeHtml(previewText)}</pre>`;
  }, [bodyHtml, bodyText]);
  const smtpConnected = Boolean(smtp?.enabled && smtp.last_test_ok === true);
  const eligibilityByEmail = new Map(eligibility.map((item) => [item.email.toLowerCase(), item]));
  const eligibilityCounts = eligibility.reduce((counts, recipient) => {
    counts[recipient.status] += 1;
    return counts;
  }, { eligible: 0, suppressed: 0, invalid: 0 });
  const displayedEligibilityCounts = {
    ...eligibilityCounts,
    invalid: eligibilityCounts.invalid + Math.max(recipients.length - eligibility.length, 0),
  };
  const visibleContacts = contacts.filter((contact) =>
    `${contact.email} ${contact.first_name || ""} ${contact.last_name || ""}`.toLowerCase().includes(contactSearch.trim().toLowerCase())
  );
  const requiresMarketingConsent = !["transactional", "notification"].includes(category.toLowerCase());
  const eligibleGroupMemberCount = groupMembers.filter(({ contact, suppression_reason }) =>
    !suppression_reason
      && contact.status === "active"
      && (!requiresMarketingConsent
        ? Boolean(transactionalReference.trim())
        : contact.consent_status === "explicit" && Boolean(contact.consent_source?.trim())
          && Boolean(contact.consent_at) && !contact.consent_withdrawn_at)
  ).length;
  const suppressedGroupMemberCount = groupMembers.filter(({ contact, suppression_reason }) =>
    Boolean(suppression_reason)
      || (requiresMarketingConsent && (contact.consent_status !== "explicit"
        || !contact.consent_source?.trim() || !contact.consent_at || Boolean(contact.consent_withdrawn_at)))
  ).length;
  const hasInvalidRecipient = eligibility.some((item) => item.status === "invalid")
    || recipients.some((email) => !isValidEmail(email));

  function addRecipients() {
    setError("");
    const parsed = parseEmails(recipientInput);
    const normalized = [...parsed.valid, ...parsed.invalid].map((email) => email.trim().toLowerCase()).filter(Boolean);
    const next = Array.from(new Set([...recipients, ...normalized]));
    if (next.length > 5) {
      setError("A single send can include no more than 5 unique recipients.");
      return;
    }
    setRecipients(next);
    setRecipientInput("");
    if (parsed.invalid.length > 0) setError("Invalid addresses remain selected and visible. Remove or correct them before sending.");
  }

  function addContact(contact: Contact) {
    const next = Array.from(new Set([...recipients, contact.email.toLowerCase()]));
    if (next.length > 5) {
      setError("A single send can include no more than 5 unique recipients.");
      return;
    }
    setRecipients(next);
    setError("");
  }

  async function selectGroup(groupId: string) {
    setSelectedGroupId(groupId);
    setGroupMembers([]);
    setGroupMemberSelection([]);
    setError("");
    if (!groupId) return;
    setGroupMembersLoading(true);
    try {
      const response = await fetch(`/api/contact-groups/${groupId}/members?limit=200`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load group members.");
      type MemberRow = { id: string; email: string; first_name: string | null; last_name: string | null; joined_at: string; state: string };
      setGroupMembers((result.data as MemberRow[]).map((row) => ({
        contact_id: row.id,
        suppression_reason: row.state === "suppressed" ? "suppressed" : null,
        contact: {
          id: row.id,
          email: row.email,
          first_name: row.first_name,
          last_name: row.last_name,
          consent_status: row.state === "ready" ? "explicit" : row.state === "unsubscribed" ? "withdrawn" : "pending",
          consent_source: row.state === "ready" ? "recorded" : null,
          consent_at: row.state === "ready" ? row.joined_at : null,
          consent_evidence: null,
          consent_withdrawn_at: row.state === "unsubscribed" ? row.joined_at : null,
          status: row.state === "archived" ? "archived" : "active",
        },
      })));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load group members.");
    } finally {
      setGroupMembersLoading(false);
    }
  }

  function addSelectedGroupMembers() {
    const selectedEmails = groupMembers
      .filter((member) => groupMemberSelection.includes(member.contact_id))
      .map((member) => member.contact.email.toLowerCase());
    const next = Array.from(new Set([...recipients, ...selectedEmails]));
    if (next.length > 5) {
      setError("A single send can include no more than 5 unique recipients. Remove recipients or select fewer group members.");
      return;
    }
    setRecipients(next);
    setError("");
  }

  async function saveRecipientAsContact(email: string) {
    if (!isValidEmail(email)) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/data/contacts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.toLowerCase() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save this address as a contact.");
      setContacts((current) => [result.data as Contact, ...current.filter((contact) => contact.id !== result.data.id)]);
      setMessage("Contact saved with pending consent. Record genuine consent separately if the recipient has opted in.");
      setEligibilityRefresh((current) => current + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save this address as a contact.");
    } finally {
      setBusy(false);
    }
  }

  async function selectTemplate(id: string) {
    setTemplateId(id);
    setError("");
    if (!id) {
      setCategory("General");
      return;
    }
    try {
      const response = await fetch(`/api/email-templates/${id}`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load the latest template.");
      const template = result.data as Template;
      setSubject(template.subject);
      setBodyHtml(template.html_body);
      setBodyText(template.text_body);
      setCategory(template.category);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load the selected template.");
    }
  }

  async function sendEmail() {
    setError("");
    setMessage("");
    if (recipients.length === 0) {
      setError("Add at least one recipient.");
      return;
    }
    if (!recipients.every(isValidEmail)) {
      setError("Remove or correct invalid recipient addresses.");
      return;
    }
    if (!subject.trim()) {
      setError("Enter an email subject.");
      return;
    }
    if (!bodyHtml.trim() && !bodyText.trim()) {
      setError("Enter an email body.");
      return;
    }
    if (!smtpConnected) {
      setError("Connect and successfully test Brevo SMTP before sending.");
      return;
    }
    if (eligibilityLoading) {
      setError("Wait for the recipient eligibility check to finish.");
      return;
    }
    if (hasInvalidRecipient) {
      setError("Remove or correct every invalid recipient before sending.");
      return;
    }
    if (!requiresMarketingConsent && !transactionalReference.trim()) {
      setError("Transactional/notification messages require an existing transaction or service reference.");
      return;
    }
    if (eligibility.length !== recipients.length) {
      setError("Recipient eligibility has not finished loading. Try again in a moment.");
      return;
    }
    const confirmation = `${eligibilityCounts.eligible} eligible, ${eligibilityCounts.suppressed} suppressed, ${eligibilityCounts.invalid} invalid of ${recipients.length} total. ${requiresMarketingConsent ? "Marketing consent is required." : "Transactional reference will be audited."} Continue?`;
    if (!window.confirm(confirmation)) return;

    const requestPayload = {
      recipients,
      template_id: templateId || null,
      category,
      transactional_reference: transactionalReference.trim() || undefined,
      subject,
      body_html: bodyHtml,
      body_text: bodyText,
    };
    const fingerprint = JSON.stringify(requestPayload);
    if (!sendRequestRef.current || sendRequestRef.current.fingerprint !== fingerprint) {
      sendRequestRef.current = { fingerprint, key: crypto.randomUUID() };
    }

    setBusy(true);
    try {
      const response = await fetch("/api/send-email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...requestPayload,
          idempotency_key: sendRequestRef.current.key,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not queue email.");
      setActiveJob({
        ...result.data,
        subject,
        recipient_count: result.summary.total,
        recipient_status_counts: {
          queued: result.summary.queued,
          suppressed: result.summary.suppressed,
          failed: result.summary.failed,
        },
        recipients: result.recipients,
      });
      sendRequestRef.current = null;
      setMessage(result.message);
      await loadHistory();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not send email.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-slate-900">Send Email</h2>
        <p className="text-sm text-slate-600">Compose and queue private, individual emails using saved templates.</p>
      </div>
      {message && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-slate-900">SMTP sending status</h3>
            <p className="mt-1 text-sm text-slate-600">
              Sender: {smtp?.sender_name || "Not configured"}{smtp?.sender_email ? ` <${smtp.sender_email}>` : ""}
            </p>
          </div>
          <span className={`rounded-full px-3 py-1 text-sm font-medium ${smtpConnected ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
            {smtpConnected ? "Connected" : smtp?.enabled ? "Configured; connection test required" : "Not connected"}
          </span>
        </div>
        <p className="mt-2 text-xs text-slate-500">Each eligible recipient receives a separate message. SMTP acceptance is recorded separately from provider delivery events.</p>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <label htmlFor="recipient-input" className="mb-2 block text-sm font-medium text-slate-700">Recipients</label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="recipient-input"
                value={recipientInput}
                onChange={(event) => setRecipientInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addRecipients();
                  }
                }}
                placeholder="Add email addresses separated by commas, semicolons, or new lines"
                className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2.5"
              />
              <button type="button" onClick={addRecipients} className="rounded-xl border border-slate-300 px-4 py-2.5 font-medium text-slate-700 hover:bg-slate-50">Add</button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {recipients.map((email) => (
                <div key={email} className="w-full rounded-xl border border-slate-200 p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">{email}</span>
                    <button type="button" aria-label={`Remove ${email}`} onClick={() => setRecipients(recipients.filter((item) => item !== email))} className="font-bold text-slate-500">Remove</button>
                  </div>
                  {eligibilityByEmail.has(email) ? (
                    <div className={`mt-1 text-xs ${eligibilityByEmail.get(email)?.status === "eligible" ? "text-emerald-700" : "text-amber-800"}`}>
                      <span className="font-semibold capitalize">{eligibilityByEmail.get(email)?.status}</span>
                      {" — "}{eligibilityByEmail.get(email)?.reason}
                      <span className="block text-slate-600">
                        {eligibilityByEmail.get(email)?.contact_id
                          ? `Saved contact · consent ${eligibilityByEmail.get(email)?.consent_status || "not recorded"}`
                          : "Not saved as a contact"}
                      </span>
                      {eligibilityByEmail.get(email)?.consent_source && <span> · Consent source: {eligibilityByEmail.get(email)?.consent_source}</span>}
                      {eligibilityByEmail.get(email)?.consent_at && <span> · recorded {new Date(eligibilityByEmail.get(email)!.consent_at!).toLocaleDateString()}</span>}
                    </div>
                  ) : <div className="mt-1 text-xs text-slate-500">{eligibilityLoading ? "Checking eligibility…" : "Eligibility not available."}</div>}
                  {eligibilityByEmail.get(email)?.contact_id === null && isValidEmail(email) && (
                    <button type="button" disabled={busy} onClick={() => void saveRecipientAsContact(email)} className="mt-2 text-xs font-semibold text-blue-700 underline disabled:opacity-50">
                      Save as contact (consent remains pending)
                    </button>
                  )}
                </div>
              ))}
              <span className="self-center text-xs text-slate-500">{recipients.length} / 5 recipients</span>
            </div>
            <div className="mt-4 rounded-xl bg-slate-50 p-3">
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
                <span>Total: {recipients.length}</span>
                <span className="text-emerald-700">Eligible: {displayedEligibilityCounts.eligible}</span>
                <span className="text-amber-800">Suppressed: {displayedEligibilityCounts.suppressed}</span>
                <span className="text-red-700">Invalid: {displayedEligibilityCounts.invalid}</span>
              </div>
              {!requiresMarketingConsent && <p className="mt-2 text-xs text-amber-900">Transactional and notification messages require an active saved contact and a real existing transaction/service reference. This reference is audited; it does not bypass suppression.</p>}
              <p className="mt-2 text-xs text-slate-600">To record genuine opt-in or withdrawal, use <Link href="/recipients" className="font-semibold text-blue-700 underline">Contacts and consent management</Link>. Saving or selecting a contact does not grant consent.</p>
            </div>
            <div className="mt-4">
              <label htmlFor="saved-contact-search" className="mb-2 block text-sm font-medium text-slate-700">Select saved contacts</label>
              <input id="saved-contact-search" value={contactSearch} onChange={(event) => setContactSearch(event.target.value)} placeholder="Search contacts" className="mb-2 w-full rounded-xl border border-slate-300 px-3 py-2" />
              <div className="max-h-44 space-y-2 overflow-y-auto rounded-xl border border-slate-200 p-2">
                {visibleContacts.map((contact) => {
                  const eligibilityRow = eligibilityByEmail.get(contact.email.toLowerCase());
                  return (
                    <button key={contact.id} type="button" onClick={() => addContact(contact)} disabled={recipients.includes(contact.email.toLowerCase())} className="flex w-full flex-col items-start rounded-lg p-2 text-left hover:bg-slate-50 disabled:opacity-50">
                      <span className="text-sm font-medium">{contact.email} · {contact.first_name || ""} {contact.last_name || ""}</span>
                      <span className="text-xs text-slate-500">
                        {eligibilityRow?.reason || (contact.consent_status === "explicit" && contact.consent_at && contact.consent_source && !contact.consent_withdrawn_at
                          ? `Marketing consent recorded from ${contact.consent_source}`
                          : `Consent ${contact.consent_status}; marketing eligibility must be checked`)}
                      </span>
                    </button>
                  );
                })}
                {visibleContacts.length === 0 && <p className="p-3 text-center text-sm text-slate-500">No saved contacts match this search.</p>}
              </div>
            </div>
            <div className="mt-4 rounded-xl border border-slate-200 p-3">
              <label htmlFor="saved-group-select" className="mb-2 block text-sm font-medium text-slate-700">Select a saved contact group</label>
              <select id="saved-group-select" value={selectedGroupId} onChange={(event) => void selectGroup(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5">
                <option value="">Choose a group</option>
                {groups.map((group) => <option key={group.id} value={group.id}>
                  {group.name} ({group.member_count} members){/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(group.name) ? " · rename this group" : ""}
                </option>)}
              </select>
              {groups.some((group) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(group.name)) && <p className="mt-1 text-xs text-amber-800">
                Some saved group names are email addresses. Rename those records in <Link href="/contact-groups" className="font-semibold underline">Contact Groups</Link>; contacts and group names are separate.
              </p>}
              {selectedGroupId && (
                <div className="mt-3">
                  {groupMembersLoading ? <p className="text-sm text-slate-500">Loading group members…</p> : <>
                    <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      <span>{groupMembers.length} total</span>
                      <span className="text-emerald-700">{eligibleGroupMemberCount} potentially eligible</span>
                      <span className="text-amber-800">{suppressedGroupMemberCount} suppressed/ineligible</span>
                    </div>
                    {groupMembers.length === 0 ? <p className="text-sm text-slate-500">No contacts have been added to this group yet.</p> : <>
                      <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
                        {groupMembers.map(({ contact, suppression_reason, contact_id: contactId }) => {
                          const documented = contact.consent_status === "explicit" && Boolean(contact.consent_source?.trim())
                            && Boolean(contact.consent_at) && !contact.consent_withdrawn_at;
                          const eligible = !suppression_reason && contact.status === "active"
                            && (!requiresMarketingConsent || documented)
                            && (requiresMarketingConsent || Boolean(transactionalReference.trim()));
                          const reason = suppression_reason
                            ? `Suppressed: ${suppression_reason.replaceAll("_", " ")}.`
                            : contact.status !== "active" ? "Contact is inactive."
                              : requiresMarketingConsent && !documented ? "Active documented marketing consent is required."
                                : !requiresMarketingConsent && !transactionalReference.trim() ? "Add a transaction/service reference to check eligibility."
                                  : "Eligible.";
                          return (
                            <label key={contactId} className="flex items-start gap-2 rounded-md p-2 text-xs hover:bg-slate-50">
                              <input type="checkbox" checked={groupMemberSelection.includes(contactId)} onChange={() => setGroupMemberSelection((current) => current.includes(contactId) ? current.filter((id) => id !== contactId) : [...current, contactId])} />
                              <span className="min-w-0 flex-1">
                                <span className="block font-medium text-slate-800">{[contact.first_name, contact.last_name].filter(Boolean).join(" ") || "No name"} · {contact.email}</span>
                                <span className={eligible ? "text-emerald-700" : "text-amber-800"}>{reason}</span>
                              </span>
                              {recipients.includes(contact.email.toLowerCase()) && <span className="text-slate-500">Added</span>}
                            </label>
                          );
                        })}
                      </div>
                      <button type="button" onClick={addSelectedGroupMembers} disabled={!groupMemberSelection.length} className="mt-2 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50">Add selected members ({groupMemberSelection.length})</button>
                    </>}
                  </>}
                </div>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="template-search" className="mb-2 block text-sm font-medium text-slate-700">Select Email Template</label>
            <input id="template-search" value={templateSearch} onChange={(event) => setTemplateSearch(event.target.value)} placeholder="Search templates" className="mb-2 w-full rounded-xl border border-slate-300 px-3 py-2.5" />
            <select value={templateId} onChange={(event) => { void selectTemplate(event.target.value); }} className="w-full rounded-xl border border-slate-300 px-3 py-2.5">
              <option value="">Compose without a template</option>
              {visibleTemplates.map((template) => <option key={template.id} value={template.id}>{template.name} · {template.category}</option>)}
            </select>
            {visibleTemplates.length === 0 && <p className="mt-2 text-xs text-slate-500">No active templates match this search.</p>}
          </div>

          <label className="block">
            <span className="mb-2 block text-sm font-medium text-slate-700">Email category</span>
            <select disabled={Boolean(templateId)} value={category} onChange={(event) => setCategory(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 disabled:bg-slate-100">
              {["Marketing", "Product", "Lifecycle", "Transactional", "Welcome", "Follow-up", "Notification", "General"].map((item) => <option key={item}>{item}</option>)}
            </select>
            {templateId && <p className="mt-1 text-xs text-slate-500">Category is determined by the selected saved template.</p>}
          </label>
          {!requiresMarketingConsent && <label className="block">
            <span className="mb-2 block text-sm font-medium text-slate-700">Transaction/service reference</span>
            <input value={transactionalReference} onChange={(event) => setTransactionalReference(event.target.value)} minLength={3} maxLength={160} placeholder="Existing order, account, support ticket, or service reference" className="w-full rounded-xl border border-slate-300 px-3 py-2.5" />
          </label>}

          <label className="block">
            <span className="mb-2 block text-sm font-medium text-slate-700">Email Subject</span>
            <input value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={500} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" />
          </label>

          <HtmlEmailEditor label="Email Body (HTML)" value={bodyHtml} onChange={setBodyHtml} rows={12} />
          <label className="block">
            <span className="mb-2 block text-sm font-medium text-slate-700">Plain-text body (optional)</span>
            <textarea value={bodyText} onChange={(event) => setBodyText(event.target.value)} rows={5} className="w-full rounded-xl border border-slate-300 p-3" />
          </label>

          <button onClick={sendEmail} disabled={busy || recipients.length === 0 || !smtpConnected || eligibilityLoading || hasInvalidRecipient || eligibility.length !== recipients.length || (!requiresMarketingConsent && !transactionalReference.trim())} className="w-full rounded-xl bg-blue-700 px-4 py-3 font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? "Queueing individual messages..." : "Send Email"}
          </button>
        </section>

        <div className="space-y-6">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-lg font-semibold text-slate-900">Email Preview</h3>
            <div className="mt-4 space-y-2 text-sm text-slate-600">
              <p><span className="font-medium text-slate-800">Recipients:</span> {recipients.length} (individual messages)</p>
              <p><span className="font-medium text-slate-800">From:</span> {smtp?.sender_name || "—"} {smtp?.sender_email ? `<${smtp.sender_email}>` : ""}</p>
              <p><span className="font-medium text-slate-800">Subject:</span> {previewSubject || "—"}</p>
            </div>
            <iframe title="Email preview" sandbox="" srcDoc={previewHtml} className="mt-4 h-72 w-full rounded-xl border border-slate-200 bg-white" />
          </section>

          {activeJob && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="text-lg font-semibold text-slate-900">Current send status</h3>
              <p className="mt-1 text-sm text-slate-600">Campaign {activeJob.id} · <span className="capitalize">{activeJob.status.replaceAll("_", " ")}</span></p>
              <div className="mt-3 flex flex-wrap gap-2 text-xs">
                {Object.entries(activeJob.recipient_status_counts ?? {}).map(([status, count]) => (
                  <span key={status} className="rounded-full bg-slate-100 px-2.5 py-1 capitalize text-slate-700">{status.replaceAll("_", " ")}: {count}</span>
                ))}
              </div>
              <ul className="mt-4 space-y-2 text-sm">
                {(activeJob.recipients ?? []).map((recipient) => (
                  <li key={recipient.email} className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-2">
                    <span>{recipient.email}</span>
                    <span className="capitalize text-slate-600">{recipient.status.replaceAll("_", " ")}{recipient.error_message ? ` — ${recipient.error_message}` : ""}</span>
                  </li>
                ))}
              </ul>
              {["queued", "sending", "paused"].includes(activeJob.status) && <p className="mt-3 text-xs text-slate-500">The background worker will update recipient results. Queued does not mean delivered.</p>}
            </section>
          )}

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-lg font-semibold text-slate-900">Recent sends</h3>
              <button type="button" onClick={() => { void loadHistory().catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load sending history.")); }} className="text-sm font-medium text-blue-700">Refresh</button>
            </div>
            <ul className="mt-3 divide-y divide-slate-100">
              {history.map((job) => (
                <li key={job.id} className="py-3">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="max-w-[70%] truncate font-medium text-slate-800">{job.subject || job.name}</span>
                    <span className="capitalize text-slate-500">{job.status.replaceAll("_", " ")}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {(job.recipient_status_counts?.accepted ?? 0)} accepted · {(job.recipient_status_counts?.queued ?? 0)} queued · {(job.recipient_status_counts?.suppressed ?? 0)} suppressed · {(job.recipient_status_counts?.failed ?? 0)} failed
                  </p>
                </li>
              ))}
              {history.length === 0 && <li className="py-5 text-center text-sm text-slate-500">No quick-send history yet.</li>}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
