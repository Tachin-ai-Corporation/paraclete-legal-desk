'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useReportCopilotContext } from '@/components/CopilotContext.jsx';
import {
  MATTER_TYPE_LABELS,
  formatAgoLong,
  formatMatterPreview,
  hueFor,
  isSignalTag,
  matterStatusMeta,
  tagLabel,
  visiblePolicyLabels,
} from '@/lib/ui-labels.js';

const VIEWS = [
  { key: 'open', label: 'Open', status: 'new,agent_preparing,needs_counsel,reopened', countKey: 'open', isCount: 'status' },
  { key: 'mine', label: 'Mine', workQueue: 'mine', countKey: 'mine', isCount: 'wq' },
  { key: 'unassigned', label: 'Unassigned', workQueue: 'unassigned', countKey: 'unassigned', isCount: 'wq' },
  { key: 'waiting', label: 'Waiting', status: 'counterparty_waiting', countKey: 'counterparty_waiting', isCount: 'status' },
  { key: 'done', label: 'Done', status: 'executed_vault,closed', countKey: 'closed', isCount: 'status' },
  { key: 'quarantine', label: 'Quarantine', status: 'quarantine', countKey: 'quarantine', isCount: 'status', optional: true },
];

const SORT_OPTIONS = [
  { value: 'aging_desc', label: 'Sort: Longest waiting' },
  { value: 'external_aging_desc', label: 'Sort: Counterparty waiting first' },
  { value: 'recent', label: 'Sort: Newest activity' },
  { value: 'risk_aging', label: 'Sort: Risk & priority' },
];

