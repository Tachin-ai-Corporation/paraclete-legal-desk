'use client';

import React, { useEffect, useState } from 'react';
import { useCopilot } from '@/components/CopilotContext.jsx';

export default function AuditPage() {
  const { setViewContext } = useCopilot();
  const [events, setEvents] = useState([]);
  const [verifyRes, setVerifyRes] = useState(null);
  const [stats, setStats] = useState(null);

  useEffect(() => {
    setViewContext({ page: 'audit', label: 'SHA-256 Audit Ledger' });
    Promise.all([
      fetch('/api/v1/audit/events?limit=100').then((r) => (r.ok ? r.json() : null)),
      fetch('/api/v1/audit/stats?days=30').then((r) => (r.ok ? r.json() : null)),
    ]).then(([ev, st]) => {
      if (ev) setEvents(ev.events || []);
      if (st) setStats(st);
    });
  }, [setViewContext]);

  async function verifyChain() {
    const res = await fetch('/api/v1/audit/verify');
    if (res.ok) setVerifyRes(await res.json());
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.5rem' }}>Tamper-Evident SHA-256 Audit Ledger</h1>
          <div style={{ color: 'var(--muted)', fontSize: '0.9rem', marginTop: 4 }}>
            30d events: {stats?.totalEvents ?? '—'} · 30d matters: {stats?.totalMatters ?? '—'}
          </div>
        </div>
        <button className="btn btn-primary" onClick={verifyChain}>Verify SHA-256 Hash Chain</button>
      </div>

      {verifyRes && (
        <div style={{ padding: 14, borderRadius: 10, border: '1px solid var(--border)', background: verifyRes.verified ? '#ecfdf5' : '#fef2f2', color: verifyRes.verified ? '#047857' : '#b91c1c', fontWeight: 600 }}>
          {verifyRes.verified
            ? `Hash Chain Verified: ${verifyRes.verifiedCount} event(s) across ${verifyRes.days?.length || 0} day(s) intact.`
            : `Hash Chain Failure: ${JSON.stringify(verifyRes.failures)}`}
        </div>
      )}

      <div style={{ border: '1px solid var(--border)', borderRadius: 12, background: 'var(--surface)', overflow: 'hidden' }}>
        {events.map((e) => (
          <div key={e.eventId} style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', fontSize: '0.84rem' }}>
            <div style={{ fontFamily: 'monospace', fontSize: '0.76rem', color: 'var(--muted)' }}>
              seq={e.seq} · {e.timestamp} · {e.actor} · {e.matterNumber || 'system'} · hash={String(e.eventHash || '').slice(0, 12)}…
            </div>
            <div style={{ marginTop: 2 }}>{e.line}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
