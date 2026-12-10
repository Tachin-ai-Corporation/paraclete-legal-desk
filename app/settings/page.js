'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useReportCopilotContext } from '@/components/CopilotContext.jsx';

export default function SettingsPage() {
  const [settings, setSettings] = useState(null);
  const [boot, setBoot] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  useReportCopilotContext({ page: 'settings', label: 'Legal Desk Settings' });

  useEffect(() => {
    Promise.all([
      fetch('/api/v1/settings').then((r) => (r.ok ? r.json() : null)),
      fetch('/api/v1/bootstrap').then((r) => (r.ok ? r.json() : null)),
    ]).then(([sRes, bRes]) => {
      if (sRes?.settings) setSettings(sRes.settings);
      if (bRes) setBoot(bRes);
    });
  }, []);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/v1/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not save settings');
      setNotice({ type: 'success', text: 'Saved Legal Desk settings.' });
    } catch (err) {
      setNotice({ type: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  if (!settings) return <div className="empty-state">Loading settings…</div>;

  const knowledgeAddon = boot?.addons?.knowledge_desk?.installed && boot?.addons?.knowledge_desk?.url
    ? boot.addons.knowledge_desk
    : null;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p>Connected @legal intake mailbox, knowledge hub links, and portal URLs.</p>
        </div>
        <Link href="/team" className="btn btn-secondary">
          Team &amp; Access ({boot?.usersCount ?? 0}) →
        </Link>
      </div>

      {notice && (
        <div className={`alert alert-${notice.type}`}>
          <div>{notice.text}</div>
        </div>
      )}

      <form onSubmit={save} className="card stack">
        <h3>Connected @legal intake</h3>
        <label className="field">
          <span>Public @legal intake / group address</span>
          <input className="input" value={settings.intakeAddress || ''} onChange={(e) => setSettings({ ...settings, intakeAddress: e.target.value })} placeholder="legal@example.com" />
        </label>
        <label className="field">
          <span>Watched Workspace user mailbox (DWD)</span>
          <input className="input" value={settings.watchedMailbox || ''} onChange={(e) => setSettings({ ...settings, watchedMailbox: e.target.value })} placeholder="Defaults to host Paraclete Workspace user" />
        </label>
        <label className="field">
          <span>Agent display name</span>
          <input className="input" value={settings.agentName || ''} onChange={(e) => setSettings({ ...settings, agentName: e.target.value })} />
        </label>
        <label className="row" style={{ gap: 8, fontSize: '0.9rem' }}>
          <input type="checkbox" checked={settings.wakeAgentOnNewMatter !== false} onChange={(e) => setSettings({ ...settings, wakeAgentOnNewMatter: e.target.checked })} />
          <span>Automatically wake Paraclete Legal Advisor on new inbound @legal intake</span>
        </label>
        <div>
          <button type="submit" disabled={busy} className="btn btn-primary">
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>

      <div className="card stack">
        <h3>Company Knowledge &amp; Add-ons</h3>
        <div className="between">
          <div>
            <strong>{knowledgeAddon ? 'Knowledge Desk Connected' : 'Local Company Knowledge & Precedents'}</strong>
            <div className="muted" style={{ fontSize: '0.84rem' }}>
              {knowledgeAddon
                ? 'Source docs, contradiction checks, and approved Q&A curation are managed in Knowledge Desk.'
                : 'Browse company sources, precedents, and Google Drive sync targets.'}
            </div>
          </div>
          {knowledgeAddon ? (
            <a href={knowledgeAddon.url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
              Open Knowledge Desk ↗
            </a>
          ) : (
            <Link href="/knowledge" className="btn btn-secondary btn-sm">
              Open Knowledge →
            </Link>
          )}
        </div>
      </div>

      <div className="card stack">
        <h3>Portal domain</h3>
        <div className="summary-chips">
          <span className="chip">Default URL: <code>{settings.defaultUrl || 'Cloud Run IAP'}</code></span>
          <span className="chip">Workspace: <code>@{boot?.org?.primaryDomain || 'example.com'}</code></span>
          {settings.customDomain && <span className="chip">Custom domain: <code>{settings.customDomain}</code></span>}
        </div>
      </div>
    </div>
  );
}
