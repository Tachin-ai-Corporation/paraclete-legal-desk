'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useReportCopilotContext } from '@/components/CopilotContext.jsx';
import { formatAgo, hueFor } from '@/lib/ui-labels.js';

const STATUS_PILL = {
  active: ['pill-running', 'Active'],
  invited: ['pill-created', 'Invited'],
  disabled: ['pill-failed', 'Disabled'],
};

export default function TeamPage() {
  const [boot, setBoot] = useState(null);
  const [users, setUsers] = useState([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('counsel');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const load = useCallback(async () => {
    const [bRes, uRes] = await Promise.all([
      fetch('/api/v1/bootstrap').then((r) => (r.ok ? r.json() : null)),
      fetch('/api/v1/users').then((r) => (r.ok ? r.json() : null)),
    ]);
    if (bRes) setBoot(bRes);
    if (uRes?.users) setUsers(uRes.users);
  }, []);

  useEffect(() => {
    load();
    const onRefresh = () => load();
    window.addEventListener('legal-desk:refresh', onRefresh);
    return () => window.removeEventListener('legal-desk:refresh', onRefresh);
  }, [load]);

  useReportCopilotContext({ page: 'team', label: 'Team & Access' });

  const isAdmin = boot?.actor?.role === 'admin';
  const primaryDomain = boot?.org?.primaryDomain || 'example.com';
  const byAssignee = boot?.byAssignee || {};
  const agentName = boot?.org?.agentName || boot?.agentName || 'Legal Advisor';
  const intakeAddress = boot?.org?.intakeAddress || '@legal';

  async function submitInvite(e) {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/v1/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), role }),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || 'Could not add team member');
      setNotice({ type: 'success', text: `Saved ${out.user.email} (${out.user.role}).` });
      setEmail('');
      await load();
    } catch (err) {
      setNotice({ type: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function patchUser(targetEmail, patch, successMsg) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/users/${encodeURIComponent(targetEmail)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || 'Update failed');
      setNotice({ type: 'success', text: successMsg || `Updated ${targetEmail}.` });
      await load();
    } catch (err) {
      setNotice({ type: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function deleteUser(targetEmail) {
    if (!window.confirm(`Remove ${targetEmail} from Legal Desk?`)) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/users/${encodeURIComponent(targetEmail)}`, { method: 'DELETE' });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || 'Remove failed');
      setNotice({ type: 'success', text: `Removed ${targetEmail}.` });
      await load();
    } catch (err) {
      setNotice({ type: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Team</h1>
          <p>Manage legal counsel in <code>@{primaryDomain}</code> and balance open queue assignments.</p>
        </div>
        {isAdmin && (
          <form onSubmit={submitInvite} className="row">
            <input
              className="input"
              style={{ width: 240 }}
              type="email"
              required
              placeholder={`counsel@${primaryDomain}`}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <select className="select" style={{ width: 'auto' }} value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="counsel">Counsel</option>
              <option value="admin">Admin</option>
              <option value="viewer">Viewer</option>
            </select>
            <button type="submit" className="btn btn-primary" disabled={busy || !email.trim()}>
              {busy ? 'Saving…' : 'Add'}
            </button>
          </form>
        )}
      </div>

      {notice && (
        <div className={`alert alert-${notice.type || 'info'}`}>
          <div>{notice.text}</div>
        </div>
      )}

      <div className="list-card">
        <ul className="ticket-list">
          <li className="ticket-row">
            <div className="ticket-main" style={{ alignItems: 'center' }}>
              <span className="orb" style={{ width: 34, height: 34 }} aria-hidden="true" />
              <div>
                <div className="row" style={{ gap: 8 }}>
                  <strong>{agentName}</strong>
                  <span className="pill pill-busy">AI Copilot</span>
                </div>
                <div className="muted mono" style={{ fontSize: '0.8rem' }}>{intakeAddress}</div>
              </div>
            </div>
            <div className="ticket-aging">
              <Link href="/?view=open" className="btn btn-ghost btn-sm">
                {boot?.counts?.open ?? 0} open
              </Link>
            </div>
            <div className="ticket-actions">
              <span className="pill pill-running">Active</span>
            </div>
          </li>

          {users.map((u) => {
            const [pillCls, statusLabel] = STATUS_PILL[u.status || 'active'] || ['pill-subtle', u.status || 'active'];
            const isSelf = u.email === boot?.actor?.email;
            const seenMs = u.lastSeenAt ? Math.max(0, Date.now() - Date.parse(u.lastSeenAt)) : null;
            const assignedCount = byAssignee[String(u.email || '').toLowerCase()] || 0;

            return (
              <li key={u.email} className="ticket-row">
                <div className="ticket-main" style={{ alignItems: 'center' }}>
                  <span className="user-mark" style={{ '--hue': hueFor(u.email) }} aria-hidden="true">
                    {(u.name || u.email).charAt(0).toUpperCase()}
                  </span>
                  <div>
                    <div className="row" style={{ gap: 8 }}>
                      <strong>{u.name || u.email}</strong>
                      <span className={`pill ${pillCls}`}>{statusLabel}</span>
                      {isSelf && <span className="badge">You</span>}
                    </div>
                    <div className="muted mono" style={{ fontSize: '0.8rem' }}>
                      {u.email}
                      {seenMs !== null ? ` · active ${formatAgo(seenMs)} ago` : ''}
                    </div>
                  </div>
                </div>

                <div className="ticket-aging">
                  <Link href={`/?view=open&assignee=${encodeURIComponent(u.email)}`} className="btn btn-ghost btn-sm">
                    {assignedCount} assigned
                  </Link>
                </div>

                <div className="ticket-actions">
                  {isAdmin && !isSelf ? (
                    <>
                      <select
                        className="select select-compact"
                        style={{ width: 'auto' }}
                        value={u.role}
                        disabled={busy}
                        onChange={(e) => patchUser(u.email, { role: e.target.value }, `Updated ${u.email} role to ${e.target.value}.`)}
                      >
                        <option value="admin">admin</option>
                        <option value="counsel">counsel</option>
                        <option value="viewer">viewer</option>
                      </select>
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs"
                        disabled={busy}
                        onClick={() => patchUser(
                          u.email,
                          { status: u.status === 'disabled' ? 'active' : 'disabled' },
                          u.status === 'disabled' ? `Enabled ${u.email}.` : `Disabled ${u.email}.`,
                        )}
                      >
                        {u.status === 'disabled' ? 'Enable' : 'Disable'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-soft-danger btn-xs"
                        disabled={busy}
                        onClick={() => deleteUser(u.email)}
                      >
                        Remove
                      </button>
                    </>
                  ) : (
                    <span className="badge">{u.role}</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
