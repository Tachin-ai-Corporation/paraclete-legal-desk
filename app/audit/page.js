'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useReportCopilotContext } from '@/components/CopilotContext.jsx';
import { driveDocUrl, friendlyAuditAction } from '@/lib/ui-labels.js';

export default function AuditPage() {
  const [boot, setBoot] = useState(null);
  const [events, setEvents] = useState([]);
  const [policies, setPolicies] = useState([]);
  const [obligations, setObligations] = useState([]);
  const [kbDocs, setKbDocs] = useState([]);
  const [verify, setVerify] = useState(null);
  const [stats, setStats] = useState(null);
  const [filterAction, setFilterAction] = useState('');
  const [filterTag, setFilterTag] = useState('');
  const [conflictQuery, setConflictQuery] = useState('');
  const [conflictRes, setConflictRes] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const sp = new URLSearchParams({ detail: 'compact', limit: '100' });
    if (filterAction.trim()) sp.set('actionPrefix', filterAction.trim());
    if (filterTag.trim()) sp.set('complianceTag', filterTag.trim());
    const [bRes, eRes, sRes, pRes, oRes] = await Promise.all([
      boot ? Promise.resolve(boot) : fetch('/api/v1/bootstrap').then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/v1/audit/events?${sp.toString()}`).then((r) => (r.ok ? r.json() : null)),
      fetch('/api/v1/audit/stats?days=30').then((r) => (r.ok ? r.json() : null)),
      fetch('/api/v1/policies').then((r) => (r.ok ? r.json() : null)),
      fetch('/api/v1/obligations').then((r) => (r.ok ? r.json() : null)),
    ]);
    if (!boot && bRes) setBoot(bRes);
    if (eRes) setEvents(eRes.events || []);
    if (sRes) setStats(sRes);
    if (pRes) {
      setPolicies(pRes.policies || []);
      setKbDocs(pRes.kbDocs || []);
    }
    if (oRes?.obligations) setObligations(oRes.obligations);
  }, [boot, filterAction, filterTag]);

  useEffect(() => {
    load();
  }, [load]);

  useReportCopilotContext({
    page: 'audit',
    label: 'Security, Holds & Audit',
    filterAction: filterAction.trim(),
    filterTag: filterTag.trim(),
  });

  const isAdmin = boot?.actor?.role === 'admin';

  async function togglePolicy(pol) {
    setBusy(true);
    try {
      await fetch('/api/v1/policies', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...pol, enabled: pol.enabled === false }),
      });
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function verifyChain() {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/audit/verify');
      if (res.ok) setVerify(await res.json());
    } finally {
      setBusy(false);
    }
  }

  async function checkHoldConflict(e) {
    e.preventDefault();
    if (!conflictQuery.trim()) return;
    const res = await fetch(`/api/v1/obligations/conflicts?query=${encodeURIComponent(conflictQuery.trim())}`);
    if (res.ok) setConflictRes(await res.json());
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Security &amp; Audit</h1>
          <p>Compliance policy guardrails, litigation holds &amp; obligations, and tamper-evident activity ledger.</p>
        </div>
        <div className="row">
          <button type="button" disabled={busy} className="btn btn-secondary" onClick={verifyChain}>
            Verify integrity
          </button>
          <a href="/api/v1/audit/events?format=csv&limit=250" className="btn btn-primary">
            Export CSV
          </a>
        </div>
      </div>

      {verify && (
        <div className={`alert ${verify.verified ? 'alert-success' : 'alert-danger'}`}>
          <div>
            <strong>Integrity Check: {verify.verified ? 'Verified' : 'Tamper detected'}</strong> — {verify.verifiedCount} event(s) checked across {verify.days?.length || 0} day(s).
          </div>
        </div>
      )}

      <div className="card-flush">
        <div className="card-head">
          <h3>Compliance policies</h3>
          <span className="hint">{policies.length} packs · {kbDocs.length} playbook snapshot(s)</span>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Policy</th>
              <th>Framework</th>
              <th>Review gate</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            {policies.map((p) => (
              <tr key={p.id}>
                <td>
                  <strong>{p.name}</strong>
                  <div className="muted" style={{ fontSize: '0.8rem' }}>{p.description}</div>
                </td>
                <td><span className="badge">{p.framework}</span></td>
                <td>{p.guardrails?.blockAutoReply !== false ? `${p.guardrails?.requireApproverRole || 'counsel'} required` : 'Advisory'}</td>
                <td>
                  <button
                    type="button"
                    disabled={!isAdmin || busy}
                    className={`btn btn-sm ${p.enabled !== false ? 'badgeOk' : ''}`}
                    onClick={() => togglePolicy(p)}
                  >
                    {p.enabled !== false ? 'Enabled' : 'Disabled'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <details className="disclosure">
        <summary>
          <span>Obligations &amp; litigation holds ({obligations.length})</span>
          <span className="hint">Deadlines &amp; conflict check</span>
        </summary>
        <div className="disclosure-body stack">
          <form onSubmit={checkHoldConflict} className="row" style={{ gap: 8 }}>
            <input
              className="input"
              style={{ flex: '1 1 240px' }}
              value={conflictQuery}
              onChange={(e) => setConflictQuery(e.target.value)}
              placeholder="Check custodian email or party against active litigation holds…"
            />
            <button type="submit" className="btn btn-secondary btn-sm">Check conflicts</button>
          </form>
          {conflictRes && (
            <div className={`alert ${conflictRes.hasConflict ? 'alert-danger' : 'alert-success'}`}>
              <div>
                {conflictRes.hasConflict
                  ? `Hold conflict: ${conflictRes.conflicts.length} active litigation hold(s) block disposal.`
                  : 'No active litigation hold conflict matched.'}
              </div>
            </div>
          )}
          {obligations.length > 0 ? (
            <table className="table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Kind</th>
                  <th>Due / Notice</th>
                  <th>Status</th>
                  <th>Matter</th>
                </tr>
              </thead>
              <tbody>
                {obligations.map((o) => (
                  <tr key={o.id}>
                    <td><strong>{o.title}</strong></td>
                    <td><span className={`pill ${o.kind === 'litigation_hold' ? 'pill-failed' : 'pill-cyan'}`}>{o.kind}</span></td>
                    <td className="mono">{o.noticeDate || o.dueDate || '—'}</td>
                    <td><span className={`pill ${o.status === 'hold_active' ? 'pill-failed' : 'pill-busy'}`}>{o.status}</span></td>
                    <td>{o.matterId ? <Link href={`/matters/${encodeURIComponent(o.matterId)}`} className="link-btn">Open →</Link> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="muted" style={{ fontSize: '0.86rem' }}>No obligations or holds recorded yet.</div>
          )}
          {kbDocs.length > 0 && (
            <div className="stack-sm">
              <span className="field-label">Synced Legal Playbook Docs</span>
              {kbDocs.map((d) => (
                <div key={d.id} className="between" style={{ fontSize: '0.84rem' }}>
                  <a href={driveDocUrl(d.id)} target="_blank" rel="noopener noreferrer">{d.title} ↗</a>
                  <span className="hint">{d.length} chars</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </details>

      <div className="card-flush">
        <div className="card-head">
          <h3>Activity log ({stats?.totalEvents ?? events.length} in 30d)</h3>
          <div className="row">
            <input
              className="input"
              style={{ width: 180, minHeight: 32, padding: '4px 10px', fontSize: '0.84rem' }}
              placeholder="Filter action (matter., knowledge.)"
              value={filterAction}
              onChange={(e) => setFilterAction(e.target.value)}
            />
            <input
              className="input"
              style={{ width: 160, minHeight: 32, padding: '4px 10px', fontSize: '0.84rem' }}
              placeholder="Compliance tag"
              value={filterTag}
              onChange={(e) => setFilterTag(e.target.value)}
            />
          </div>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Event</th>
              <th>Actor</th>
              <th>Matter</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.eventId}>
                <td className="mono" style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>
                  {e.timestamp ? new Date(e.timestamp).toLocaleString() : '—'}
                </td>
                <td>
                  <strong>{friendlyAuditAction(e.action)}</strong>
                  <div className="mono muted" style={{ fontSize: '0.72rem' }}>seq={e.seq} · {String(e.eventHash || '').slice(0, 10)}…</div>
                </td>
                <td>{e.actor || 'system'}</td>
                <td>
                  {e.matterId ? (
                    <Link href={`/matters/${encodeURIComponent(e.matterId)}`} className="link-btn">
                      {e.matterNumber || e.matterId}
                    </Link>
                  ) : '—'}
                </td>
                <td style={{ fontSize: '0.84rem' }}>{e.line}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
