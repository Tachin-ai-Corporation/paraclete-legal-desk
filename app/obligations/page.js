'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useReportCopilotContext } from '@/components/CopilotContext.jsx';

export default function ObligationsPage() {
  const [obligations, setObligations] = useState([]);
  const [kindFilter, setKindFilter] = useState('');
  const [conflictQuery, setConflictQuery] = useState('');
  const [conflictRes, setConflictRes] = useState(null);
  const [loading, setLoading] = useState(true);

  useReportCopilotContext({ page: 'obligations', label: 'Obligations & Litigation Holds', kindFilter });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (kindFilter) qs.set('kind', kindFilter);
      const res = await fetch(`/api/v1/obligations?${qs.toString()}`);
      if (res.ok) {
        const d = await res.json();
        setObligations(d.obligations || []);
      }
    } finally {
      setLoading(false);
    }
  }, [kindFilter]);

  useEffect(() => {
    load();
  }, [load]);

  async function runConflictCheck(e) {
    e.preventDefault();
    if (!conflictQuery.trim()) return;
    const res = await fetch(`/api/v1/obligations/conflicts?query=${encodeURIComponent(conflictQuery.trim())}`);
    if (res.ok) setConflictRes(await res.json());
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Obligations, Notice Windows &amp; Litigation Holds</h1>
          <p>Auto-renewal windows, 30-day statutory DSAR deadlines, corporate filings, and preservation holds.</p>
        </div>
        <select className="select" style={{ width: 'auto' }} value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
          <option value="">All Kinds</option>
          <option value="renewal">Renewal Windows</option>
          <option value="dsar_deadline">DSAR Deadlines</option>
          <option value="litigation_hold">Litigation Holds</option>
          <option value="obligation">Contractual Obligations</option>
          <option value="filing">Corporate Filings</option>
        </select>
      </div>

      <form onSubmit={runConflictCheck} className="card row" style={{ gap: 10 }}>
        <strong style={{ fontSize: '0.9rem' }}>Litigation-Hold Conflict Check:</strong>
        <input
          className="input"
          style={{ flex: '1 1 260px' }}
          value={conflictQuery}
          onChange={(e) => setConflictQuery(e.target.value)}
          placeholder="Custodian email, account ID, or counterparty name…"
        />
        <button type="submit" className="btn btn-primary btn-sm">Check Conflicts</button>
      </form>

      {conflictRes && (
        <div className={`alert ${conflictRes.hasConflict ? 'alert-danger' : 'alert-success'}`}>
          <div>
            {conflictRes.hasConflict
              ? `CONFLICT DETECTED: ${conflictRes.conflicts.length} active litigation hold(s) block deletion or disposal.`
              : 'Clear — no active preservation or litigation hold conflicts matched.'}
          </div>
        </div>
      )}

      <div className="card-flush">
        <div className="card-head">
          <h3>Tracked Deadlines &amp; Holds ({obligations.length})</h3>
        </div>
        {loading && !obligations.length ? (
          <div className="empty-state">Loading obligations…</div>
        ) : obligations.length === 0 ? (
          <div className="empty-state">No obligations or litigation holds recorded yet.</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Obligation / Hold</th>
                <th>Kind</th>
                <th>Counterparty / Section</th>
                <th>Notice / Due Date</th>
                <th>Status</th>
                <th>Matter</th>
              </tr>
            </thead>
            <tbody>
              {obligations.map((o) => (
                <tr key={o.id}>
                  <td>
                    <strong>{o.title}</strong>
                    {o.quote && <div className="muted" style={{ fontSize: '0.8rem', marginTop: 2 }}>“{o.quote}”</div>}
                    {o.custodians?.length > 0 && (
                      <div style={{ fontSize: '0.8rem', color: 'var(--danger)', marginTop: 2 }}>
                        Custodians: {o.custodians.join(', ')}
                      </div>
                    )}
                  </td>
                  <td><span className={`pill ${o.kind === 'litigation_hold' ? 'pill-failed' : 'pill-cyan'}`}>{o.kind}</span></td>
                  <td>
                    <div>{o.party || 'Internal'}</div>
                    <div className="muted" style={{ fontSize: '0.78rem' }}>{o.section || '—'}</div>
                  </td>
                  <td className="mono">{o.noticeDate || o.dueDate || '—'}</td>
                  <td><span className={`pill ${o.status === 'hold_active' ? 'pill-failed' : 'pill-busy'}`}>{o.status}</span></td>
                  <td>
                    {o.matterId ? (
                      <Link href={`/matters/${encodeURIComponent(o.matterId)}`} className="link-btn">Open →</Link>
                    ) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
