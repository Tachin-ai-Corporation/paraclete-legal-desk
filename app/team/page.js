'use client';

import { useEffect, useState, useCallback } from 'react';
import { useReportCopilotContext } from '@/components/CopilotContext.jsx';
import { hueFor } from '@/lib/ui-labels.js';

export default function TeamPage() {
  const [users, setUsers] = useState([]);
  const [actor, setActor] = useState(null);
  const [form, setForm] = useState({ email: '', name: '', role: 'counsel', title: '' });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  useReportCopilotContext({ page: 'team', label: 'Legal Counsel Team' });

  const load = useCallback(async () => {
    const [bRes, uRes] = await Promise.all([
      fetch('/api/v1/bootstrap').then((r) => (r.ok ? r.json() : null)),
      fetch('/api/v1/users').then((r) => (r.ok ? r.json() : null)),
    ]);
    if (bRes?.actor) setActor(bRes.actor);
    if (uRes?.users) setUsers(uRes.users);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const isAdmin = actor?.role === 'admin';

  async function saveMember(e) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/v1/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(form),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || 'Could not save member');
      setNotice({ type: 'success', text: `Saved ${out.user.email} (${out.user.role}).` });
      setForm({ email: '', name: '', role: 'counsel', title: '' });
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
          <h1>Counsel &amp; Governance Team</h1>
          <p>Manage Legal Counsel, Admin, and read-only Viewer permissions in Legal Desk.</p>
        </div>
      </div>

      {notice && (
        <div className={`alert alert-${notice.type}`}>
          <div>{notice.text}</div>
        </div>
      )}

      {isAdmin && (
        <form onSubmit={saveMember} className="card stack">
          <h3>Add or Update Team Member</h3>
          <div className="field-row">
            <input className="input" required placeholder="counsel@example.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <input className="input" placeholder="Full Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="counsel">Counsel</option>
              <option value="admin">Admin</option>
              <option value="viewer">Viewer</option>
            </select>
            <input className="input" placeholder="Title (e.g. General Counsel)" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            <button type="submit" disabled={busy} className="btn btn-primary btn-sm">Save Member</button>
          </div>
        </form>
      )}

      <div className="card-flush">
        <div className="card-head">
          <h3>Active Counsel Roster ({users.length})</h3>
        </div>
        {users.length === 0 ? (
          <div className="empty-state">No team members configured yet. Workspace domain users inherit counsel access unless restricted.</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Title</th>
                <th>Role</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.email}>
                  <td>
                    <div className="row" style={{ gap: 10 }}>
                      <span className="owner-dot" style={{ '--hue': hueFor(u.email) }}>
                        {(u.name || u.email || 'U').charAt(0).toUpperCase()}
                      </span>
                      <div>
                        <strong>{u.name || u.email}</strong>
                        <div className="muted" style={{ fontSize: '0.8rem' }}>{u.email}</div>
                      </div>
                    </div>
                  </td>
                  <td>{u.title || '—'}</td>
                  <td><span className="pill pill-busy">{u.role}</span></td>
                  <td><span className={`pill ${u.status === 'disabled' ? 'pill-failed' : 'pill-running'}`}>{u.status || 'active'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
