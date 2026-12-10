'use client';

import { useEffect, useState, useCallback } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useCopilot, useReportCopilotContext } from '@/components/CopilotContext.jsx';
import { SafeMarkdown } from '@/components/SafeMarkdown.jsx';
import {
  MATTER_TYPE_LABELS,
  driveDocUrl,
  formatAgoLong,
  friendlyAuditAction,
  matterStatusMeta,
  playbookMeta,
  riskMeta,
  visiblePolicyLabels,
} from '@/lib/ui-labels.js';

export default function MatterCockpitPage() {
  const { id } = useParams();
  const copilot = useCopilot();
  const [boot, setBoot] = useState(null);
  const [data, setData] = useState(null);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [composerTab, setComposerTab] = useState('reply');
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [seededDraftKey, setSeededDraftKey] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [wakeOnNote, setWakeOnNote] = useState(true);
  const [saveAsPrecedent, setSaveAsPrecedent] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [bRes, mRes, eRes] = await Promise.all([
        boot ? Promise.resolve(boot) : fetch('/api/v1/bootstrap').then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/v1/matters/${encodeURIComponent(id)}`).then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/v1/audit/events?matterId=${encodeURIComponent(id)}&limit=50`).then((r) => (r.ok ? r.json() : null)),
      ]);
      if (!boot && bRes) setBoot(bRes);
      if (mRes?.matter) {
        setData(mRes);
      } else {
        setNotice({ type: 'danger', text: 'Matter not found' });
      }
      if (eRes?.events) setEvents(eRes.events);
    } finally {
      setLoading(false);
    }
  }, [id, boot]);

  useEffect(() => {
    refresh();
    const onRefresh = () => refresh();
    window.addEventListener('legal-desk:refresh', onRefresh);
    return () => window.removeEventListener('legal-desk:refresh', onRefresh);
  }, [refresh]);

  const matter = data?.matter || null;
  const activeDraft = matter?.activeDraft || matter?.latestDraft || null;
  const draftKey = activeDraft?.body ? `${matter.id}:${activeDraft.revision || 1}` : '';

  useEffect(() => {
    if (draftKey && draftKey !== seededDraftKey) {
      setDraftSubject(activeDraft.subject || '');
      setDraftBody(activeDraft.body || '');
      setSeededDraftKey(draftKey);
    }
  }, [draftKey, seededDraftKey, activeDraft]);

  useReportCopilotContext(
    matter
      ? {
          page: 'matter',
          matterId: matter.id,
          matterNumber: matter.matterNumber,
          label: `${matter.matterNumber} · ${matter.subject}`,
        }
      : { page: 'matter', matterId: id, label: `Matter ${id}` },
  );

  async function decide(payload, successMsg = 'Decision recorded.') {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/matters/${encodeURIComponent(id)}/decisions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setNotice({
        type: 'success',
        text: json.promotedPrecedent
          ? `${successMsg} Promoted sanitized precedent (${json.promotedPrecedent.id}).`
          : successMsg,
      });
      await refresh();
      window.dispatchEvent(new CustomEvent('legal-desk:refresh'));
    } catch (err) {
      setNotice({ type: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function patchMatter(fields) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/matters/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(fields),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Update failed');
      await refresh();
      window.dispatchEvent(new CustomEvent('legal-desk:refresh'));
    } catch (err) {
      setNotice({ type: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function submitNote(e) {
    e.preventDefault();
    if (!noteBody.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/matters/${encodeURIComponent(id)}/notes`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body: noteBody, wakeAgent: wakeOnNote }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to add note');
      setNoteBody('');
      setNotice({ type: 'success', text: wakeOnNote ? `Internal note saved & ${agentName} notified.` : 'Internal note saved.' });
      await refresh();
    } catch (err) {
      setNotice({ type: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  function askCopilot(promptText) {
    if (!copilot) return;
    copilot.setIsOpen(true);
    if (promptText && canEdit) {
      copilot.sendMessage(promptText);
    }
  }

  if (loading && !matter) return <div className="empty-state">Loading Counsel Cockpit…</div>;
  if (!matter) return <div className="alert alert-danger"><div>{notice?.text || 'Matter not found'}</div></div>;

  const interactions = data?.interactions || [];
  const obligations = data?.obligations || [];
  const prep = matter.prepBundle || {};
  const questions = prep.questionsForCounsel || [];
  const redlinePkg = prep.redlinePackage || null;
  const redlines = matter.redlines || [];
  const pendingRedlines = redlines.filter((r) => !r.status || r.status === 'pending');
  const extractedEntries = prep.extractedFields && typeof prep.extractedFields === 'object'
    ? Object.entries(prep.extractedFields).filter(([, v]) => v !== null && v !== undefined && v !== '')
    : [];

  const canEdit = boot?.actor?.role === 'counsel' || boot?.actor?.role === 'admin';
  const agentName = boot?.org?.agentName || boot?.agentName || 'Legal Advisor';
  const st = matterStatusMeta(matter);
  const rk = riskMeta(matter.riskLevel);
  const pb = playbookMeta(matter.playbookStatus);
  const polLabels = visiblePolicyLabels(matter.matchedPolicies);
  const herPct = Math.round((matter.metrics?.her || 0) * 1000) / 10;
  const team = boot?.team || [];
  const ownerEmail = String(matter.assigneeEmail || '').toLowerCase();
  const draftEdited = activeDraft && draftBody.trim() !== String(activeDraft.body || '').trim();
  const isClosed = matter.status === 'closed' || matter.status === 'executed_vault';

  const docLinks = [];
  const seenDocIds = new Set();
  const pushDoc = (label, rawId) => {
    if (!rawId || seenDocIds.has(rawId)) return;
    seenDocIds.add(rawId);
    const url = driveDocUrl(rawId);
    if (url) docLinks.push({ label, id: rawId, url });
  };
  pushDoc('Original Source Doc', redlinePkg?.sourceDoc);
  pushDoc('Agent Redlined Copy', redlinePkg?.proposedDoc);
  pushDoc('Counsel Review Memo', redlinePkg?.memoDoc);
  (matter.driveDocIds || []).forEach((dId, i) => pushDoc(`Attached Doc ${i + 1}`, dId));

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <Link href="/" className="crumb">← Unified @legal Queue · {MATTER_TYPE_LABELS[matter.matterType] || matter.matterType}</Link>
          <h1>
            <span className="mono" style={{ marginRight: 10 }}>{matter.matterNumber}</span>
            {matter.subject}
          </h1>
          <div className="summary-chips" style={{ marginTop: 10 }}>
            <span className={`pill ${st.pillClass}`}>{st.label}</span>
            <span className={`pill ${rk.pillClass}`}>{rk.label}</span>
            <span className={`pill ${pb.pillClass}`}>{pb.label}</span>
            {matter.requester?.email && (
              <span className="chip">
                {matter.requester?.name ? `${matter.requester.name} · ` : ''}
                <code>{matter.requester.email}</code>
              </span>
            )}
            <span className="chip" title={matter.lastActionAt ? new Date(matter.lastActionAt).toLocaleString() : ''}>
              <strong>{formatAgoLong(matter.ageMs)}</strong>
              <span>· {matter.lastAction?.label || 'Inbound'}</span>
            </span>
            <span className={`her-pill ${matter.metrics?.passes5Percent !== false ? 'is-pass' : 'is-warn'}`}>
              HER {herPct}% ({matter.metrics?.humanActions || 0}/{matter.metrics?.totalActions || 0} actions)
            </span>
          </div>
        </div>

        {canEdit && (
          <div className="row">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => askCopilot('')}>
              Ask {agentName}
            </button>
            {isClosed ? (
              <button type="button" disabled={busy} className="btn btn-secondary btn-sm" onClick={() => decide({ decision: 'reopen' }, 'Matter reopened.')}>
                Reopen Matter
              </button>
            ) : (
              <>
                <button type="button" disabled={busy} className="btn btn-secondary btn-sm" onClick={() => decide({ decision: 'quarantine' }, 'Matter quarantined.')}>
                  Quarantine
                </button>
                <button type="button" disabled={busy} className="btn btn-primary btn-sm" onClick={() => decide({ decision: 'close' }, 'Matter closed.')}>
                  ✓ Close Matter
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {notice && (
        <div className={`alert alert-${notice.type}`}>
          <div>{notice.text}</div>
        </div>
      )}

      {matter.promptInjectionHit && (
        <div className="alert alert-danger">
          <div>
            <strong>Security Quarantine:</strong> Prompt-injection or bypass language detected in inbound content. Outbound replies remain blocked pending admin review.
          </div>
        </div>
      )}

      {(matter.status === 'new' || matter.status === 'agent_preparing') && (
        <div className="alert alert-info">
          <div className="row" style={{ gap: 10 }}>
            <span className="copilot-dots" aria-hidden="true"><span /><span /><span /></span>
            <span>
              <strong>{agentName} is preparing this matter</strong> — reading source docs, verifying verbatim quotes, and staging 1-click counsel decisions.
            </span>
          </div>
        </div>
      )}

      <div className="detail-grid">
        <div className="stack">
          {questions.length > 0 && (
            <div className="card stack">
              <div className="between">
                <h3>1-Click Counsel Decisions</h3>
                <span className="badge">{questions.filter((q) => q.selectedOptionId).length}/{questions.length} decided</span>
              </div>
              {questions.map((q) => (
                <div key={q.id} className="redline-card">
                  <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>{q.prompt}</div>
                  <div className="row">
                    {(q.options || []).map((opt) => {
                      const isRec = q.recommendedOptionId === opt.id;
                      const isSel = q.selectedOptionId === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={busy || !canEdit}
                          className={`btn btn-sm ${isSel ? 'btn-primary' : (isRec ? 'btn-secondary' : 'btn-ghost')}`}
                          onClick={() => decide({ questionId: q.id, optionId: opt.id, wakeAgent: true })}
                        >
                          {opt.label || opt.id}
                          {isRec && !isSel ? ' · Recommended' : ''}
                          {isSel ? ' ✓' : ''}
                        </button>
                      );
                    })}
                  </div>
                  {q.selectedOptionId && (
                    <div className="muted" style={{ fontSize: '0.78rem' }}>
                      Decided by <strong>{q.decidedBy}</strong> {q.decidedAt ? `· ${new Date(q.decidedAt).toLocaleString()}` : ''}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="card stack">
            <div className="between">
              <h3>Agent Legal Prep Summary</h3>
              {prep.preparedBy && <span className="hint">Prepared by {prep.preparedBy}</span>}
            </div>
            <SafeMarkdown>{prep.executiveSummary || matter.summary || `Pending ${agentName} triage…`}</SafeMarkdown>

            {matter.aiTriage?.missingExhibits?.length > 0 && (
              <div className="alert alert-warning">
                <div>
                  <strong>Missing Exhibits Detected:</strong> {matter.aiTriage.missingExhibits.join(', ')}
                </div>
              </div>
            )}

            {extractedEntries.length > 0 && (
              <div className="summary-chips">
                {extractedEntries.map(([k, v]) => (
                  <span key={k} className="chip">
                    <span className="muted">{k}:</span>
                    <strong>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</strong>
                  </span>
                ))}
              </div>
            )}

            {docLinks.length > 0 && (
              <div className="doc-bar">
                {docLinks.map((d) => (
                  <a key={d.id} href={d.url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-xs">
                    {d.label} ↗
                  </a>
                ))}
              </div>
            )}
          </div>

          {(redlinePkg || redlines.length > 0) && (
            <div className="card stack">
              <div className="between">
                <div className="row" style={{ gap: 8 }}>
                  <h3>Clause Redline Package</h3>
                  {redlinePkg?.quotesVerified && <span className="pill pill-running">Quotes Verified ✓</span>}
                  {Number(redlinePkg?.commentsCount) > 0 && (
                    <span className="badge">{redlinePkg.commentsCount} anchored comments</span>
                  )}
                </div>
                {canEdit && pendingRedlines.length > 1 && (
                  <button
                    type="button"
                    disabled={busy}
                    className="btn btn-primary btn-xs"
                    onClick={() => decide({ decision: 'redline_decision_all', status: 'accepted' }, 'Accepted all pending redlines.')}
                  >
                    ✓ Accept All Pending ({pendingRedlines.length})
                  </button>
                )}
              </div>

              {redlinePkg?.diffSummary && <SafeMarkdown>{redlinePkg.diffSummary}</SafeMarkdown>}

              {redlines.map((r) => {
                const rm = riskMeta(r.severity);
                return (
                  <div key={r.id} className="redline-card">
                    <div className="between">
                      <div className="row" style={{ gap: 8 }}>
                        <strong>{r.clause}</strong>
                        <span className={`pill ${rm.pillClass}`}>{rm.label}</span>
                        <span className={`pill ${r.status === 'accepted' ? 'pill-running' : (r.status === 'rejected' ? 'pill-failed' : 'pill-subtle')}`}>
                          {r.status || 'pending'}
                        </span>
                      </div>
                      {canEdit && (
                        <div className="row" style={{ gap: 6 }}>
                          <button
                            type="button"
                            disabled={busy}
                            className={`btn btn-xs ${r.status === 'accepted' ? 'btn-primary' : 'btn-secondary'}`}
                            onClick={() => decide({ decision: 'redline_decision', redlineId: r.id, status: 'accepted' })}
                          >
                            ✓ Accept
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            className={`btn btn-xs ${r.status === 'rejected' ? 'btn-danger' : 'btn-ghost'}`}
                            onClick={() => decide({ decision: 'redline_decision', redlineId: r.id, status: 'rejected' })}
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>

                    {(r.currentText || r.proposedText) && (
                      <div className="redline-diff">
                        {r.currentText && (
                          <div className="redline-box redline-current">
                            <span className="redline-label">Counterparty Text</span>
                            {r.currentText}
                          </div>
                        )}
                        {r.proposedText && (
                          <div className="redline-box redline-proposed">
                            <span className="redline-label">Proposed Position</span>
                            {r.proposedText}
                          </div>
                        )}
                      </div>
                    )}

                    {r.fallbackText && (
                      <div className="muted" style={{ fontSize: '0.82rem' }}>
                        <strong>Fallback:</strong> {r.fallbackText}
                      </div>
                    )}
                    {r.sourceQuote && (
                      <div className="muted" style={{ fontSize: '0.82rem' }}>
                        <strong>Verified quote:</strong> “{r.sourceQuote}”
                      </div>
                    )}
                    {r.reason && <div style={{ fontSize: '0.86rem' }}>{r.reason}</div>}
                  </div>
                );
              })}
            </div>
          )}

          {canEdit && (
            <div className="card stack">
              <div className="between">
                <div className="picker-tabs">
                  <button
                    type="button"
                    className={`picker-tab ${composerTab === 'reply' ? 'is-active' : ''}`}
                    onClick={() => setComposerTab('reply')}
                  >
                    Counsel-Gated Outbound Reply
                  </button>
                  <button
                    type="button"
                    className={`picker-tab ${composerTab === 'note' ? 'is-active' : ''}`}
                    onClick={() => setComposerTab('note')}
                  >
                    Internal Counsel Note ({interactions.filter((i) => i.kind === 'internal_note').length})
                  </button>
                </div>
                {composerTab === 'note' && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => setNoteBody((b) => (b ? `${b}\n@legal ` : '@legal '))}
                  >
                    + Mention @legal
                  </button>
                )}
              </div>

              {composerTab === 'reply' ? (
                !activeDraft ? (
                  <div className="muted" style={{ fontSize: '0.88rem' }}>
                    No outbound reply draft staged yet. Ask <strong>{agentName}</strong> in the Copilot drawer or wait for triage to finish.
                  </div>
                ) : (
                  <div className="stack">
                    <div className="draft-banner">
                      <span>
                        Draft Rev {activeDraft.revision || 1} ({activeDraft.status}) to <code>{activeDraft.to || matter.requester?.email || 'counterparty'}</code>
                      </span>
                      {draftEdited && (
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() => {
                            setDraftSubject(activeDraft.subject || '');
                            setDraftBody(activeDraft.body || '');
                          }}
                        >
                          Restore AI draft
                        </button>
                      )}
                    </div>
                    <input
                      className="input"
                      value={draftSubject}
                      onChange={(e) => setDraftSubject(e.target.value)}
                      placeholder="Reply subject"
                      disabled={busy || activeDraft.status === 'sent'}
                    />
                    <textarea
                      className="textarea"
                      style={{ minHeight: 165 }}
                      value={draftBody}
                      onChange={(e) => setDraftBody(e.target.value)}
                      disabled={busy || activeDraft.status === 'sent'}
                    />
                    <label className="row" style={{ gap: 8, fontSize: '0.84rem', color: 'var(--muted)' }}>
                      <input type="checkbox" checked={saveAsPrecedent} onChange={(e) => setSaveAsPrecedent(e.target.checked)} />
                      <span>Save sanitized approved answer into Company Precedent Bank on send</span>
                    </label>
                    <div className="between">
                      <span className="hint">
                        {draftEdited ? 'Minor edits delta-tracked for HER accuracy' : 'Zero manual rewrite required'}
                      </span>
                      <div className="row">
                        <button
                          type="button"
                          disabled={busy || activeDraft.status === 'sent'}
                          className="btn btn-ghost btn-sm"
                          onClick={() => decide({ decision: 'reject_draft', wakeAgent: true }, `Draft rejected; ${agentName} notified to revise.`)}
                        >
                          Reject &amp; Revise
                        </button>
                        <button
                          type="button"
                          disabled={busy || activeDraft.status === 'approved' || activeDraft.status === 'sent'}
                          className="btn btn-secondary btn-sm"
                          onClick={() => decide({ decision: 'approve_draft', editedBody: draftEdited ? draftBody : undefined, editedSubject: draftSubject, saveAsPrecedent }, 'Draft approved.')}
                        >
                          Approve Only
                        </button>
                        <button
                          type="button"
                          disabled={busy || activeDraft.status === 'sent'}
                          className="btn btn-primary btn-sm"
                          onClick={() => decide({ decision: 'approve_draft', editedBody: draftEdited ? draftBody : undefined, editedSubject: draftSubject, sendImmediately: true, saveAsPrecedent }, 'Approved & dispatched outbound reply.')}
                        >
                          1-Click Approve &amp; Send
                        </button>
                      </div>
                    </div>
                  </div>
                )
              ) : (
                <form onSubmit={submitNote} className="stack">
                  <textarea
                    className="textarea"
                    rows={4}
                    value={noteBody}
                    onChange={(e) => setNoteBody(e.target.value)}
                    placeholder={`Add private counsel note (mention @legal or check wake box to instruct ${agentName})…`}
                  />
                  <div className="between">
                    <label className="row" style={{ gap: 8, fontSize: '0.84rem', color: 'var(--muted)' }}>
                      <input type="checkbox" checked={wakeOnNote} onChange={(e) => setWakeOnNote(e.target.checked)} />
                      <span>Wake {agentName} with this note</span>
                    </label>
                    <button type="submit" disabled={busy || !noteBody.trim()} className="btn btn-primary btn-sm">
                      Save Internal Note
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          <div className="card stack">
            <h3>Matter Timeline &amp; Communications ({interactions.length})</h3>
            {interactions.map((it) => (
              <div
                key={it.id}
                className={`msg-card ${it.kind === 'internal_note' ? 'msg-note' : (it.kind === 'outbound_reply' ? 'msg-out' : 'msg-in')}`}
              >
                <div className="between" style={{ marginBottom: 6 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <strong>
                      {it.kind === 'internal_note' ? 'Internal Note' : (it.kind === 'outbound_reply' ? 'Approved Reply' : 'Inbound')}
                      {' · '}
                      {it.fromEmail || it.authorEmail || 'system'}
                    </strong>
                    <span className={`scope-pill ${it.kind === 'inbound_email' ? 'scope-external' : 'scope-internal'}`}>
                      {it.kind === 'inbound_email' ? 'External' : 'Internal'}
                    </span>
                    {it.deliveryTransport && <span className="badge">{it.deliveryTransport}</span>}
                  </div>
                  <span className="muted" style={{ fontSize: '0.78rem' }}>
                    {it.createdAt ? new Date(it.createdAt).toLocaleString() : ''}
                  </span>
                </div>
                <pre className="msg-body">{it.textBody || it.body}</pre>
              </div>
            ))}
          </div>
        </div>

        <div className="stack">
          <div className="card stack">
            <div className="field">
              <div className="between">
                <span className="field-label">Assigned Counsel</span>
                {canEdit && boot?.actor?.email && ownerEmail !== boot.actor.email && (
                  <button type="button" className="link-btn" disabled={busy} onClick={() => patchMatter({ assigneeEmail: 'me' })}>
                    Assign to me
                  </button>
                )}
              </div>
              <select
                className="select"
                value={ownerEmail}
                disabled={busy || !canEdit}
                onChange={(e) => patchMatter({ assigneeEmail: e.target.value || null })}
              >
                <option value="">Unassigned</option>
                {team.map((tm) => (
                  <option key={tm.email} value={tm.email}>{tm.name}</option>
                ))}
                {ownerEmail && !team.some((tm) => tm.email === ownerEmail) && (
                  <option value={ownerEmail}>{ownerEmail}</option>
                )}
              </select>
            </div>

            <div className="field-row">
              <label className="field">
                <span>Priority</span>
                <select className="select" value={matter.priority || 'medium'} disabled={busy || !canEdit} onChange={(e) => patchMatter({ priority: e.target.value })}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </label>
              <label className="field">
                <span>Risk Tier</span>
                <select className="select" value={matter.riskLevel || 'medium'} disabled={busy || !canEdit} onChange={(e) => patchMatter({ riskLevel: e.target.value })}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
              </label>
            </div>

            <label className="field">
              <span>Matter Stream</span>
              <select className="select" value={matter.matterType || 'general'} disabled={busy || !canEdit} onChange={(e) => patchMatter({ matterType: e.target.value })}>
                {Object.entries(MATTER_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="card stack">
            <div className="between">
              <h3>Grounded Company Knowledge</h3>
              <Link href="/knowledge" className="link-btn">Open KB →</Link>
            </div>
            {Array.isArray(matter.matchedKnowledge) && matter.matchedKnowledge.length > 0 ? (
              matter.matchedKnowledge.map((k) => {
                const docHref = k.driveId ? driveDocUrl(k.driveId) : '';
                return (
                  <div key={k.id} className="kb-hit-row">
                    <div className="between">
                      <div className="row" style={{ gap: 6 }}>
                        <span className={`pill ${k.hitType === 'precedent' ? 'pill-running' : 'pill-cyan'}`}>{k.hitType}</span>
                        <span className="badge">{k.category}</span>
                        {k.isStale && <span className="badge badgeWarn">Stale ({k.ageDays}d)</span>}
                      </div>
                      {docHref && (
                        <a href={docHref} target="_blank" rel="noopener noreferrer" className="link-btn">
                          Doc ↗
                        </a>
                      )}
                    </div>
                    <strong style={{ fontSize: '0.86rem' }}>{k.title}</strong>
                    {k.snippet && <div className="muted" style={{ fontSize: '0.8rem' }}>{k.snippet}</div>}
                    {k.approvedBy && <div className="hint">Approved by {k.approvedBy}{k.sourceRef ? ` · ${k.sourceRef}` : ''}</div>}
                  </div>
                );
              })
            ) : (
              <div className="muted" style={{ fontSize: '0.84rem' }}>No Company Knowledge matches linked at intake.</div>
            )}
          </div>

          <div className="card stack">
            <div className="between">
              <h3>Obligations &amp; Holds ({obligations.length})</h3>
              <Link href="/obligations" className="link-btn">View all →</Link>
            </div>
            {obligations.length === 0 ? (
              <div className="muted" style={{ fontSize: '0.84rem' }}>No contractual obligations or holds recorded on this matter.</div>
            ) : (
              obligations.map((o) => (
                <div key={o.id} className="kb-hit-row">
                  <div className="row" style={{ gap: 6 }}>
                    <span className={`pill ${o.kind === 'litigation_hold' ? 'pill-failed' : 'pill-busy'}`}>{o.kind}</span>
                    <span className="badge">{o.status}</span>
                  </div>
                  <strong style={{ fontSize: '0.86rem' }}>{o.title}</strong>
                  <div className="muted" style={{ fontSize: '0.8rem' }}>
                    {o.noticeDate || o.dueDate ? `Due/Notice: ${o.noticeDate || o.dueDate}` : 'No date'}
                    {o.section ? ` · ${o.section}` : ''}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="card stack">
            <h3>Policy Guardrails &amp; Audit Trace</h3>
            {polLabels.length > 0 ? (
              <div className="summary-chips">
                {polLabels.map((lbl) => (
                  <span key={lbl} className="badge badgeWarn">{lbl}</span>
                ))}
              </div>
            ) : (
              <div className="muted" style={{ fontSize: '0.84rem' }}>Standard counsel HITL gate enforced.</div>
            )}
            <details className="disclosure">
              <summary>
                <span>Audit events ({events.length})</span>
                <span className="hint">SHA-256 verified</span>
              </summary>
              <div className="disclosure-body stack-sm">
                {events.map((ev) => (
                  <div key={ev.eventId} style={{ fontSize: '0.78rem', borderBottom: '1px solid var(--border)', paddingBottom: 6 }}>
                    <div><strong>{friendlyAuditAction(ev.action)}</strong> · {ev.actor}</div>
                    <div className="muted">{ev.timestamp ? new Date(ev.timestamp).toLocaleString() : ''}</div>
                  </div>
                ))}
              </div>
            </details>
          </div>
        </div>
      </div>
    </div>
  );
}
