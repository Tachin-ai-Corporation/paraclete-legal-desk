'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useCopilot } from '@/components/CopilotContext.jsx';
import { SafeMarkdown } from '@/components/SafeMarkdown.jsx';
import { MATTER_TYPE_LABELS, STATUS_LABELS, RISK_LABELS, statusBadgeStyle, riskBadgeStyle } from '@/lib/ui-labels.js';

export default function MatterCockpitPage() {
  const { id } = useParams();
  const { setViewContext } = useCopilot();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [saveAsPrecedent, setSaveAsPrecedent] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/matters/${encodeURIComponent(id)}`);
      if (res.ok) {
        const d = await res.json();
        setData(d);
      } else {
        setError('Matter not found');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
  }, [id]);

  useEffect(() => {
    if (data?.matter) {
      setViewContext({
        page: 'matter',
        matterId: data.matter.id,
        label: `${data.matter.matterNumber} · ${data.matter.subject}`,
      });
    }
  }, [data?.matter?.id, data?.matter?.matterNumber, data?.matter?.subject, setViewContext]);

  async function decide(payload) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/v1/matters/${encodeURIComponent(id)}/decisions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function addNote(e) {
    e.preventDefault();
    if (!noteBody.trim()) return;
    setBusy(true);
    try {
      await fetch(`/api/v1/matters/${encodeURIComponent(id)}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: noteBody }),
      });
      setNoteBody('');
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <div style={{ padding: 24 }}>Loading Counsel Cockpit…</div>;
  if (!data?.matter) return <div style={{ padding: 24 }}>{error || 'Matter not found'}</div>;

  const { matter, interactions = [] } = data;
  const prep = matter.prepBundle || {};
  const draft = matter.activeDraft || matter.latestDraft || null;
  const questions = prep.questionsForCounsel || [];
  const redlinePkg = prep.redlinePackage || null;
  const herPct = Math.round((matter.metrics?.her || 0) * 1000) / 10;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: '0.84rem', color: 'var(--muted)', marginBottom: 4 }}>
            <Link href="/">← Unified @legal Queue</Link> · {MATTER_TYPE_LABELS[matter.matterType] || matter.matterType}
          </div>
          <h1 style={{ margin: 0, fontSize: '1.45rem' }}>
            <span style={{ fontFamily: 'monospace', marginRight: 10 }}>{matter.matterNumber}</span>
            {matter.subject}
          </h1>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <span style={{ ...statusBadgeStyle(matter.status), padding: '3px 10px', borderRadius: 999, fontSize: '0.78rem', fontWeight: 600 }}>
              {STATUS_LABELS[matter.status] || matter.status}
            </span>
            <span style={{ ...riskBadgeStyle(matter.riskLevel), padding: '3px 10px', borderRadius: 999, fontSize: '0.78rem', fontWeight: 600 }}>
              {RISK_LABELS[matter.riskLevel] || matter.riskLevel}
            </span>
            <span style={{ padding: '3px 10px', borderRadius: 999, fontSize: '0.78rem', fontWeight: 600, background: matter.metrics?.passes5Percent ? '#ecfdf5' : '#fffbeb', color: matter.metrics?.passes5Percent ? '#047857' : '#b45309', border: '1px solid var(--border)' }}>
              Human Effort Ratio: {herPct}% ({matter.metrics?.humanActions || 0}/{matter.metrics?.totalActions || 0} actions)
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button disabled={busy} className="btn" onClick={() => decide({ decision: 'quarantine' })}>Quarantine</button>
          <button disabled={busy} className="btn" onClick={() => decide({ decision: 'close' })}>Mark Closed</button>
        </div>
      </div>

      {error && (
        <div style={{ padding: 12, borderRadius: 8, background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca' }}>{error}</div>
      )}

      {matter.promptInjectionHit && (
        <div style={{ padding: 14, borderRadius: 10, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontWeight: 600 }}>
          Security Quarantine: Prompt-injection or unauthorized bypass language detected in inbound content. Outbound replies are blocked pending Admin review.
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1.15fr 0.85fr', gap: 20, alignItems: 'start' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)' }}>
            <h2 style={{ margin: '0 0 10px', fontSize: '1.05rem' }}>Agent Legal Prep Summary</h2>
            <SafeMarkdown>{prep.executiveSummary || matter.summary || 'Pending Legal Advisor triage…'}</SafeMarkdown>
            {matter.aiTriage?.missingExhibits?.length > 0 && (
              <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: '#fffbeb', border: '1px solid #fde68a', fontSize: '0.86rem' }}>
                <strong>Missing Exhibits Detected:</strong> {matter.aiTriage.missingExhibits.join(', ')}
              </div>
            )}
            {Array.isArray(matter.matchedKnowledge) && matter.matchedKnowledge.length > 0 && (
              <div style={{ marginTop: 12, padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)' }}>
                <div style={{ fontSize: '0.82rem', fontWeight: 600, marginBottom: 6 }}>
                  Grounded Company Knowledge &amp; Precedents ({matter.matchedKnowledge.length})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {matter.matchedKnowledge.map((k) => (
                    <div key={k.id} style={{ fontSize: '0.82rem' }}>
                      <span style={{ fontWeight: 600 }}>[{k.hitType}:{k.category}] {k.title}</span>
                      {k.isStale && <span style={{ color: '#b45309', marginLeft: 6 }}>(Stale: {k.ageDays}d old — verify before quoting)</span>}
                      {k.approvedBy && <span style={{ color: '#047857', marginLeft: 6 }}>(Approved by {k.approvedBy})</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {(redlinePkg || (matter.redlines || []).length > 0) && (
            <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)' }}>
              <h2 style={{ margin: '0 0 10px', fontSize: '1.05rem' }}>
                Redline Package {redlinePkg?.quotesVerified ? '· Grounded Quotes Verified' : ''}
              </h2>
              {redlinePkg?.diffSummary && <SafeMarkdown>{redlinePkg.diffSummary}</SafeMarkdown>}
              {(redlinePkg?.sourceDoc || redlinePkg?.proposedDoc || redlinePkg?.memoDoc) && (
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 8, fontSize: '0.84rem' }}>
                  {redlinePkg.sourceDoc && <span>Source Doc (Read-Only): <code>{redlinePkg.sourceDoc}</code></span>}
                  {redlinePkg.proposedDoc && <span>Proposed Copy: <code>{redlinePkg.proposedDoc}</code></span>}
                  {redlinePkg.memoDoc && <span>Counsel Memo: <code>{redlinePkg.memoDoc}</code></span>}
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
                {(matter.redlines || []).map((r) => (
                  <div key={r.id} style={{ padding: 12, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong>{r.clause} ({r.severity})</strong>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>{r.status}</span>
                        <button disabled={busy} className="btn" onClick={() => decide({ decision: 'redline_decision', redlineId: r.id, status: 'accepted' })}>Accept</button>
                        <button disabled={busy} className="btn" onClick={() => decide({ decision: 'redline_decision', redlineId: r.id, status: 'rejected' })}>Reject</button>
                      </div>
                    </div>
                    {r.sourceQuote && <div style={{ fontSize: '0.84rem', color: 'var(--muted)', marginTop: 4 }}>Source quote: “{r.sourceQuote}”</div>}
                    {r.reason && <div style={{ fontSize: '0.88rem', marginTop: 4 }}>{r.reason}</div>}
                  </div>
                ))}
              </div>
            </section>
          )}

          <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)' }}>
            <h2 style={{ margin: '0 0 12px', fontSize: '1.05rem' }}>Matter Timeline & Communications</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {interactions.map((it) => (
                <div key={it.id} style={{ padding: 12, borderRadius: 8, border: '1px solid var(--border)', background: it.kind === 'internal_note' ? 'var(--accent-soft)' : 'var(--bg)' }}>
                  <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginBottom: 4 }}>
                    <strong>{it.kind}</strong> · {it.fromEmail || it.authorEmail || 'system'} → {it.toEmail || 'internal'} · {it.createdAt}
                    {it.deliveryTransport ? ` (${it.deliveryTransport})` : ''}
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap', fontSize: '0.88rem' }}>{it.textBody || it.body}</div>
                </div>
              ))}
            </div>
            <form onSubmit={addNote} style={{ marginTop: 12, display: 'flex', gap: 8 }}>
              <input value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="Add internal counsel note…" style={{ flex: 1, padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
              <button disabled={busy || !noteBody.trim()} className="btn">Add Note</button>
            </form>
          </section>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)' }}>
            <h2 style={{ margin: '0 0 10px', fontSize: '1.05rem' }}>1-Click Counsel Decisions</h2>
            {questions.length === 0 ? (
              <div style={{ fontSize: '0.86rem', color: 'var(--muted)' }}>No open counsel decision prompts yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {questions.map((q) => (
                  <div key={q.id} style={{ padding: 12, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)' }}>
                    <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: 8 }}>{q.prompt}</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {(q.options || []).map((opt) => (
                        <button
                          key={opt.id}
                          disabled={busy}
                          className={q.selectedOptionId === opt.id ? 'btn btn-primary' : 'btn'}
                          onClick={() => decide({ questionId: q.id, optionId: opt.id, wakeAgent: true })}
                        >
                          {opt.label || opt.id}
                        </button>
                      ))}
                    </div>
                    {q.selectedOptionId && (
                      <div style={{ marginTop: 6, fontSize: '0.78rem', color: '#047857' }}>
                        Decided: {q.selectedOptionId} by {q.decidedBy}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)' }}>
            <h2 style={{ margin: '0 0 10px', fontSize: '1.05rem' }}>Proposed Outbound Reply Draft</h2>
            {!draft ? (
              <div style={{ fontSize: '0.86rem', color: 'var(--muted)' }}>No outbound reply draft staged.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                  Rev {draft.revision || 1} · Status: <strong>{draft.status}</strong> · To: {draft.to || matter.requester?.email}
                </div>
                <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{draft.subject}</div>
                <div style={{ padding: 12, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', whiteSpace: 'pre-wrap', fontSize: '0.88rem' }}>
                  {draft.body}
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', color: 'var(--muted)' }}>
                  <input type="checkbox" checked={saveAsPrecedent} onChange={(e) => setSaveAsPrecedent(e.target.checked)} />
                  Save sanitized approved answer into Company Precedent Bank on send
                </label>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button disabled={busy || draft.status === 'sent'} className="btn btn-primary" onClick={() => decide({ decision: 'approve_draft', sendImmediately: true, saveAsPrecedent })}>
                    1-Click Approve & Send Reply
                  </button>
                  <button disabled={busy || draft.status === 'approved' || draft.status === 'sent'} className="btn" onClick={() => decide({ decision: 'approve_draft', saveAsPrecedent })}>
                    Approve Only
                  </button>
                  <button disabled={busy || draft.status === 'sent'} className="btn" onClick={() => decide({ decision: 'reject_draft', wakeAgent: true })}>
                    Reject Draft
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
