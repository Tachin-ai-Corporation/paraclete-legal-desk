'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { MATTER_TYPE_LABELS, STATUS_LABELS, RISK_LABELS, statusBadgeStyle, riskBadgeStyle } from '@/lib/ui-labels.js';

export default function MattersQueuePage() {
  const { setViewContext } = useCopilot();
  const [matters, setMatters] = useState([]);
  const [intakeAddress, setIntakeAddress] = useState('@legal');
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newForm, setNewForm] = useState({ title: '', matterType: 'nda', priority: 'medium', requesterEmail: '', summary: '' });

  useEffect(() => {
    setViewContext({ page: 'queue', label: 'Unified @legal Matters Queue' });
  }, [setViewContext]);

  async function loadMatters() {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set('status', statusFilter);
      if (typeFilter) qs.set('matterType', typeFilter);
      if (search.trim()) qs.set('q', search.trim());
      qs.set('limit', '100');
      const res = await fetch(`/api/v1/matters?${qs.toString()}`);
      if (res.ok) {
        const d = await res.json();
        setMatters(d.matters || []);
        if (d.intakeAddress) setIntakeAddress(d.intakeAddress);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMatters();
  }, [statusFilter, typeFilter]);

  async function syncIntake() {
    setSyncing(true);
    try {
      await fetch('/api/v1/intake', { method: 'POST' });
      await loadMatters();
    } finally {
      setSyncing(false);
    }
  }

  async function submitCreate(e) {
    e.preventDefault();
    const res = await fetch('/api/v1/matters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newForm),
    });
    if (res.ok) {
      setShowCreate(false);
      setNewForm({ title: '', matterType: 'nda', priority: 'medium', requesterEmail: '', summary: '' });
      await loadMatters();
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.55rem' }}>Unified @legal Intake Queue</h1>
          <div style={{ color: 'var(--muted)', fontSize: '0.9rem', marginTop: 4 }}>
            Single intake mailbox: <code>{intakeAddress}</code> · Agent prepares ≥95% before counsel review
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={syncIntake} disabled={syncing}>
            {syncing ? 'Syncing…' : 'Sync @legal Inbox'}
          </button>
          <button className="btn btn-primary" onClick={() => setShowCreate((v) => !v)}>
            + New Matter
          </button>
        </div>
      </div>

      {showCreate && (
        <form onSubmit={submitCreate} style={{ padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)', display: 'grid', gap: 10 }}>
          <div style={{ fontWeight: 600 }}>Log New Legal Matter</div>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 10 }}>
            <input required placeholder="Matter subject / title" value={newForm.title} onChange={(e) => setNewForm({ ...newForm, title: e.target.value })} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
            <select value={newForm.matterType} onChange={(e) => setNewForm({ ...newForm, matterType: e.target.value })} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }}>
              {Object.entries(MATTER_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <select value={newForm.priority} onChange={(e) => setNewForm({ ...newForm, priority: e.target.value })} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </div>
          <input placeholder="Requester / counterparty email" value={newForm.requesterEmail} onChange={(e) => setNewForm({ ...newForm, requesterEmail: e.target.value })} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
          <textarea rows={3} placeholder="Request summary & context" value={newForm.summary} onChange={(e) => setNewForm({ ...newForm, summary: e.target.value })} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setShowCreate(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create & Wake Legal Advisor</button>
          </div>
        </form>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <input
          placeholder="Search matters, counterparties, emails…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') loadMatters(); }}
          style={{ flex: '1 1 260px', padding: '8px 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)' }}
        />
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)' }}>
          <option value="">All Statuses</option>
          {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)' }}>
          <option value="">All Matter Types</option>
          {Object.entries(MATTER_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="btn" onClick={loadMatters}>Search</button>
      </div>

      <div style={{ border: '1px solid var(--border)', borderRadius: 12, background: 'var(--surface)', overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: 24, color: 'var(--muted)' }}>Loading matters…</div>
        ) : matters.length === 0 ? (
          <div style={{ padding: 24, color: 'var(--muted)' }}>No matters found in unified @legal intake.</div>
        ) : (
          <div style={{ display: 'grid' }}>
            {matters.map((m) => (
              <Link
                key={m.id}
                href={`/matters/${m.id}`}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '130px 1fr 150px 130px 110px',
                  gap: 12,
                  padding: '14px 16px',
                  borderBottom: '1px solid var(--border)',
                  textDecoration: 'none',
                  color: 'inherit',
                  alignItems: 'center',
                }}
              >
                <div style={{ fontWeight: 700, fontFamily: 'monospace' }}>
                  {m.matterNumber}
                  {m.isSimulation && <span style={{ display: 'block', fontSize: '0.7rem', color: '#7c3aed' }}>SIMULATION</span>}
                </div>
                <div>
                  <div style={{ fontWeight: 600 }}>{m.subject}</div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--muted)', marginTop: 2 }}>
                    {m.requester?.email || 'internal'} · {MATTER_TYPE_LABELS[m.matterType] || m.matterType}
                  </div>
                </div>
                <div>
                  <span style={{ ...statusBadgeStyle(m.status), padding: '3px 9px', borderRadius: 999, fontSize: '0.76rem', fontWeight: 600 }}>
                    {STATUS_LABELS[m.status] || m.status}
                  </span>
                </div>
                <div>
                  <span style={{ ...riskBadgeStyle(m.riskLevel), padding: '3px 9px', borderRadius: 999, fontSize: '0.76rem', fontWeight: 600 }}>
                    {RISK_LABELS[m.riskLevel] || m.riskLevel}
                  </span>
                </div>
                <div style={{ fontSize: '0.78rem', textAlign: 'right', color: m.metrics?.passes5Percent ? '#047857' : '#b45309', fontWeight: 600 }}>
                  HER {Math.round((m.metrics?.her || 0) * 1000) / 10}%
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
