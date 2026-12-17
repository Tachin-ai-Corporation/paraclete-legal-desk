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
  isSignalTag,
  matterStatusMeta,
  playbookMeta,
  riskMeta,
  tagLabel,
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
  const [msg, setMsg] = useState(null);
  const [tab, setTab] = useState('reply');
  const [body, setBody] = useState('');
  const [seededDraftKey, setSeededDraftKey] = useState('');
  const [saveAsPrecedent, setSaveAsPrecedent] = useState(false);
  const [newTag, setNewTag] = useState('');

  const load = useCallback(async () => {
    try {
      const [bRes, mRes, eRes] = await Promise.all([
        boot ? Promise.resolve(boot) : fetch('/api/v1/bootstrap').then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/v1/matters/${encodeURIComponent(id)}`).then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/v1/audit/events?matterId=${encodeURIComponent(id)}&limit=50`).then((r) => (r.ok ? r.json() : null)),
      ]);
      if (!boot && bRes) setBoot(bRes);
      if (mRes?.matter) setData(mRes);
      else setMsg({ type: 'danger', text: 'Matter not found' });
      if (eRes?.events) setEvents(eRes.events);
    } finally {
      setLoading(false);
    }
  }, [id, boot]);

  useEffect(() => {
    load();
    const onRefresh = () => load();
    window.addEventListener('legal-desk:refresh', onRefresh);
    return () => window.removeEventListener('legal-desk:refresh', onRefresh);
  }, [load]);

  const m = data?.matter || null;
  const activeDraft = m?.activeDraft || m?.latestDraft || null;
  const draftKey = activeDraft?.body ? `${m.id}:${activeDraft.revision || 1}` : '';

  useEffect(() => {
    if (draftKey && draftKey !== seededDraftKey && !body.trim()) {
      setBody(activeDraft.body);
      setSeededDraftKey(draftKey);
    }
  }, [draftKey, seededDraftKey, body, activeDraft]);

  useReportCopilotContext(
    m
      ? {
          page: 'matter',
          matterId: m.id,
          matterNumber: m.matterNumber,
          label: `${m.matterNumber} · ${m.subject}`,
        }
      : { page: 'matter', matterId: id, label: `Matter ${id}` },
  );

  async function decide(payload, successMsg = 'Decision saved.') {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/v1/matters/${encodeURIComponent(id)}/decisions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setMsg({
        type: 'success',
        text: json.promotedPrecedent
          ? `${successMsg} Promoted sanitized precedent (${json.promotedPrecedent.id}).`
          : (json.submittedPrecedentCandidate
            ? `${successMsg} Sent candidate to Knowledge Desk.`
            : successMsg),
      });
      await load();
      window.dispatchEvent(new CustomEvent('legal-desk:refresh'));
    } catch (e) {
      setMsg({ type: 'danger', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function sendApprovedReply(closeAfter = false) {
    if (!body.trim()) return;
    if (activeDraft) {
      const edited = body.trim() !== String(activeDraft.body || '').trim();
      await decide(
        {
          decision: 'approve_draft',
          editedBody: edited ? body : undefined,
          sendImmediately: true,
          close: closeAfter,
          saveAsPrecedent,
        },
        closeAfter ? 'Reply sent and marked done.' : 'Reply sent.',
      );
      setBody('');
      setSeededDraftKey('');
      return;
    }

    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/v1/matters/${encodeURIComponent(id)}/reply`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body, close: closeAfter }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not send reply');
      setBody('');
      setMsg({ type: 'success', text: closeAfter ? 'Reply sent and marked done.' : 'Reply sent.' });
      await load();
      window.dispatchEvent(new CustomEvent('legal-desk:refresh'));
    } catch (e) {
      setMsg({ type: 'danger', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function postNote() {
    if (!body.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/v1/matters/${encodeURIComponent(id)}/notes`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || 'Failed to add note');
      setBody('');
      setMsg({ type: 'success', text: 'Internal note saved.' });
      await load();
    } catch (e) {
      setMsg({ type: 'danger', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function patchMatter(fields) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/v1/matters/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(fields),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || 'Update failed');
      await load();
      window.dispatchEvent(new CustomEvent('legal-desk:refresh'));
    } catch (e) {
      setMsg({ type: 'danger', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function addTagSubmit(e) {
    e.preventDefault();
    const clean = newTag.trim();
    if (!clean || !m) return;
    const next = [...new Set([...(m.tags || []), clean])];
    setNewTag('');
    await patchMatter({ tags: next });
  }

  async function removeTag(slug) {
    if (!m) return;
    const next = (m.tags || []).filter((t) => t !== slug);
    await patchMatter({ tags: next });
  }

  if (loading && !m) return <div className="empty-state">Loading matter…</div>;
  if (!m) return <div className="alert alert-danger"><div>{msg?.text || 'Matter not found'}</div></div>;

  const interactions = data?.interactions || [];
  const obligations = data?.obligations || [];
  const prep = m.prepBundle || {};
  const questions = prep.questionsForCounsel || [];
  const redlinePkg = prep.redlinePackage || null;
  const redlines = m.redlines || [];
  const pendingRedlines = redlines.filter((r) => !r.status || r.status === 'pending');

  const team = boot?.team || [];
  const ownerEmail = String(m.assigneeEmail || '').toLowerCase();
  const canEdit = boot?.actor?.role === 'counsel' || boot?.actor?.role === 'admin';
  const agentName = boot?.org?.agentName || boot?.agentName || 'Legal Advisor';
  const agentHandle = `@legal`;
  const st = matterStatusMeta(m);
  const polLabels = visiblePolicyLabels(m.matchedPolicies);
  const herPct = Math.round((m.metrics?.her || 0) * 1000) / 10;
  const isClosed = m.status === 'closed' || m.status === 'executed_vault';

  const docLinks = [];
  const seenDocIds = new Set();
  const pushDoc = (label, rawId) => {
    if (!rawId || seenDocIds.has(rawId)) return;
    seenDocIds.add(rawId);
    const url = driveDocUrl(rawId);
    if (url) docLinks.push({ label, id: rawId, url });
  };
  pushDoc('Source Doc', redlinePkg?.sourceDoc);
  pushDoc('Redlined Copy', redlinePkg?.proposedDoc);
  pushDoc('Review Memo', redlinePkg?.memoDoc);
  (m.driveDocIds || []).forEach((dId, i) => pushDoc(`Doc ${i + 1}`, dId));

  const briefText = prep.executiveSummary || m.aiTriage?.summary || m.summary || '';
  const hasReviewAidFooter = /review aid,\s*not legal advice/i.test(briefText.slice(-240));
  const pbMeta = playbookMeta(prep.playbookStatus || m.playbookStatus);
  const rkMeta = riskMeta(m.riskLevel);

  const hasPrepWork = Boolean(
    questions.length
    || redlines.length
    || docLinks.length
    || m.aiTriage?.missingExhibits?.length,
  );

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <Link href="/" className="crumb">← Queue</Link>
          <h1>{m.subject}</h1>
          <div className="summary-chips" style={{ marginTop: 10 }}>
            <span className="mono muted">{m.matterNumber}</span>
            <span className={`pill ${st.pillClass}`}>{st.label}</span>
            {(m.allTags || []).map((t) => (
              <span key={t} className={`tag-chip ${isSignalTag(t) ? 'is-signal' : ''}`}>
                #{tagLabel(t)}
              </span>
            ))}
            {m.requester?.email && (
              <span className="chip">
                {m.requester?.name ? `${m.requester.name} · ` : ''}
                <code>{m.requester.email}</code>
              </span>
            )}
            {m.lastAction && (
              <span className="chip" title={m.lastActionAt ? new Date(m.lastActionAt).toLocaleString() : ''}>
                <span className={`scope-pill ${m.lastAction.scope === 'external' ? 'scope-external' : 'scope-internal'}`}>
                  {m.lastAction.scope === 'external' ? 'External' : 'Internal'}
                </span>
                <strong>{formatAgoLong(m.ageMs)}</strong>
                <span>· {m.lastAction.label}</span>
              </span>
            )}
          </div>
        </div>

        {canEdit && (
          <div className="row">
            {!isClosed ? (
              <>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy}
                  onClick={() => patchMatter({ status: 'closed', resolution: 'completed' })}
                >
                  ✓ Mark Done
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={busy}
                  onClick={() => patchMatter({ status: 'closed', resolution: 'no_action_needed' })}
                >
                  No action needed
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busy}
                onClick={() => patchMatter({ status: 'needs_counsel' })}
              >
                Reopen
              </button>
            )}
          </div>
        )}
      </div>

      {msg && (
        <div className={`alert alert-${msg.type}`}>
          <div>{msg.text}</div>
        </div>
      )}

      {m.promptInjectionHit && (
        <div className="alert alert-danger">
          <div>
            <strong>Security Quarantine:</strong> Prompt-injection or bypass language detected in inbound content. Outbound replies remain blocked pending admin review.
          </div>
        </div>
      )}

      {(m.status === 'new' || m.status === 'agent_preparing') && (
        <div className="alert alert-info">
          <div className="row" style={{ gap: 10 }}>
            <span className="copilot-dots" aria-hidden="true"><span /><span /><span /></span>
            <span>
              <strong>{agentName} is preparing this matter</strong> — reviewing source docs and staging counsel prep below.
            </span>
          </div>
        </div>
      )}

      <div className="detail-grid">
        <div className="stack">
          {briefText && (
            <div className="card stack">
              <div className="between">
                <div className="row" style={{ gap: 8 }}>
                  <h3>Matter Summary</h3>
                  <span className={`pill ${rkMeta.pillClass}`}>{rkMeta.label}</span>
                  <span className={`pill ${pbMeta.pillClass}`}>{pbMeta.label}</span>
                </div>
                {docLinks.length > 0 && (
                  <div className="row" style={{ gap: 6 }}>
                    {docLinks.map((d) => (
                      <a key={d.id} href={d.url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-xs">
                        {d.label} ↗
                      </a>
                    ))}
                  </div>
                )}
              </div>
              <SafeMarkdown className="msg-md">{briefText}</SafeMarkdown>
              {!hasReviewAidFooter && (
                <p className="muted" style={{ fontSize: '0.78rem', margin: 0 }}>
                  Review aid, not legal advice — items marked &ldquo;for counsel&rdquo; require a lawyer&apos;s decision.
                </p>
              )}
            </div>
          )}

          {interactions.map((it) => {
            const isInternal = it.kind === 'internal_note' || it.channel === 'proactive' || it.channel === 'internal';
            const kindLabel = it.channel === 'proactive'
              ? 'Proactive audit'
              : (it.kind === 'internal_note' ? 'Internal note' : (it.kind === 'outbound_reply' ? 'Reply' : 'Inbound'));
            return (
              <div
                key={it.id}
                className={`msg-card ${it.kind === 'internal_note' ? 'msg-note' : (it.kind === 'outbound_reply' ? 'msg-out' : (isInternal ? 'msg-note' : 'msg-in'))}`}
              >
                <div className="between" style={{ marginBottom: 8 }}>
                  <div className="row" style={{ gap: 8 }}>
                    <strong>
                      {kindLabel}
                      {' · '}
                      {it.fromEmail || it.authorEmail || 'system'}
                    </strong>
                    <span className={`scope-pill ${!isInternal && it.kind === 'inbound_email' ? 'scope-external' : 'scope-internal'}`}>
                      {!isInternal && it.kind === 'inbound_email' ? 'External' : 'Internal'}
                    </span>
                  </div>
                  <span className="muted" style={{ fontSize: '0.8rem' }}>
                    {it.createdAt ? new Date(it.createdAt).toLocaleString() : ''}
                  </span>
                </div>
                {isInternal ? (
                  <SafeMarkdown className="msg-md">{it.textBody || it.body || '(empty body)'}</SafeMarkdown>
                ) : (
                  <pre className="msg-body">{it.textBody || it.body || '(empty body)'}</pre>
                )}
              </div>
            );
          })}

          {hasPrepWork && (
            <div className="card stack">
              <div className="between">
                <h3>{agentName} Prep &amp; Redlines</h3>
                <div className="row" style={{ gap: 6 }}>
                  {redlinePkg?.quotesVerified && <span className="pill pill-running">Quotes Verified ✓</span>}
                  {docLinks.map((d) => (
                    <a key={d.id} href={d.url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-xs">
                      {d.label} ↗
                    </a>
                  ))}
                  {copilot && (
                    <button type="button" className="btn btn-ghost btn-xs" onClick={() => copilot.setIsOpen(true)}>
                      Ask {agentName}
                    </button>
                  )}
                </div>
              </div>

              {m.aiTriage?.missingExhibits?.length > 0 && (
                <div className="alert alert-warning">
                  <div>
                    <strong>Missing Exhibits Detected:</strong> {m.aiTriage.missingExhibits.join(', ')}
                  </div>
                </div>
              )}

              {questions.length > 0 && (
                <div className="stack-sm">
                  {questions.map((q) => (
                    <div key={q.id} className="redline-card">
                      <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{q.prompt}</div>
                      <div className="row">
                        {(q.options || []).map((opt) => {
                          const isRec = q.recommendedOptionId === opt.id;
                          const isSel = q.selectedOptionId === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={busy || !canEdit}
                              className={`btn btn-xs ${isSel ? 'btn-primary' : (isRec ? 'btn-secondary' : 'btn-ghost')}`}
                              onClick={() => decide({ questionId: q.id, optionId: opt.id, wakeAgent: true })}
                            >
                              {opt.label || opt.id}
                              {isRec && !isSel ? ' · Recommended' : ''}
                              {isSel ? ' ✓' : ''}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {redlines.length > 0 && (
                <div className="stack-sm">
                  <div className="between">
                    <span className="field-label">Clause Redlines ({redlines.length})</span>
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
                  {redlines.map((r) => {
                    const rm = riskMeta(r.severity);
                    return (
                      <div key={r.id} className="redline-card">
                        <div className="between">
                          <div className="row" style={{ gap: 6 }}>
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
                                <span className="redline-label">Counterparty</span>
                                {r.currentText}
                              </div>
                            )}
                            {r.proposedText && (
                              <div className="redline-box redline-proposed">
                                <span className="redline-label">Proposed</span>
                                {r.proposedText}
                              </div>
                            )}
                          </div>
                        )}
                        {r.reason && <div className="muted" style={{ fontSize: '0.82rem' }}>{r.reason}</div>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {canEdit && (
            <div className="card stack">
              <div className="between">
                <div className="picker-tabs">
                  <button
                    type="button"
                    className={`picker-tab ${tab === 'reply' ? 'is-active' : ''}`}
                    onClick={() => setTab('reply')}
                  >
                    Reply to counterparty
                  </button>
                  <button
                    type="button"
                    className={`picker-tab ${tab === 'note' ? 'is-active' : ''}`}
                    onClick={() => {
                      if (body === activeDraft?.body) setBody('');
                      setTab('note');
                    }}
                  >
                    Internal note
                  </button>
                </div>
                {tab === 'note' && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => setBody((b) => (b ? `${b}\n${agentHandle} ` : `${agentHandle} `))}
                  >
                    + Mention {agentHandle}
                  </button>
                )}
              </div>

              {tab === 'reply' && activeDraft?.body && (
                <div className="draft-banner">
                  <span>Drafted by <strong>{agentName}</strong> — review and edit below, or send as-is.</span>
                  {body.trim() !== activeDraft.body.trim() && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => setBody(activeDraft.body)}
                    >
                      Restore AI draft
                    </button>
                  )}
                </div>
              )}

              <textarea
                className="textarea"
                style={{ minHeight: 145 }}
                placeholder={tab === 'reply'
                  ? `Write counsel-approved reply from ${m.intakeAddress}…`
                  : `Private team note (mention ${agentHandle} to wake ${agentName} with revision instructions)…`}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />

              {tab === 'reply' && (
                <label className="row" style={{ gap: 8, fontSize: '0.84rem', color: 'var(--muted)' }}>
                  <input type="checkbox" checked={saveAsPrecedent} onChange={(e) => setSaveAsPrecedent(e.target.checked)} />
                  <span>Save sanitized approved answer into Company Precedent Bank on send</span>
                </label>
              )}

              <div className="between">
                <span className="hint">
                  {tab === 'reply' ? `From ${m.intakeAddress}` : 'Only visible to your team'}
                </span>
                {tab === 'reply' ? (
                  <div className="row">
                    {activeDraft && activeDraft.status !== 'sent' && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={busy}
                        onClick={() => decide({ decision: 'reject_draft', wakeAgent: true }, `${agentName} notified to revise draft.`)}
                      >
                        Reject Draft
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy || !body.trim()}
                      onClick={() => sendApprovedReply(false)}
                    >
                      Send Reply
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy || !body.trim()}
                      onClick={() => sendApprovedReply(true)}
                    >
                      Send &amp; Mark Done
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy || !body.trim()}
                    onClick={postNote}
                  >
                    Save Note
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="stack">
          <div className="card stack">
            <div className="field">
              <div className="between">
                <span className="field-label">Assigned to</span>
                {canEdit && boot?.actor?.email && ownerEmail !== boot.actor.email && (
                  <button
                    type="button"
                    className="link-btn"
                    disabled={busy}
                    onClick={() => patchMatter({ assigneeEmail: 'me' })}
                  >
                    Assign to me
                  </button>
                )}
              </div>
              {canEdit ? (
                <select
                  className="select"
                  value={ownerEmail}
                  disabled={busy}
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
              ) : (
                <div>{m.assignee?.name || 'Unassigned'}</div>
              )}
            </div>

            <div className="field-row">
              <label className="field">
                <span>Priority</span>
                <select
                  className="select"
                  value={m.priority || 'medium'}
                  disabled={busy || !canEdit}
                  onChange={(e) => patchMatter({ priority: e.target.value })}
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </label>
              <label className="field">
                <span>Status</span>
                <select
                  className="select"
                  value={m.status}
                  disabled={busy || !canEdit}
                  onChange={(e) => patchMatter({ status: e.target.value })}
                >
                  <option value="new">New</option>
                  <option value="agent_preparing">Preparing</option>
                  <option value="needs_counsel">Draft ready</option>
                  <option value="counterparty_waiting">Waiting</option>
                  <option value="reopened">Reopened</option>
                  <option value="quarantine">Quarantined</option>
                  <option value="closed">Done</option>
                </select>
              </label>
            </div>

            <div className="field">
              <span className="field-label">Tags (Type of Work &amp; Signals)</span>
              <div className="tag-bar">
                {(m.allTags || []).map((t) => {
                  const isCustom = (m.tags || []).includes(t);
                  return (
                    <span key={t} className={`tag-chip ${isSignalTag(t) ? 'is-signal' : ''}`}>
                      #{tagLabel(t)}
                      {isCustom && canEdit && (
                        <button
                          type="button"
                          onClick={() => removeTag(t)}
                          style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', padding: '0 2px', fontWeight: 700 }}
                          aria-label={`Remove ${t} tag`}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
              {canEdit && (
                <form onSubmit={addTagSubmit} className="row" style={{ gap: 6, marginTop: 6 }}>
                  <input
                    className="input"
                    style={{ flex: 1, minHeight: 30, padding: '4px 8px', fontSize: '0.8rem' }}
                    placeholder="+ Add tag (e.g. renewal, soc2, dpa)…"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                  />
                  <button type="submit" disabled={busy || !newTag.trim()} className="btn btn-secondary btn-xs">
                    Add
                  </button>
                </form>
              )}
            </div>

            {(m.aiTriage?.summary || m.summary) && (
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                <div className="between" style={{ marginBottom: 4 }}>
                  <span className="field-label">{agentName} Summary</span>
                  <span className={`her-pill ${m.metrics?.passes5Percent !== false ? 'is-pass' : 'is-warn'}`}>
                    HER {herPct}%
                  </span>
                </div>
                <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>{m.aiTriage?.summary || m.summary}</p>
              </div>
            )}

            {polLabels.length > 0 && (
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                <div className="row" style={{ gap: 6 }}>
                  {polLabels.map((lbl) => (
                    <span key={lbl} className="badge badgeWarn">{lbl}</span>
                  ))}
                  {m.blockAutoReply && (
                    <span className="pill pill-failed">Human review required</span>
                  )}
                </div>
              </div>
            )}

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, fontSize: '0.82rem' }} className="muted">
              <div>Inbox: <code>{m.intakeAddress}</code> · Stream: {MATTER_TYPE_LABELS[m.matterType] || m.matterType}</div>
              <div style={{ marginTop: 4 }}>
                Last action: <strong>{m.lastAction?.label || '—'}</strong> ({m.lastAction?.scope || 'external'}) · {formatAgoLong(m.ageMs)}
              </div>
            </div>
          </div>

          {(obligations.length > 0 || (m.matchedKnowledge || []).length > 0) && (
            <details className="disclosure">
              <summary>
                <span>Obligations &amp; Knowledge ({obligations.length + (m.matchedKnowledge?.length || 0)})</span>
                <span className="hint">Details</span>
              </summary>
              <div className="disclosure-body stack-sm">
                {obligations.map((o) => (
                  <div key={o.id} className="kb-hit-row">
                    <div className="row" style={{ gap: 6 }}>
                      <span className={`pill ${o.kind === 'litigation_hold' ? 'pill-failed' : 'pill-busy'}`}>{o.kind}</span>
                      <strong>{o.title}</strong>
                    </div>
                    <div className="muted" style={{ fontSize: '0.78rem' }}>
                      {o.noticeDate || o.dueDate || 'No date'} · {o.status}
                    </div>
                  </div>
                ))}
                {(m.matchedKnowledge || []).map((k) => {
                  const href = k.driveId ? driveDocUrl(k.driveId) : '';
                  return (
                    <div key={k.id} className="kb-hit-row">
                      <div className="between">
                        <span className="badge">{k.hitType} · {k.category}</span>
                        {href && (
                          <a href={href} target="_blank" rel="noopener noreferrer" className="link-btn">Doc ↗</a>
                        )}
                      </div>
                      <strong style={{ fontSize: '0.84rem' }}>{k.title}</strong>
                      {k.snippet && <div className="muted" style={{ fontSize: '0.78rem' }}>{k.snippet}</div>}
                    </div>
                  );
                })}
              </div>
            </details>
          )}

          <details className="disclosure">
            <summary>
              <span>Activity &amp; audit history ({events.length})</span>
              <span className="hint">SHA-256 verified</span>
            </summary>
            <div className="disclosure-body">
              <div className="trace-list">
                {events.map((ev) => (
                  <div key={ev.eventId} className="trace-item">
                    <div className="between">
                      <strong>{friendlyAuditAction(ev.action)}</strong>
                      <span className="muted">{ev.timestamp ? new Date(ev.timestamp).toLocaleString() : ''}</span>
                    </div>
                    <div className="muted">{ev.summary}</div>
                  </div>
                ))}
              </div>
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}
