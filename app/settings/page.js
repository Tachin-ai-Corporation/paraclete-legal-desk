'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useReportCopilotContext } from '@/components/CopilotContext.jsx';

export default function SettingsPage() {
  const [settings, setSettings] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  useReportCopilotContext({ page: 'settings', label: 'Legal Desk Settings' });

  useEffect(() => {
    fetch('/api/v1/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.settings) setSettings(d.settings); });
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
      setNotice({ type: 'success', text: 'Legal Desk settings saved.' });
    } catch (err) {
      setNotice({ type: 'danger', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  if (!settings) return <div className="empty-state">Loading settings…</div>;

  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p>Unified @legal intake mailbox, Legal Advisor waking, and portal URLs.</p>
        </div>
        <Link href="/team" className="btn btn-secondary btn-sm">Counsel Team →</Link>
      </div>

      {notice && (
        <div className={`alert alert-${notice.type}`}>
          <div>{notice.text}</div>
        </div>
      )}

      <form onSubmit={save} className="card stack">
        <label className="field">
          <span>Unified @legal Intake Mailbox</span>
          <input className="input" value={settings.intakeAddress || ''} onChange={(e) => setSettings({ ...settings, intakeAddress: e.target.value })} />
        </label>
        <label className="field">
          <span>Agent Display Name</span>
          <input className="input" value={settings.agentName || ''} onChange={(e) => setSettings({ ...settings, agentName: e.target.value })} />
        </label>
        <label className="row" style={{ gap: 8, fontSize: '0.9rem' }}>
          <input type="checkbox" checked={settings.wakeAgentOnNewMatter !== false} onChange={(e) => setSettings({ ...settings, wakeAgentOnNewMatter: e.target.checked })} />
          <span>Automatically wake Paraclete Legal Advisor when new @legal intake arrives</span>
        </label>
        <div className="summary-chips">
          <span className="chip">Portal URL: <code>{settings.defaultUrl || 'Cloud Run IAP'}</code></span>
          {settings.customDomain && <span className="chip">Custom domain: <code>{settings.customDomain}</code></span>}
        </div>
        <div className="row">
          <button type="submit" disabled={busy} className="btn btn-primary btn-sm">
            {busy ? 'Saving…' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
