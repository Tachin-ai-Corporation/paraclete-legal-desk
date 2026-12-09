'use client';

import React, { useEffect, useState } from 'react';
import { useCopilot } from '@/components/CopilotContext.jsx';

export default function SettingsPage() {
  const { setViewContext } = useCopilot();
  const [settings, setSettings] = useState(null);
  const [saved, setSaved] = useState('');

  useEffect(() => {
    setViewContext({ page: 'settings', label: 'Legal Desk Settings' });
    fetch('/api/v1/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.settings) setSettings(d.settings); });
  }, [setViewContext]);

  async function save(e) {
    e.preventDefault();
    setSaved('');
    const res = await fetch('/api/v1/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    if (res.ok) setSaved('Saved.');
  }

  if (!settings) return <div>Loading settings…</div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 680 }}>
      <h1 style={{ margin: 0, fontSize: '1.5rem' }}>Legal Desk & Unified @legal Settings</h1>
      <form onSubmit={save} style={{ padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)', display: 'grid', gap: 12 }}>
        <label style={{ display: 'grid', gap: 4 }}>
          <span>Single Unified @legal Intake Mailbox</span>
          <input value={settings.intakeAddress || ''} onChange={(e) => setSettings({ ...settings, intakeAddress: e.target.value })} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
        </label>
        <label style={{ display: 'grid', gap: 4 }}>
          <span>Agent Display Name</span>
          <input value={settings.agentName || ''} onChange={(e) => setSettings({ ...settings, agentName: e.target.value })} style={{ padding: 8, borderRadius: 8, border: '1px solid var(--border)' }} />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input type="checkbox" checked={settings.wakeAgentOnNewMatter !== false} onChange={(e) => setSettings({ ...settings, wakeAgentOnNewMatter: e.target.checked })} />
          <span>Automatically wake Paraclete Legal Advisor on new unified @legal intake</span>
        </label>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <button type="submit" className="btn btn-primary">Save Settings</button>
          {saved && <span style={{ color: '#047857' }}>{saved}</span>}
        </div>
      </form>
    </div>
  );
}
