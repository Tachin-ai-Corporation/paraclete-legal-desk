'use client';

import React, { useState, useCallback, useEffect } from 'react';
import { useCopilot } from '@/components/CopilotContext.jsx';

const CATEGORIES = ['all', 'product', 'security', 'privacy', 'legal', 'finance', 'operations', 'general'];

export default function KnowledgePage() {
  const { setViewContext } = useCopilot();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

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

  useEffect(() => {
    setViewContext({ page: 'knowledge', label: 'Company Knowledge & Precedents', query, category });
  }, [query, category, setViewContext]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        ...(query.trim() ? { q: query.trim() } : {}),
        ...(category !== 'all' ? { category } : {}),
      }).toString();
      const res = await fetch(`/api/v1/knowledge?${qs}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Failed (${res.status})`);
      setData(json);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [query, category]);

  useEffect(() => {
    load();
  }, [load]);

  async function postKb(payload, successMsg) {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await fetch('/api/v1/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Failed (${res.status})`);
      setMsg(successMsg);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function removeItem(id, itemType) {
    setBusy(true);
    setErr('');
    try {
      const res = await fetch(`/api/v1/knowledge/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemType }),
      });
      if (!res.ok) throw new Error('Failed to update item');
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  const sources = data?.sources || [];
  const precedents = data?.precedents || [];
  const hits = data?.hits || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.45rem' }}>Company Knowledge &amp; Precedent Bank</h1>
          <p style={{ margin: '4px 0 0', color: 'var(--muted)', fontSize: '0.9rem' }}>
            Shared across Paraclete VM skills (`kb-search`), Dashboard Library, and Legal Desk ({data?.hubProject || 'default project'}).
          </p>
        </div>
        <button disabled={busy} className="btn btn-primary" onClick={() => postKb({ action: 'sync_all' }, 'Synced all Drive sources.')}>
          Sync All Drive Sources
        </button>
      </div>

      {msg && <div style={{ padding: 10, borderRadius: 8, background: '#ecfdf5', color: '#065f46', border: '1px solid #a7f3d0' }}>{msg}</div>}
      {err && <div style={{ padding: 10, borderRadius: 8, background: '#fef2f2', color: '#991b1b', border: '1px solid #fecaca' }}>{err}</div>}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search product architecture, security posture, DPAs, or approved precedents…"
          style={{ flex: 1, minWidth: 260, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--border)' }}
        />
        {CATEGORIES.map((c) => (
          <button key={c} className={category === c ? 'btn btn-primary' : 'btn'} onClick={() => setCategory(c)}>
            {c}
          </button>
        ))}
      </div>

      {query.trim() && hits.length > 0 && (
        <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)' }}>
          <h2 style={{ margin: '0 0 10px', fontSize: '1.05rem' }}>Search Matches ({hits.length})</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {hits.map((h) => (
              <div key={h.id} style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                  <strong>{h.hitType.toUpperCase()}</strong> · {h.category} {h.isStale ? `· STALE (${h.ageDays}d)` : ''} {h.approvedBy ? `· Approved by ${h.approvedBy}` : ''}
                </div>
                <div style={{ fontWeight: 600 }}>{h.title}</div>
                <div style={{ fontSize: '0.88rem', marginTop: 4 }}>{h.snippet}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 16 }}>
        <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)' }}>
          <h2 style={{ margin: '0 0 12px', fontSize: '1.05rem' }}>Living Source Documents ({sources.length})</h2>
          {loading && !data ? <div>Loading sources…</div> : sources.length === 0 ? (
            <div style={{ color: 'var(--muted)', fontSize: '0.88rem' }}>No synced Drive folders or documents yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {sources.map((s) => (
                <div key={s.id} style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <strong>{s.title}</strong>
                    <button disabled={busy} className="btn" onClick={() => removeItem(s.id, 'source')}>Archive</button>
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                    {s.category} · {s.kind} · {s.isStale ? `STALE (${s.ageDays}d)` : 'Fresh'} {s.driveId ? `· drive:${s.driveId}` : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)' }}>
          <h2 style={{ margin: '0 0 12px', fontSize: '1.05rem' }}>Counsel-Approved Q&amp;A Precedents ({precedents.length})</h2>
          {loading && !data ? <div>Loading precedents…</div> : precedents.length === 0 ? (
            <div style={{ color: 'var(--muted)', fontSize: '0.88rem' }}>No precedents recorded yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {precedents.map((p) => (
                <div key={p.id} style={{ padding: 10, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <strong>{p.question}</strong>
                    <button disabled={busy} className="btn" onClick={() => removeItem(p.id, 'precedent')}>Retire</button>
                  </div>
                  <div style={{ fontSize: '0.88rem', marginTop: 4 }}>{p.approvedAnswer}</div>
                  {p.fallbackPosition && <div style={{ fontSize: '0.82rem', color: 'var(--muted)', marginTop: 2 }}>Fallback: {p.fallbackPosition}</div>}
                  <div style={{ fontSize: '0.76rem', color: 'var(--muted)', marginTop: 4 }}>
                    {p.category} · Approved by {p.approvedBy} {p.sourceRef ? `· ${p.sourceRef}` : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section style={{ padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            postKb({ action: 'sync_drive', drive: driveUrl.trim(), category: driveCat, qaSheet, force: true }, 'Drive target synced cleanly.')
              .then(() => setDriveUrl(''));
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <h3 style={{ margin: 0, fontSize: '0.96rem' }}>Connect Google Drive Folder / Doc / Q&amp;A Sheet</h3>
          <input value={driveUrl} onChange={(e) => setDriveUrl(e.target.value)} placeholder="Drive folder, Doc, or Sheet URL/id" required style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
          <select value={driveCat} onChange={(e) => setDriveCat(e.target.value)} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }}>
            {CATEGORIES.filter((c) => c !== 'all').map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: '0.85rem' }}>
            <input type="checkbox" checked={qaSheet} onChange={(e) => setQaSheet(e.target.checked)} />
            Import Google Sheet rows as approved Q&amp;A precedents
          </label>
          <button disabled={busy} className="btn btn-primary">Sync Drive Target</button>
        </form>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            postKb({ title: docTitle, category: docCat, content: docContent }, `Added reference doc "${docTitle}".`)
              .then(() => { setDocTitle(''); setDocContent(''); });
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <h3 style={{ margin: 0, fontSize: '0.96rem' }}>Add Internal Source Document</h3>
          <input value={docTitle} onChange={(e) => setDocTitle(e.target.value)} placeholder="Title (e.g. Product Architecture Spec)" required style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
          <select value={docCat} onChange={(e) => setDocCat(e.target.value)} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }}>
            {CATEGORIES.filter((c) => c !== 'all').map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <textarea value={docContent} onChange={(e) => setDocContent(e.target.value)} rows={3} placeholder="Markdown / plain-text source facts…" required style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
          <button disabled={busy} className="btn">Save Reference Doc</button>
        </form>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            postKb({ action: 'add_precedent', category: qCat, question: qPrompt, approvedAnswer: qAnswer, fallbackPosition: qFallback }, 'Saved approved Q&A precedent.')
              .then(() => { setQPrompt(''); setQAnswer(''); setQFallback(''); });
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <h3 style={{ margin: 0, fontSize: '0.96rem' }}>Add Approved Q&amp;A / Fallback Precedent</h3>
          <select value={qCat} onChange={(e) => setQCat(e.target.value)} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }}>
            {CATEGORIES.filter((c) => c !== 'all').map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <input value={qPrompt} onChange={(e) => setQPrompt(e.target.value)} placeholder="Question or clause topic" required style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
          <textarea value={qAnswer} onChange={(e) => setQAnswer(e.target.value)} rows={2} placeholder="Approved answer" required style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
          <input value={qFallback} onChange={(e) => setQFallback(e.target.value)} placeholder="Optional fallback position" style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
          <button disabled={busy} className="btn">Save Precedent</button>
        </form>
      </section>
    </div>
  );
}
