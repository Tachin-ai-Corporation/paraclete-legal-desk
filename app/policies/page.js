'use client';

import React, { useEffect, useState } from 'react';
import { useCopilot } from '@/components/CopilotContext.jsx';

export default function PoliciesPage() {
  const { setViewContext } = useCopilot();
  const [policies, setPolicies] = useState([]);
  const [kbDocs, setKbDocs] = useState([]);

  useEffect(() => {
    setViewContext({ page: 'policies', label: 'Legal Policies & Playbooks' });
    fetch('/api/v1/policies')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          setPolicies(d.policies || []);
          setKbDocs(d.kbDocs || []);
        }
      });
  }, [setViewContext]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div>
        <h1 style={{ margin: 0, fontSize: '1.5rem' }}>Legal Governance Policies & Synced Playbooks</h1>
        <div style={{ color: 'var(--muted)', fontSize: '0.9rem', marginTop: 4 }}>
          Code-enforced counsel gates and read-only playbook snapshots
        </div>
      </div>

      <div style={{ display: 'grid', gap: 12 }}>
        {policies.map((p) => (
          <div key={p.id} style={{ padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>{p.name}</strong>
              <code style={{ fontSize: '0.78rem' }}>{p.id}</code>
            </div>
            <div style={{ fontSize: '0.88rem', color: 'var(--muted)', marginTop: 4 }}>{p.description}</div>
            <div style={{ fontSize: '0.8rem', marginTop: 8 }}>
              Framework: <strong>{p.framework}</strong> · Block auto-reply: <strong>{String(p.guardrails?.blockAutoReply !== false)}</strong> · Approver: <strong>{p.guardrails?.requireApproverRole || 'counsel'}</strong>
            </div>
          </div>
        ))}
      </div>

      <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)' }}>
        <h2 style={{ margin: '0 0 10px', fontSize: '1.05rem' }}>Synced Read-Only Playbook Docs</h2>
        {kbDocs.length === 0 ? (
          <div style={{ color: 'var(--muted)', fontSize: '0.86rem' }}>No Google Docs playbooks synced yet. Use <code>legal-policy sync-doc &lt;doc-id&gt;</code>.</div>
        ) : (
          kbDocs.map((d) => (
            <div key={d.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
              <strong>{d.title}</strong> · <code>{d.id}</code> · {d.length} chars · Synced {d.syncedAt}
            </div>
          ))
        )}
      </section>
    </div>
  );
}
