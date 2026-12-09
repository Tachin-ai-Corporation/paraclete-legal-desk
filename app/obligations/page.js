'use client';

import React, { useEffect, useState } from 'react';
import { useCopilot } from '@/components/CopilotContext.jsx';

export default function ObligationsPage() {
  const { setViewContext } = useCopilot();
  const [obligations, setObligations] = useState([]);
  const [kindFilter, setKindFilter] = useState('');
  const [conflictQuery, setConflictQuery] = useState('');
  const [conflictRes, setConflictRes] = useState(null);

  useEffect(() => {
    setViewContext({ page: 'obligations', label: 'Obligations & Litigation Holds' });
  }, [setViewContext]);

  async function load() {
    const qs = new URLSearchParams();
    if (kindFilter) qs.set('kind', kindFilter);
    const res = await fetch(`/api/v1/obligations?${qs.toString()}`);
    if (res.ok) {
      const d = await res.json();
      setObligations(d.obligations || []);
    }
  }

  useEffect(() => {
    load();
  }, [kindFilter]);

  async function runConflictCheck(e) {
    e.preventDefault();
    if (!conflictQuery.trim()) return;
    const res = await fetch(`/api/v1/obligations/conflicts?query=${encodeURIComponent(conflictQuery.trim())}`);
    if (res.ok) setConflictRes(await res.json());
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.5rem' }}>Obligations, Notice Windows & Litigation Holds</h1>
          <div style={{ color: 'var(--muted)', fontSize: '0.9rem', marginTop: 4 }}>
            Auto-renewal windows, statutory 30-day DSAR clocks, corporate filings, and preservation holds
          </div>
        </div>
        <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value)} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)' }}>
          <option value="">All Kinds</option>
          <option value="renewal">Renewal Windows</option>
          <option value="dsar_deadline">DSAR Deadlines</option>
          <option value="litigation_hold">Litigation Holds</option>
          <option value="obligation">Contractual Obligations</option>
          <option value="filing">Corporate Filings</option>
        </select>
      </div>

      <form onSubmit={runConflictCheck} style={{ padding: 14, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)', display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <strong style={{ fontSize: '0.9rem' }}>Litigation-Hold Conflict Check:</strong>
        <input
          value={conflictQuery}
          onChange={(e) => setConflictQuery(e.target.value)}
          placeholder="Custodian email, account ID, or party…"
          style={{ flex: '1 1 240px', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)' }}
        />
        <button type="submit" className="btn btn-primary">Check Conflicts</button>
        {conflictRes && (
          <span style={{ fontWeight: 600, fontSize: '0.88rem', color: conflictRes.hasConflict ? '#b91c1c' : '#047857' }}>
            {conflictRes.hasConflict ? `CONFLICT: ${conflictRes.conflicts.length} active hold(s)` : 'Clear (no active hold conflict)'}
          </span>
        )}
      </form>

      <div style={{ border: '1px solid var(--border)', borderRadius: 12, background: 'var(--surface)', overflow: 'hidden' }}>
        {obligations.length === 0 ? (
          <div style={{ padding: 24, color: 'var(--muted)' }}>No obligations or litigation holds recorded yet.</div>
        ) : (
          obligations.map((o) => (
            <div key={o.id} style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', gap: 16 }}>
              <div>
                <div style={{ fontWeight: 600 }}>
                  {o.title} <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>({o.kind} · {o.status})</span>
                </div>
                <div style={{ fontSize: '0.84rem', color: 'var(--muted)', marginTop: 2 }}>
                  {o.party || 'Internal'} · {o.section || 'No section'} · Due/Notice: <strong>{o.noticeDate || o.dueDate || '—'}</strong>
                </div>
                {o.quote && <div style={{ fontSize: '0.82rem', marginTop: 4 }}>“{o.quote}”</div>}
                {o.custodians?.length > 0 && <div style={{ fontSize: '0.8rem', color: '#b91c1c', marginTop: 4 }}>Custodians: {o.custodians.join(', ')}</div>}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
