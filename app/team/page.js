'use client';

import React, { useEffect, useState } from 'react';
import { useCopilot } from '@/components/CopilotContext.jsx';

export default function TeamPage() {
  const { setViewContext } = useCopilot();
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState({ email: '', name: '', role: 'counsel', title: '' });

  useEffect(() => {
    setViewContext({ page: 'team', label: 'Legal Counsel Team' });
    load();
  }, [setViewContext]);

  async function load() {
    const res = await fetch('/api/v1/users');
    if (res.ok) {
      const d = await res.json();
      setUsers(d.users || []);
    }
  }

  async function add(e) {
    e.preventDefault();
    const res = await fetch('/api/v1/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    });
    if (res.ok) {
      setForm({ email: '', name: '', role: 'counsel', title: '' });
      await load();
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <h1 style={{ margin: 0, fontSize: '1.5rem' }}>Counsel & Admin Team Access</h1>
      <form onSubmit={add} style={{ padding: 14, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input required placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
        <input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
        <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }}>
          <option value="counsel">Counsel</option>
          <option value="admin">Admin</option>
          <option value="viewer">Viewer</option>
        </select>
        <input placeholder="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
        <button type="submit" className="btn btn-primary">Save Member</button>
      </form>
      <div style={{ border: '1px solid var(--border)', borderRadius: 12, background: 'var(--surface)' }}>
        {users.map((u) => (
          <div key={u.email} style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between' }}>
            <div><strong>{u.name}</strong> ({u.email}) — {u.title || u.role}</div>
            <span>{u.role}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
