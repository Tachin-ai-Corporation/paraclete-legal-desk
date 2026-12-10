'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useReportCopilotContext } from '@/components/CopilotContext.jsx';
import { driveDocUrl, friendlyAuditAction } from '@/lib/ui-labels.js';

export default function AuditPage() {
  const [boot, setBoot] = useState(null);
  const [events, setEvents] = useState([]);
  const [policies, setPolicies] = useState([]);
  const [kbDocs, setKbDocs] = useState([]);
  const [verify, setVerify] = useState(null);
  const [stats, setStats] = useState(null);
  const [filterAction, setFilterAction] = useState('');
  const [filterTag, setFilterTag] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const sp = new URLSearchParams({ detail: 'compact', limit: '100' });
    if (filterAction.trim()) sp.set('actionPrefix', filterAction.trim());
    if (filterTag.trim()) sp.set('complianceTag', filterTag.trim());
    const [bRes, eRes, sRes, pRes] = await Promise.all([
      boot ? Promise.resolve(boot) : fetch('/api/v1/bootstrap').then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/v1/audit/events?${sp.toString()}`).then((r) => (r.ok ? r.json() : null)),
      fetch('/api/v1/audit/stats?days=30').then((r) => (r.ok ? r.json() : null)),
      fetch('/api/v1/policies').then((r) => (r.ok ? r.json() : null)),
    ]);
    if (!boot && bRes) setBoot(bRes);
    if (eRes) setEvents(eRes.events || []);
    if (sRes) setStats(sRes);
    if (pRes) {
      setPolicies(pRes.policies || []);
      setKbDocs(pRes.kbDocs || []);
    }
  }, [boot, filterAction, filterTag]);

  useEffect(() => {
    load();
  }, [load]);

  useReportCopilotContext({
    page: 'audit',
    label: 'Security, Policies & Audit',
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

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Security, Policies &amp; Audit</h1>
          <p>
            Code-enforced counsel gates, synced playbook snapshots, and tamper-evident SHA-256 audit ledger.
          </p>
        </div>
        <div className="row">
          <a href="/api/v1/audit/events?format=csv&limit=250" className="btn btn-secondary btn-sm">
            Export CSV
          </a>
          <button type="button" disabled={busy} className="btn btn-primary btn-sm" onClick={verifyChain}>
            Verify SHA-256 Hash Chain
          </button>
        </div>
      </div>

      {verify && (
        <div className={`alert ${verify.verified ? 'alert-success' : 'alert-danger'}`}>
          <div>
            {verify.verified
              ? `Integrity Verified: ${verify.verifiedCount} event(s) across ${verify.days?.length || 0} day(s) intact.`
              : `Hash Chain Failure: ${JSON.stringify(verify.failures)}`}
          </div>
        </div>
      )}

      <div className="card-flush">
        <div className="card-head">
          <h3>Legal Governance Guardrails ({policies.length})</h3>
          <span className="hint">{kbDocs.length} playbook snapshot(s)</span>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Policy</th>
              <th>Framework</th>
              <th>Gate</th>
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
                <td>
                  {p.guardrails?.blockAutoReply !== false
                    ? `${p.guardrails?.requireApproverRole || 'counsel'} approval required`
                    : 'Advisory'}
                </td>
                <td>
                  <button
                    type="button"
                    disabled={!isAdmin || busy}
                    className={`btn btn-xs ${p.enabled !== false ? 'btn-secondary' : 'btn-ghost'}`}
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

      {kbDocs.length > 0 && (
        <div className="card stack">
          <h3>Synced Read-Only Playbook Snapshots ({kbDocs.length})</h3>
          {kbDocs.map((d) => (
            <div key={d.id} className="kb-hit-row">
              <div className="between">
                <a href={driveDocUrl(d.id)} target="_blank" rel="noopener noreferrer">
                  <strong>{d.title}</strong> ↗
                </a>
                <span className="hint">{d.length} chars · Synced {d.syncedAt}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="card-flush">
        <div className="card-head">
          <h3>Activity Log ({stats?.totalEvents ?? events.length} events in 30d · {stats?.totalMatters ?? '—'} matters)</h3>
          <div className="row">
            <input
              className="input"
              style={{ width: 190, minHeight: 32, padding: '4px 10px', fontSize: '0.84rem' }}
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
              <th>Summary</th>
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
