'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useReportCopilotContext } from '@/components/CopilotContext.jsx';
import { driveDocUrl } from '@/lib/ui-labels.js';

export default function PoliciesPage() {
  const [policies, setPolicies] = useState([]);
  const [kbDocs, setKbDocs] = useState([]);

  useReportCopilotContext({ page: 'policies', label: 'Legal Governance Policies & Playbooks' });

  useEffect(() => {
    fetch('/api/v1/policies')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          setPolicies(d.policies || []);
          setKbDocs(d.kbDocs || []);
        }
      });
  }, []);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Legal Governance Policies &amp; Playbooks</h1>
          <p>Code-enforced counsel review gates and read-only synced Corporate Legal Playbook snapshots.</p>
        </div>
        <Link href="/audit" className="btn btn-secondary btn-sm">Open Audit Ledger →</Link>
      </div>

      <div className="card-flush">
        <div className="card-head">
          <h3>Enforced Policies ({policies.length})</h3>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Policy</th>
              <th>Framework</th>
              <th>Outbound Gate</th>
              <th>Approver</th>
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
                  <span className={`pill ${p.guardrails?.blockAutoReply !== false ? 'pill-busy' : 'pill-running'}`}>
                    {p.guardrails?.blockAutoReply !== false ? 'Human Counsel Required' : 'Advisory'}
                  </span>
                </td>
                <td>{p.guardrails?.requireApproverRole || 'counsel'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card stack">
        <h3>Synced Read-Only Playbook Docs ({kbDocs.length})</h3>
        {kbDocs.length === 0 ? (
          <div className="muted">No Google Docs playbooks synced yet. Use <code>legal-policy sync-doc &lt;doc-id&gt;</code> or the Knowledge page.</div>
        ) : (
          kbDocs.map((d) => (
            <div key={d.id} className="kb-hit-row">
              <div className="between">
                <a href={driveDocUrl(d.id)} target="_blank" rel="noopener noreferrer">
                  <strong>{d.title}</strong> ↗
                </a>
                <span className="hint">{d.length} chars · Synced {d.syncedAt}</span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