export default function MattersQueuePage() {
  const router = useRouter();
  const [boot, setBoot] = useState(null);
  const [view, setView] = useState('open');
  const [tagFilter, setTagFilter] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [sort, setSort] = useState('aging_desc');
  const [search, setSearch] = useState('');
  const [data, setData] = useState({ counts: {}, workQueues: {}, byAssignee: {}, tagCounts: {}, matters: [], intakeAddress: '@legal' });
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [newForm, setNewForm] = useState({ title: '', matterType: 'nda', priority: 'medium', requesterEmail: '', summary: '' });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const v = sp.get('view');
    const t = sp.get('tag');
    const asg = sp.get('assignee');
    if (v && VIEWS.some((item) => item.key === v)) setView(v);
    if (t) setTagFilter(t);
    if (asg) setAssigneeFilter(asg);
  }, []);

  const loadMatters = useCallback(async () => {
    try {
      const vObj = VIEWS.find((x) => x.key === view) || VIEWS[0];
      const sp = new URLSearchParams();
      if (vObj.status) sp.set('status', vObj.status);
      if (vObj.workQueue) sp.set('workQueue', vObj.workQueue);
      if (tagFilter) sp.set('tag', tagFilter);
      if (assigneeFilter && !vObj.workQueue) sp.set('assignee', assigneeFilter);
      if (sort) sp.set('sort', sort);
      if (search.trim()) sp.set('q', search.trim());
      sp.set('limit', '100');

      const [bRes, mRes] = await Promise.all([
        boot ? Promise.resolve(boot) : fetch('/api/v1/bootstrap').then((r) => (r.ok ? r.json() : null)),
        fetch(`/api/v1/matters?${sp.toString()}`).then((r) => r.json()),
      ]);
      if (!boot && bRes) setBoot(bRes);
      if (mRes?.error) {
        setError(mRes.error);
      } else {
        setError('');
        setData({
          counts: mRes.counts || {},
          workQueues: mRes.workQueues || {},
          byAssignee: mRes.byAssignee || {},
          tagCounts: mRes.tagCounts || {},
          matters: mRes.matters || [],
          intakeAddress: mRes.intakeAddress || bRes?.org?.intakeAddress || '@legal',
        });
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [view, tagFilter, assigneeFilter, sort, search, boot]);

  useEffect(() => {
    loadMatters();
    const id = setInterval(loadMatters, 20_000);
    const onRefresh = () => loadMatters();
    window.addEventListener('legal-desk:refresh', onRefresh);
    return () => {
      clearInterval(id);
      window.removeEventListener('legal-desk:refresh', onRefresh);
    };
  }, [loadMatters]);

  const currentViewObj = VIEWS.find((v) => v.key === view) || VIEWS[0];
  useReportCopilotContext({
    page: 'queue',
    label: `Queue · ${currentViewObj.label}${tagFilter ? ` · #${tagFilter}` : ''}`,
    view,
    tagFilter,
    assigneeFilter,
    sort,
    search: search.trim(),
  });

  async function syncIntake() {
    setSyncing(true);
    try {
      await fetch('/api/v1/intake', { method: 'POST' });
      await loadMatters();
      window.dispatchEvent(new CustomEvent('legal-desk:refresh'));
    } finally {
      setSyncing(false);
    }
  }

  async function submitCreate(e) {
    e.preventDefault();
    const res = await fetch('/api/v1/matters', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(newForm),
    });
    if (res.ok) {
      setShowCreate(false);
      setNewForm({ title: '', matterType: 'nda', priority: 'medium', requesterEmail: '', summary: '' });
      await loadMatters();
      window.dispatchEvent(new CustomEvent('legal-desk:refresh'));
    }
  }

  async function patchMatter(matterId, patch) {
    setBusyId(matterId);
    try {
      const res = await fetch(`/api/v1/matters/${encodeURIComponent(matterId)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const out = await res.json();
      if (!res.ok) setError(out.error || 'Could not update matter');
      else {
        await loadMatters();
        window.dispatchEvent(new CustomEvent('legal-desk:refresh'));
      }
    } finally {
      setBusyId('');
    }
  }

  function selectView(nextKey) {
    setView(nextKey);
    if (nextKey === 'mine' || nextKey === 'unassigned') setAssigneeFilter('');
  }

  const team = boot?.team || [];
  const counts = data.counts || {};
  const wq = data.workQueues || {};
  const byAssignee = data.byAssignee || {};
  const tagEntries = Object.entries(data.tagCounts || {}).sort((a, b) => b[1] - a[1]);
  const canEdit = boot?.actor?.role === 'counsel' || boot?.actor?.role === 'admin';
  const visibleViews = VIEWS.filter((v) => !v.optional || (counts[v.countKey] || 0) > 0 || view === v.key);
  const agentName = boot?.org?.agentName || boot?.agentName || 'Legal Advisor';

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Queue</h1>
          <p>
            {data.intakeAddress} · with {agentName} copilot
          </p>
        </div>
        <div className="row">
          <button type="button" className="btn btn-secondary" onClick={syncIntake} disabled={syncing}>
            {syncing ? 'Syncing…' : 'Sync @legal'}
          </button>
          {canEdit && (
            <button type="button" className="btn btn-primary" onClick={() => setShowCreate((v) => !v)}>
              {showCreate ? 'Cancel' : '+ New Matter'}
            </button>
          )}
        </div>
      </div>

      {showCreate && (
        <form onSubmit={submitCreate} className="card stack">
          <h3>Log Legal Matter</h3>
          <div className="field-row">
            <label className="field" style={{ flex: 2 }}>
              <span>Subject / Request Title</span>
              <input className="input" required placeholder="e.g. Acme Corp Mutual NDA Review" value={newForm.title} onChange={(e) => setNewForm({ ...newForm, title: e.target.value })} />
            </label>
            <label className="field">
              <span>Work Type Tag</span>
              <select className="select" value={newForm.matterType} onChange={(e) => setNewForm({ ...newForm, matterType: e.target.value })}>
                {Object.entries(MATTER_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Priority</span>
              <select className="select" value={newForm.priority} onChange={(e) => setNewForm({ ...newForm, priority: e.target.value })}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </label>
          </div>
          <label className="field">
            <span>Requester / Counterparty Email</span>
            <input className="input" placeholder="counsel@counterparty.example.com" value={newForm.requesterEmail} onChange={(e) => setNewForm({ ...newForm, requesterEmail: e.target.value })} />
          </label>
          <label className="field">
            <span>Summary &amp; Drive Links</span>
            <textarea className="textarea" rows={3} placeholder="Paste email request, Google Drive links, or question…" value={newForm.summary} onChange={(e) => setNewForm({ ...newForm, summary: e.target.value })} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setShowCreate(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create &amp; Wake {agentName}</button>
          </div>
        </form>
      )}

      <div className="view-bar">
        <div className="view-tabs" role="tablist" aria-label="Queue views">
          {visibleViews.map((item) => {
            const countVal = item.isCount === 'wq' ? wq[item.countKey] : counts[item.countKey];
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={view === item.key}
                className={`view-tab ${view === item.key ? 'is-active' : ''}`}
                onClick={() => selectView(item.key)}
              >
                <span>{item.label}</span>
                {Number.isFinite(countVal) && <span className="view-tab-count">{countVal}</span>}
              </button>
            );
          })}
        </div>

        <div className="row">
          <input
            className="input"
            style={{ width: 200, minHeight: 32, padding: '4px 10px', fontSize: '0.84rem' }}
            placeholder="Search…"
            aria-label="Search matters"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {!currentViewObj.workQueue && (
            <select
              className="select select-compact"
              style={{ width: 'auto' }}
              aria-label="Filter by owner"
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
            >
              <option value="">Owner: Anyone</option>
              <option value="me">Assigned to me ({wq.mine ?? 0})</option>
              <option value="unassigned">Unassigned ({wq.unassigned ?? 0})</option>
              {team.map((m) => (
                <option key={m.email} value={m.email}>
                  {m.name} ({byAssignee[m.email] ?? 0})
                </option>
              ))}
            </select>
          )}
          <select
            className="select select-compact"
            style={{ width: 'auto' }}
            aria-label="Sort matters"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>
      </div>

      {(tagEntries.length > 0 || tagFilter) && (
        <div className="tag-bar" aria-label="Filter by work tag">
          <button
            type="button"
            className={`tag-pill ${!tagFilter ? 'is-active' : ''}`}
            onClick={() => setTagFilter('')}
          >
            All tags
          </button>
          {tagEntries.map(([slug, count]) => (
            <button
              key={slug}
              type="button"
              className={`tag-pill ${tagFilter === slug ? 'is-active' : ''}`}
              onClick={() => setTagFilter((cur) => (cur === slug ? '' : slug))}
            >
              <span>#{tagLabel(slug)}</span>
              <span className="tag-count">{count}</span>
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="alert alert-danger">
          <div>{error}</div>
        </div>
      )}

      <div className="list-card">
        {loading && !data.matters.length ? (
          <div className="empty-state">Loading matters…</div>
        ) : data.matters.length ? (
          <ul className="ticket-list">
            {data.matters.map((m) => {
              const st = matterStatusMeta(m);
              const polLabels = visiblePolicyLabels(m.matchedPolicies);
              const senderName = m.requester?.name || m.counterparty || m.requester?.email || 'Counterparty';
              const ownerEmail = String(m.assigneeEmail || '').toLowerCase();
              const ownerFirst = (m.assignee?.name || ownerEmail.split('@')[0] || '').split(' ')[0];
              const isInactive = m.status === 'closed' || m.status === 'executed_vault' || m.status === 'quarantine';
              const ageMs = Number(m.ageMs || 0);
              const lastScope = m.lastAction?.scope === 'internal' ? 'internal' : 'external';
              const ageClass = !isInactive && lastScope === 'external' && ageMs > 86_400_000
                ? 'age-overdue'
                : (!isInactive && ageMs > 14_400_000 ? 'age-warn' : '');
              const href = `/matters/${encodeURIComponent(m.id)}`;

              function handleRowClick(e) {
                if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                if (e.target.closest('a, button, summary, details, input, select, textarea, label')) return;
                if (typeof window !== 'undefined' && window.getSelection?.()?.toString().trim()) return;
                router.push(href);
              }

              return (
                <li key={m.id} className="ticket-row" onClick={handleRowClick}>
                  <div className="ticket-main">
                    <span className="user-mark" style={{ '--hue': hueFor(m.requester?.email || m.id) }} aria-hidden="true">
                      {senderName.charAt(0).toUpperCase()}
                    </span>
                    <Link href={href} className="ticket-main-link">
                      <div className="ticket-meta-line">
                        <span className="ticket-sender">{senderName}</span>
                        <span>·</span>
                        <span className="mono">{m.matterNumber}</span>
                        <span className={`pill ${st.pillClass}`}>{st.label}</span>
                        {(m.allTags || []).slice(0, 4).map((t) => (
                          <span key={t} className={`tag-chip ${isSignalTag(t) ? 'is-signal' : ''}`}>
                            {tagLabel(t)}
                          </span>
                        ))}
                        {polLabels.map((lbl) => (
                          <span key={lbl} className="badge badgeWarn">{lbl}</span>
                        ))}
                      </div>
                      <span className="ticket-subject">{m.subject}</span>
                      {(m.aiTriage?.summary || m.summary || m.prepBundle?.executiveSummary) && (
                        <div className="ticket-snippet">
                          {formatMatterPreview(m.aiTriage?.summary || m.summary || m.prepBundle?.executiveSummary)}
                        </div>
                      )}
                    </Link>
                  </div>

                  <div className="ticket-aging" title={m.lastActionAt ? new Date(m.lastActionAt).toLocaleString() : ''}>
                    <div className="ticket-aging-top">
                      <span className={`age-chip ${ageClass}`}>{formatAgoLong(ageMs)}</span>
                      <span className={`scope-pill ${lastScope === 'external' ? 'scope-external' : 'scope-internal'}`}>
                        {lastScope === 'external' ? 'External' : 'Internal'}
                      </span>
                    </div>
                    <span className="ticket-action-what">{m.lastAction?.label || 'Inbound email'}</span>
                  </div>

                  <div className="ticket-actions">
                    {canEdit ? (
                      <>
                        <details className="owner-picker">
                          <summary className={ownerEmail ? '' : 'is-unassigned'}>
                            {ownerEmail ? (
                              <>
                                <span className="owner-dot" style={{ '--hue': hueFor(ownerEmail) }} aria-hidden="true">
                                  {ownerFirst.charAt(0).toUpperCase()}
                                </span>
                                <span>{ownerFirst}</span>
                              </>
                            ) : (
                              <span>+ Assign</span>
                            )}
                          </summary>
                          <div className="owner-menu">
                            {boot?.actor?.email && ownerEmail !== boot.actor.email && (
                              <button
                                type="button"
                                disabled={busyId === m.id}
                                onClick={(e) => {
                                  e.currentTarget.closest('details')?.removeAttribute('open');
                                  patchMatter(m.id, { assigneeEmail: 'me' });
                                }}
                              >
                                <span>Assign to me</span>
                              </button>
                            )}
                            {team.map((tm) => (
                              <button
                                key={tm.email}
                                type="button"
                                className={ownerEmail === tm.email ? 'is-selected' : ''}
                                disabled={busyId === m.id}
                                onClick={(e) => {
                                  e.currentTarget.closest('details')?.removeAttribute('open');
                                  patchMatter(m.id, { assigneeEmail: tm.email });
                                }}
                              >
                                <span>{tm.name}</span>
                                {ownerEmail === tm.email && <span>✓</span>}
                              </button>
                            ))}
                            {ownerEmail && (
                              <button
                                type="button"
                                disabled={busyId === m.id}
                                onClick={(e) => {
                                  e.currentTarget.closest('details')?.removeAttribute('open');
                                  patchMatter(m.id, { assigneeEmail: null });
                                }}
                              >
                                <span className="muted">Unassign</span>
                              </button>
                            )}
                          </div>
                        </details>

                        {m.status !== 'closed' && m.status !== 'executed_vault' ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-secondary btn-xs"
                              disabled={busyId === m.id}
                              title="Mark done"
                              onClick={() => patchMatter(m.id, { status: 'closed', resolution: 'completed' })}
                            >
                              ✓ Done
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs"
                              disabled={busyId === m.id}
                              title="Close as no action needed"
                              onClick={() => patchMatter(m.id, { status: 'closed', resolution: 'no_action_needed' })}
                            >
                              No action
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary btn-xs"
                            disabled={busyId === m.id}
                            onClick={() => patchMatter(m.id, { status: 'needs_counsel' })}
                          >
                            Reopen
                          </button>
                        )}
                      </>
                    ) : (
                      <span className="muted" style={{ fontSize: '0.82rem' }}>
                        {m.assignee?.name || 'Unassigned'}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="empty">
            <span className="orb" aria-hidden="true" />
            <h2>All caught up</h2>
            <p>No matters in this view. Switch tabs or click Sync @legal to check for new requests.</p>
          </div>
        )}
      </div>
    </div>
  );
}
