"use client";

import { useEffect, useState } from "react";

type WorkspaceMembership = { workspace_id: string; role: string; workspaces: { id: string; name: string; type: string; timezone: string } | null };
type Member = { id: string; user_id: string; role: string; created_at: string; profile: { email: string; full_name: string | null } | null };
type Invitation = { id: string; email: string; role: string; expires_at: string; accepted_at: string | null; created_at: string };

export default function WorkspacesPage() {
  const [workspaces, setWorkspaces] = useState<WorkspaceMembership[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [workspaceName, setWorkspaceName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [inviteUrl, setInviteUrl] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const [workspaceResponse, membersResponse] = await Promise.all([fetch("/api/workspaces"), fetch("/api/workspaces/members")]);
      const [workspaceData, memberData] = await Promise.all([workspaceResponse.json(), membersResponse.json()]);
      if (!workspaceResponse.ok || !membersResponse.ok) throw new Error(workspaceData.error || memberData.error || "Could not load workspace details.");
      setWorkspaces(workspaceData.data);
      setMembers(memberData.members);
      setInvitations(memberData.invitations);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load workspace details.");
    }
  }

  useEffect(() => { void load(); }, []);

  async function createWorkspace() {
    setBusy(true);
    const response = await fetch("/api/workspaces", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: workspaceName, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" }),
    });
    const result = await response.json();
    setBusy(false);
    if (!response.ok) {
      setError(result.error || "Could not create workspace.");
      return;
    }
    setWorkspaceName("");
    setMessage("Company workspace created with owner role and default sending limits.");
    window.dispatchEvent(new Event("qordic:workspacesChanged"));
    await load();
  }

  async function inviteMember() {
    setBusy(true);
    setError("");
    setMessage("");
    const response = await fetch("/api/workspaces/members", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
    });
    const result = await response.json();
    setBusy(false);
    if (!response.ok) {
      setError(result.error || "Could not create invitation.");
      return;
    }
    setInviteEmail("");
    setInviteUrl(result.inviteUrl);
    setMessage(result.emailSent ? "Invitation created and sent." : "Invitation created. SMTP is not enabled, so share the one-time link manually.");
    await load();
  }

  async function copyInvitation() {
    if (!inviteUrl) return;
    await navigator.clipboard.writeText(inviteUrl);
    setMessage("Invitation link copied. Treat it as a secret until accepted or expired.");
  }

  return (
    <div>
      <div className="mb-6"><h2 className="text-2xl font-bold text-slate-900">Workspace management</h2><p className="text-sm text-slate-600">Manage membership and roles; workspace access is enforced by server checks and RLS.</p></div>
      {message && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold">Your workspaces</h3>
          <div className="mt-4 space-y-3">
            {workspaces.map((item) => <div key={item.workspace_id} className="rounded-xl border border-slate-200 p-3">
              <div className="flex items-center justify-between"><span className="font-medium">{item.workspaces?.name}</span><span className="rounded-full bg-blue-50 px-2 py-1 text-xs text-blue-700">{item.role}</span></div>
              <div className="mt-1 text-sm capitalize text-slate-500">{item.workspaces?.type} · {item.workspaces?.timezone}</div>
            </div>)}
          </div>
          <label className="mt-5 block"><span className="mb-2 block text-sm font-medium">New company workspace</span><input value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} placeholder="Company name" className="w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
          <button disabled={busy || !workspaceName.trim()} onClick={createWorkspace} className="mt-3 rounded-xl bg-blue-700 px-4 py-2.5 font-semibold text-white disabled:opacity-50">Create company workspace</button>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold">Invite team member</h3>
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
            <input type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="teammate@company.com" className="rounded-xl border border-slate-300 px-3 py-2.5" />
            <select value={inviteRole} onChange={(event) => setInviteRole(event.target.value)} className="rounded-xl border border-slate-300 px-3 py-2.5"><option value="member">Member</option><option value="admin">Admin</option><option value="viewer">Viewer</option></select>
          </div>
          <button disabled={busy || !inviteEmail} onClick={inviteMember} className="mt-3 rounded-xl bg-blue-700 px-4 py-2.5 font-semibold text-white disabled:opacity-50">Create invitation</button>
          {inviteUrl && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm"><p className="text-amber-900">Invitation link expires in seven days.</p><div className="mt-2 break-all text-xs text-slate-700">{inviteUrl}</div><button onClick={copyInvitation} className="mt-2 font-semibold text-blue-700">Copy link</button></div>}
        </div>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold">Members</h3>
          <div className="mt-4 space-y-3">{members.map((member) => <div key={member.id} className="flex items-center justify-between rounded-xl border border-slate-200 p-3"><div><div className="font-medium">{member.profile?.full_name || member.profile?.email || member.user_id}</div><div className="text-sm text-slate-500">{member.profile?.email}</div></div><span className="rounded-full bg-slate-100 px-2 py-1 text-xs capitalize">{member.role}</span></div>)}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold">Invitations</h3>
          <div className="mt-4 space-y-3">{invitations.map((invite) => <div key={invite.id} className="flex items-center justify-between rounded-xl border border-slate-200 p-3"><div><div className="font-medium">{invite.email}</div><div className="text-sm text-slate-500">Expires {new Date(invite.expires_at).toLocaleDateString()}</div></div><span className="rounded-full bg-slate-100 px-2 py-1 text-xs capitalize">{invite.accepted_at ? "accepted" : "pending"}</span></div>)}</div>
        </div>
      </div>
    </div>
  );
}
