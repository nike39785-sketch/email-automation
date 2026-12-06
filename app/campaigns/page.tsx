"use client";

import { useEffect, useMemo, useState } from "react";
import { calculateCampaignEstimate } from "@/lib/email";
import { zonedDateTimeToUtc } from "@/lib/date-time";

type Contact = {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  consent_status: string;
  consent_source: string | null;
  consent_at: string | null;
  consent_withdrawn_at: string | null;
  status: string;
};
type Group = { id: string; name: string };
type Template = { id: string; name: string; category: string; subject: string; html_body: string; text_body: string };
type Campaign = { id: string; name: string; status: string; recipient_count: number; sent_count: number; failed_count: number; scheduled_at: string | null };
const steps = ["Campaign information", "Recipients", "Template", "Settings", "Review", "Confirmation"];

export default function CampaignsPage() {
  const [step, setStep] = useState(0);
  const [campaignName, setCampaignName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Marketing");
  const [subject, setSubject] = useState("");
  const [htmlBody, setHtmlBody] = useState("");
  const [textBody, setTextBody] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [senderEmail, setSenderEmail] = useState("");
  const [replyToEmail, setReplyToEmail] = useState("");
  const [transactionalReference, setTransactionalReference] = useState("");
  const [sendDate, setSendDate] = useState("");
  const [sendTime, setSendTime] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [trackOpens, setTrackOpens] = useState(false);
  const [trackClicks, setTrackClicks] = useState(false);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [selectedEmails, setSelectedEmails] = useState<string[]>([]);
  const [limit, setLimit] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function loadOptions() {
    try {
      const responses = await Promise.all([
        fetch("/api/data/contacts?limit=100"),
        fetch("/api/data/groups?limit=100"),
        fetch("/api/data/templates?limit=100"),
        fetch("/api/campaigns"),
        fetch("/api/settings/limits"),
      ]);
      const results = await Promise.all(responses.map((response) => response.json()));
      const failed = responses.findIndex((response) => !response.ok);
      if (failed >= 0) throw new Error(results[failed].error || "Could not load campaign options.");
      setContacts(results[0].data);
      setGroups(results[1].data);
      setTemplates(results[2].data);
      setCampaigns(results[3].data);
      setLimit(results[4].data?.daily_limit ?? 10);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load campaign data.");
    }
  }

  useEffect(() => { void loadOptions(); }, []);

  const isTransactionalCategory = ["transactional", "notification"].includes(category.toLowerCase());
  const validSelected = useMemo(() => selectedEmails.filter((email) => contacts.some((contact) =>
    contact.email === email
      && contact.status === "active"
      && (isTransactionalCategory
        ? transactionalReference.trim().length >= 3
        : contact.consent_status === "explicit"
          && Boolean(contact.consent_source?.trim())
          && Boolean(contact.consent_at)
          && !contact.consent_withdrawn_at)
  )), [selectedEmails, contacts, isTransactionalCategory, transactionalReference]);
  const estimate = calculateCampaignEstimate(validSelected.length, limit);
  const selectedTemplate = templates.find((template) => template.id === templateId);

  function chooseTemplate(id: string) {
    setTemplateId(id);
    const template = templates.find((item) => item.id === id);
    if (template) {
      setSubject(template.subject);
      setHtmlBody(template.html_body);
      setTextBody(template.text_body);
      setCategory(template.category);
    }
  }

  function toggleEmail(email: string) {
    setSelectedEmails((current) => current.includes(email) ? current.filter((entry) => entry !== email) : [...current, email]);
  }

  function toggleGroup(id: string) {
    setSelectedGroupIds((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]);
  }

  async function createCampaign(mode: "draft" | "send" | "schedule") {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (mode === "send" || mode === "schedule") {
        const groupDescription = selectedGroupIds.length
          ? `${selectedGroupIds.length} selected group(s), resolved by the server`
          : "no contact groups";
        const prompt = `Confirm ${mode === "schedule" ? "scheduling" : "queueing"} this ${category} campaign for ${selectedEmails.length} individually selected contact(s) and ${groupDescription}. Ineligible or suppressed recipients will not be sent email.`;
        if (!window.confirm(prompt)) return;
      }
      let scheduledAt: string | null = null;
      if (mode === "schedule") {
        scheduledAt = zonedDateTimeToUtc(sendDate, sendTime, timezone).toISOString();
      }
      const response = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: campaignName,
          description,
          category,
          transactional_reference: isTransactionalCategory ? transactionalReference : undefined,
          template_id: templateId || null,
          subject,
          html_body: htmlBody,
          text_body: textBody,
          sender_email: senderEmail || null,
          reply_to_email: replyToEmail || null,
          scheduled_at: scheduledAt,
          timezone,
          track_opens: trackOpens,
          track_clicks: trackClicks,
          contact_group_ids: selectedGroupIds,
          recipient_emails: selectedEmails,
          delivery_mode: mode,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not create campaign.");
      setMessage(result.data.status === "all_suppressed"
        ? "No emails sent — all recipients were suppressed."
        : `Campaign ${result.data.status}. ${result.recipients.queued} queued, ${result.recipients.suppressed} suppressed, ${result.recipients.invalidOrMissing} invalid or unavailable.`);
      await loadOptions();
      if (mode === "draft") setStep(0);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create campaign.");
    } finally {
      setBusy(false);
    }
  }

  async function campaignAction(campaignId: string, action: "pause" | "resume" | "cancel") {
    if (action === "cancel" && !window.confirm("Cancel pending campaign deliveries? In-flight SMTP sends may not be retractable.")) return;
    const response = await fetch(`/api/campaigns/${campaignId}/state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const result = await response.json();
    if (!response.ok) setError(result.error || "Campaign action failed.");
    else {
      setMessage(`Campaign ${result.status}.`);
      await loadOptions();
    }
  }

  return (
    <div>
      <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div><h2 className="text-2xl font-bold text-slate-900">Campaigns</h2><p className="text-sm text-slate-600">Create a campaign and enqueue eligible, consented contacts for worker delivery.</p></div>
        <div className="rounded-full bg-blue-50 px-3 py-1 text-sm font-medium text-blue-700">Step {step + 1} of {steps.length}</div>
      </div>
      {message && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="mb-6 flex flex-wrap gap-2">{steps.map((label, index) => <button key={label} onClick={() => setStep(index)} className={`rounded-full px-3 py-1.5 text-sm font-medium ${index === step ? "bg-blue-700 text-white" : "bg-slate-200 text-slate-700"}`}>{label}</button>)}</div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        {step === 0 && <div className="grid gap-5 md:grid-cols-2">
          <label className="block md:col-span-2"><span className="mb-2 block text-sm font-medium text-slate-700">Campaign name</span><input value={campaignName} onChange={(event) => setCampaignName(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
          <label className="block md:col-span-2"><span className="mb-2 block text-sm font-medium text-slate-700">Description</span><textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
          <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Campaign category</span><select value={category} disabled={Boolean(selectedTemplate)} onChange={(event) => setCategory(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 disabled:bg-slate-100"><option>Marketing</option><option>Product</option><option>Lifecycle</option><option>Transactional</option></select>{selectedTemplate && <span className="mt-1 block text-xs text-slate-500">The selected template category determines the campaign purpose.</span>}</label>
          {isTransactionalCategory && <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Transaction or service reference</span><input value={transactionalReference} onChange={(event) => setTransactionalReference(event.target.value)} maxLength={160} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" placeholder="Order, subscription, or service reference" /><span className="mt-1 block text-xs text-amber-700">Use this purpose only for a message directly related to an existing transaction or service. Suppression checks still apply.</span></label>}
        </div>}

        {step === 1 && <div className="space-y-5">
          <div>
            <h3 className="font-semibold text-slate-900">Contact groups</h3>
            <div className="mt-2 flex flex-wrap gap-3">{groups.map((group) => <label key={group.id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm"><input type="checkbox" checked={selectedGroupIds.includes(group.id)} onChange={() => toggleGroup(group.id)} />{group.name}</label>)}</div>
          </div>
          <div>
            <h3 className="font-semibold text-slate-900">Individual contacts</h3>
            <div className="mt-2 max-h-64 overflow-auto rounded-xl border border-slate-200">
              {contacts.map((contact) => <label key={contact.id} className="flex items-center justify-between gap-3 border-b border-slate-100 px-3 py-2 text-sm last:border-0">
                <span className="flex items-center gap-2"><input type="checkbox" checked={selectedEmails.includes(contact.email)} onChange={() => toggleEmail(contact.email)} />{contact.email}</span>
                <span className={contact.consent_status === "explicit" && contact.consent_source && contact.consent_at && !contact.consent_withdrawn_at && contact.status === "active" ? "text-emerald-700" : "text-amber-700"}>
                  {contact.consent_status === "explicit" && contact.consent_source && contact.consent_at && !contact.consent_withdrawn_at ? "documented consent" : contact.consent_status}
                </span>
              </label>)}
              {contacts.length === 0 && <p className="p-4 text-sm text-slate-500">Add contacts before preparing a campaign.</p>}
            </div>
          </div>
          <p className="text-sm text-slate-500">Contacts with pending or withdrawn consent, inactive contacts, and suppressed addresses will never be queued.</p>
        </div>}

        {step === 2 && <div className="space-y-4">
          <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Select saved template</span><select value={templateId} onChange={(event) => chooseTemplate(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5"><option value="">Start from blank</option>{templates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}</select></label>
          <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Subject</span><input value={subject} onChange={(event) => setSubject(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
          <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">HTML body</span><textarea value={htmlBody} onChange={(event) => setHtmlBody(event.target.value)} rows={8} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
          <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Plain text body</span><textarea value={textBody} onChange={(event) => setTextBody(event.target.value)} rows={5} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
          {selectedTemplate && <p className="text-xs text-slate-500">Campaign edits are saved separately; the original template remains unchanged.</p>}
        </div>}

        {step === 3 && <div className="grid gap-5 md:grid-cols-2">
          <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Sender email (workspace verified sender)</span><input type="email" value={senderEmail} onChange={(event) => setSenderEmail(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
          <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Reply-to</span><input type="email" value={replyToEmail} onChange={(event) => setReplyToEmail(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
          <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Schedule date</span><input type="date" value={sendDate} onChange={(event) => setSendDate(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
          <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Schedule time</span><input type="time" value={sendTime} onChange={(event) => setSendTime(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
          <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Timezone</span><select value={timezone} onChange={(event) => setTimezone(event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5"><option>UTC</option><option>America/New_York</option><option>America/Los_Angeles</option><option>Europe/London</option><option>Asia/Kolkata</option></select></label>
          <div className="flex flex-col gap-3"><label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={trackOpens} onChange={(event) => setTrackOpens(event.target.checked)} />Enable provider open tracking (if configured)</label><label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={trackClicks} onChange={(event) => setTrackClicks(event.target.checked)} />Enable provider click tracking (if configured)</label></div>
        </div>}

        {step === 4 && <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="Selected contacts" value={String(selectedEmails.length)} />
            <Metric label="Consent eligible" value={String(validSelected.length)} />
            <Metric label="Daily limit" value={String(limit)} />
            <Metric label="Estimated quota" value={String(estimate.estimatedQuota)} />
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
            {isTransactionalCategory
              ? "Transactional messages require an active saved contact and the transaction/service reference above. Suppressions are always enforced."
              : "Marketing, Product, Lifecycle, and other non-transactional campaigns require documented active consent. Suppressions are always enforced."}
            {" "}Selected groups are resolved on the server and eligibility is rechecked before queue creation.
          </div>
          <div className="rounded-xl border border-slate-200 p-4"><div className="font-semibold">{campaignName || "Untitled campaign"}</div><div className="mt-1">{subject || "No subject set"}</div><div className="mt-2 text-sm text-slate-500">Template: {selectedTemplate?.name || "Custom content"} · {selectedGroupIds.length} group(s) · {selectedEmails.length} individual contact(s)</div></div>
        </div>}

        {step === 5 && <div className="space-y-4">
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">{isTransactionalCategory ? "Transactional messages require an active saved contact and a valid transaction/service reference." : "Only contacts with documented active consent are queued."} The background worker checks workspace limits and suppression again immediately before sending. SMTP must be configured and enabled.</p>
          <div className="flex flex-wrap gap-3">
            <button disabled={busy || !campaignName || !subject || !htmlBody || (isTransactionalCategory && transactionalReference.trim().length < 3)} onClick={() => createCampaign("send")} className="rounded-xl bg-blue-700 px-4 py-2.5 font-semibold text-white disabled:opacity-50">Queue now</button>
            <button disabled={busy || !campaignName || !subject || !htmlBody || !sendDate || !sendTime || (isTransactionalCategory && transactionalReference.trim().length < 3)} onClick={() => createCampaign("schedule")} className="rounded-xl border border-slate-300 px-4 py-2.5 font-semibold text-slate-700 disabled:opacity-50">Schedule</button>
            <button disabled={busy || !campaignName} onClick={() => createCampaign("draft")} className="rounded-xl border border-slate-300 px-4 py-2.5 font-semibold text-slate-700 disabled:opacity-50">Save draft</button>
          </div>
        </div>}

        <div className="mt-6 flex items-center justify-between">
          <button onClick={() => setStep((current) => Math.max(current - 1, 0))} className="rounded-xl border border-slate-300 px-4 py-2.5 font-semibold text-slate-700">Back</button>
          <button onClick={() => setStep((current) => Math.min(current + 1, steps.length - 1))} className="rounded-xl bg-blue-700 px-4 py-2.5 font-semibold text-white">Next</button>
        </div>
      </div>

      <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-lg font-semibold text-slate-900">Workspace campaigns</h3>
        <div className="mt-4 space-y-3">
          {campaigns.map((campaign) => <div key={campaign.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4">
            <div><div className="font-semibold">{campaign.name}</div><div className="text-sm text-slate-500">{campaign.status} · {campaign.recipient_count} recipients · {campaign.sent_count} SMTP accepted · {campaign.failed_count} failed</div></div>
            <div className="flex gap-2">
              {campaign.status === "sending" || campaign.status === "queued" ? <button onClick={() => campaignAction(campaign.id, "pause")} className="rounded-lg border px-3 py-1.5 text-sm">Pause</button> : null}
              {campaign.status === "paused" ? <button onClick={() => campaignAction(campaign.id, "resume")} className="rounded-lg border px-3 py-1.5 text-sm">Resume</button> : null}
              {["draft", "scheduled", "queued", "sending", "paused"].includes(campaign.status) ? <button onClick={() => campaignAction(campaign.id, "cancel")} className="rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-700">Cancel</button> : null}
            </div>
          </div>)}
          {campaigns.length === 0 && <p className="py-4 text-sm text-slate-500">No campaigns have been created in this workspace.</p>}
        </div>
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-slate-200 p-4"><div className="text-xs uppercase tracking-[0.15em] text-slate-500">{label}</div><div className="mt-2 text-2xl font-bold">{value}</div></div>;
}
