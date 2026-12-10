'use client';

import { useState, useCallback, useEffect } from 'react';
import { useReportCopilotContext } from '@/components/CopilotContext.jsx';
import { driveDocUrl } from '@/lib/ui-labels.js';

const CATEGORIES = ['all', 'strategy', 'product', 'security', 'privacy', 'legal', 'customer', 'finance', 'operations', 'general'];

export default function KnowledgePage() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [layer, setLayer] = useState('all');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const [driveUrl, setDriveUrl] = useState('');
  const [driveCat, setDriveCat] = useState('security');
  const [qaSheet, setQaSheet] = useState(false);

  const [docTitle, setDocTitle] = useState('');
  const [docCat, setDocCat] = useState('product');
  const [docContent, setDocContent] = useState('');

  const [qPrompt, setQPrompt] = useState('');
  const [qAnswer, setQAnswer] = useState('');
  const [qFallback, setQFallback] = useState('');
  const [qCat, setQCat] = useState('security');

  useReportCopilotContext({ page: 'knowledge', label: 'Company Knowledge & Precedents', query, category });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        ...(query.trim() ? { q: query.trim() } : {}),
        ...(category !== 'all' ? { category } : {}),
        ...(layer !== 'all' ? { layer } : {}),
      }).toString();
      const res = await fetch(`/api/v1/knowledge?${qs}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Failed (${res.status})`);
      setData(json);
    } catch (e) {
      setNotice({ type: 'danger', text: e.message });
    } finally {
      setLoading(false);
    }
  }, [query, category, layer]);

  useEffect(() => {
    load();
  }, [load]);

  async function postKb(payload, successMsg) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/v1/knowledge', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Failed (${res.status})`);
      setNotice({ type: 'success', text: successMsg });
      await load();
    } catch (e) {
      setNotice({ type: 'danger', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  async function removeItem(id, itemType) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/knowledge/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ itemType }),
      });
      if (!res.ok) throw new Error('Failed to update item');
      await load();
    } catch (e) {
      setNotice({ type: 'danger', text: e.message });
    } finally {
      setBusy(false);
    }
  }

  const sources = data?.sources || [];
  const precedents = data?.precedents || [];
  const hits = data?.hits || [];
  const knowledgeDesk = data?.knowledgeDesk || null;
  const hubCurationManaged = Boolean(knowledgeDesk?.installed && knowledgeDesk?.url);

  return (
    <div className="stack">
      {hubCurationManaged && (
        <div className="card between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div>
            <strong>Knowledge Desk Curation Hub Connected</strong>
            <div className="muted" style={{ fontSize: '0.86rem' }}>
              Approved counsel precedents are routed to Knowledge Desk for PII scrubbing, quote verification, and curation.
            </div>
          </div>
          <a href={knowledgeDesk.url} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-sm">
            Curate Sources &amp; Precedents in Knowledge Desk ↗
          </a>
        </div>
      )}

      <div className="page-head">
        <div>
          <h1>Company Knowledge &amp; Precedent Bank</h1>
          <p>
            Shared across Paraclete VM recall, Dashboard Library, and Legal Desk (<code>{data?.hubProject || 'default project'}</code>).
          </p>
        </div>
        {!hubCurationManaged && (
          <button type="button" disabled={busy} className="btn btn-primary" onClick={() => postKb({ action: 'sync_all' }, 'Synced all Drive sources.')}>
            {busy ? 'Syncing…' : 'Sync All Drive Sources'}
          </button>
        )}
      </div>

      {notice && (
        <div className={`alert alert-${notice.type}`}>
          <div>{notice.text}</div>
        </div>
      )}

      <div className="view-bar">
        <div className="view-tabs" role="tablist" aria-label="Knowledge categories">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              role="tab"
              aria-selected={category === c}
              className={`view-tab ${category === c ? 'is-active' : ''}`}
              onClick={() => setCategory(c)}
            >
              {c}
            </button>
          ))}
        </div>
        <div className="view-tabs" role="tablist" aria-label="Knowledge layers">
          {['all', 'core', 'pulse'].map((l) => (
            <button
              key={l}
              type="button"
              role="tab"
              aria-selected={layer === l}
              className={`view-tab ${layer === l ? 'is-active' : ''}`}
              onClick={() => setLayer(l)}
            >
              {l === 'all' ? 'All Layers' : (l === 'core' ? 'Core Canon' : 'Live Pulse')}
            </button>
          ))}
        </div>
        <input
          className="input"
          style={{ width: 280, minHeight: 32, padding: '4px 10px', fontSize: '0.84rem' }}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search product, security posture, precedents…"
        />
      </div>

      {query.trim() && hits.length > 0 && (
        <div className="card stack">
          <h3>Top Search Matches ({hits.length})</h3>
          {hits.map((h) => (
            <div key={h.id} className="kb-hit-row">
              <div className="row" style={{ gap: 6 }}>
                <span className={`pill ${h.hitType === 'precedent' ? 'pill-running' : 'pill-cyan'}`}>{h.hitType}</span>
                <span className="badge">{h.category}</span>
                {h.isStale && <span className="badge badgeWarn">Stale ({h.ageDays}d)</span>}
                <strong>{h.title}</strong>
              </div>
              <div className="muted" style={{ fontSize: '0.84rem' }}>{h.snippet}</div>
            </div>
          ))}
        </div>
      )}

      <div className="detail-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))' }}>
        <div className="card stack">
          <h3>Living Source Documents ({sources.length})</h3>
          {loading && !data ? (
            <div className="muted">Loading sources…</div>
          ) : sources.length === 0 ? (
            <div className="muted">No synced Drive folders or reference docs yet.</div>
          ) : (
            sources.map((s) => {
              const href = driveDocUrl(s.driveId, s.webViewLink);
              return (
                <div key={s.id} className="kb-hit-row">
                  <div className="between">
                    {href ? (
                      <a href={href} target="_blank" rel="noopener noreferrer">
                        <strong>{s.title}</strong> ↗
                      </a>
                    ) : (
                      <strong>{s.title}</strong>
                    )}
                    {!hubCurationManaged && (
                      <button type="button" disabled={busy} className="btn btn-ghost btn-xs" onClick={() => removeItem(s.id, 'source')}>
                        Archive
                      </button>
                    )}
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <span className="badge">{s.category}</span>
                    <span className="badge">{s.kind}</span>
                    <span className={`pill ${s.isStale ? 'pill-created' : 'pill-running'}`}>
                      {s.isStale ? `Stale (${s.ageDays}d)` : 'Fresh'}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="card stack">
          <h3>Approved Q&amp;A Precedents ({precedents.length})</h3>
          {loading && !data ? (
            <div className="muted">Loading precedents…</div>
          ) : precedents.length === 0 ? (
            <div className="muted">No precedents recorded yet.</div>
          ) : (
            precedents.map((p) => (
              <div key={p.id} className="kb-hit-row">
                <div className="between">
                  <strong>{p.question}</strong>
                  {!hubCurationManaged && (
                    <button type="button" disabled={busy} className="btn btn-ghost btn-xs" onClick={() => removeItem(p.id, 'precedent')}>
                      Retire
                    </button>
                  )}
                </div>
                <div style={{ fontSize: '0.86rem' }}>{p.approvedAnswer}</div>
                {p.fallbackPosition && <div className="muted" style={{ fontSize: '0.8rem' }}>Fallback: {p.fallbackPosition}</div>}
                <div className="hint">
                  {p.category} · Approved by {p.approvedBy}{p.sourceRef ? ` · ${p.sourceRef}` : ''}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {!hubCurationManaged && (
      <details className="disclosure">
        <summary>
          <span>Connect Google Drive target, add reference doc, or seed precedent</span>
          <span className="hint">3 quick forms</span>
        </summary>
        <div className="disclosure-body">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
            <form
              className="stack-sm"
              onSubmit={(e) => {
                e.preventDefault();
                postKb({ action: 'sync_drive', drive: driveUrl.trim(), category: driveCat, qaSheet, force: true }, 'Drive target synced cleanly.')
                  .then(() => setDriveUrl(''));
              }}
            >
              <h4>Connect Drive Folder / Doc / Sheet</h4>
              <div className="view-tabs" role="tablist" aria-label="Knowledge layers">
          {['all', 'core', 'pulse'].map((l) => (
            <button
              key={l}
              type="button"
              role="tab"
              aria-selected={layer === l}
              className={`view-tab ${layer === l ? 'is-active' : ''}`}
              onClick={() => setLayer(l)}
            >
              {l === 'all' ? 'All Layers' : (l === 'core' ? 'Core Canon' : 'Live Pulse')}
            </button>
          ))}
        </div>
        <input className="input" value={driveUrl} onChange={(e) => setDriveUrl(e.target.value)} placeholder="Drive folder, Doc, or Sheet URL/id" required />
              <select className="select" value={driveCat} onChange={(e) => setDriveCat(e.target.value)}>
                {CATEGORIES.filter((c) => c !== 'all').map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <label className="row" style={{ gap: 6, fontSize: '0.84rem' }}>
                <div className="view-tabs" role="tablist" aria-label="Knowledge layers">
          {['all', 'core', 'pulse'].map((l) => (
            <button
              key={l}
              type="button"
              role="tab"
              aria-selected={layer === l}
              className={`view-tab ${layer === l ? 'is-active' : ''}`}
              onClick={() => setLayer(l)}
            >
              {l === 'all' ? 'All Layers' : (l === 'core' ? 'Core Canon' : 'Live Pulse')}
            </button>
          ))}
        </div>
        <input type="checkbox" checked={qaSheet} onChange={(e) => setQaSheet(e.target.checked)} />
                <span>Import Sheet rows as Q&amp;A precedents</span>
              </label>
              <button type="submit" disabled={busy} className="btn btn-primary btn-sm">Sync Drive Target</button>
            </form>

            <form
              className="stack-sm"
              onSubmit={(e) => {
                e.preventDefault();
                postKb({ title: docTitle, category: docCat, content: docContent }, `Added source "${docTitle}".`)
                  .then(() => { setDocTitle(''); setDocContent(''); });
              }}
            >
              <h4>Add Internal Source Document</h4>
              <div className="view-tabs" role="tablist" aria-label="Knowledge layers">
          {['all', 'core', 'pulse'].map((l) => (
            <button
              key={l}
              type="button"
              role="tab"
              aria-selected={layer === l}
              className={`view-tab ${layer === l ? 'is-active' : ''}`}
              onClick={() => setLayer(l)}
            >
              {l === 'all' ? 'All Layers' : (l === 'core' ? 'Core Canon' : 'Live Pulse')}
            </button>
          ))}
        </div>
        <input className="input" value={docTitle} onChange={(e) => setDocTitle(e.target.value)} placeholder="Document title" required />
              <select className="select" value={docCat} onChange={(e) => setDocCat(e.target.value)}>
                {CATEGORIES.filter((c) => c !== 'all').map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <textarea className="textarea" value={docContent} onChange={(e) => setDocContent(e.target.value)} rows={3} placeholder="Authoritative Markdown or text…" required />
              <button type="submit" disabled={busy} className="btn btn-secondary btn-sm">Save Reference Doc</button>
            </form>

            <form
              className="stack-sm"
              onSubmit={(e) => {
                e.preventDefault();
                postKb({ action: 'add_precedent', category: qCat, question: qPrompt, approvedAnswer: qAnswer, fallbackPosition: qFallback }, 'Saved approved precedent.')
                  .then(() => { setQPrompt(''); setQAnswer(''); setQFallback(''); });
              }}
            >
              <h4>Add Approved Q&amp;A / Fallback</h4>
              <select className="select" value={qCat} onChange={(e) => setQCat(e.target.value)}>
                {CATEGORIES.filter((c) => c !== 'all').map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <div className="view-tabs" role="tablist" aria-label="Knowledge layers">
          {['all', 'core', 'pulse'].map((l) => (
            <button
              key={l}
              type="button"
              role="tab"
              aria-selected={layer === l}
              className={`view-tab ${layer === l ? 'is-active' : ''}`}
              onClick={() => setLayer(l)}
            >
              {l === 'all' ? 'All Layers' : (l === 'core' ? 'Core Canon' : 'Live Pulse')}
            </button>
          ))}
        </div>
        <input className="input" value={qPrompt} onChange={(e) => setQPrompt(e.target.value)} placeholder="Question or clause topic" required />
              <textarea className="textarea" value={qAnswer} onChange={(e) => setQAnswer(e.target.value)} rows={2} placeholder="Approved answer" required />
              <div className="view-tabs" role="tablist" aria-label="Knowledge layers">
          {['all', 'core', 'pulse'].map((l) => (
            <button
              key={l}
              type="button"
              role="tab"
              aria-selected={layer === l}
              className={`view-tab ${layer === l ? 'is-active' : ''}`}
              onClick={() => setLayer(l)}
            >
              {l === 'all' ? 'All Layers' : (l === 'core' ? 'Core Canon' : 'Live Pulse')}
            </button>
          ))}
        </div>
        <input className="input" value={qFallback} onChange={(e) => setQFallback(e.target.value)} placeholder="Optional fallback position" />
              <button type="submit" disabled={busy} className="btn btn-secondary btn-sm">Save Precedent</button>
            </form>
          </div>
        </div>
      </details>
      )}
    </div>
  );
}
