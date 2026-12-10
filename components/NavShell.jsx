'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCopilot } from './CopilotContext.jsx';

const NAV_ITEMS = [
  { href: '/', label: 'Matters Queue' },
  { href: '/obligations', label: 'Obligations & Holds' },
  { href: '/knowledge', label: 'Knowledge' },
  { href: '/policies', label: 'Policies & Playbooks' },
  { href: '/audit', label: 'Audit Ledger' },
  { href: '/team', label: 'Counsel Team' },
  { href: '/settings', label: 'Settings' },
];

export function NavShell({ children }) {
  const pathname = usePathname();
  const { setOpen, agentName, setAgentName } = useCopilot();
  const [boot, setBoot] = useState(null);

  useEffect(() => {
    let active = true;
    fetch('/api/v1/bootstrap')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d) return;
        setBoot(d);
        if (d.agentName) setAgentName(d.agentName);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [setAgentName]);

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--bg)', color: 'var(--fg)' }}>
      <header className="site-header">
        <div className="shell" style={{ maxWidth: 1280, margin: '0 auto', padding: '0 20px' }}>
          <Link href="/" className="brand">
            <span className="orb" />
            <span>Paraclete Legal Desk</span>
            <span className="brand-sub">{boot?.intake?.intakeAddress || '@legal'}</span>
          </Link>

          <nav className="nav">
            {NAV_ITEMS.map((item) => {
              const isActive = item.href === '/' ? pathname === '/' || pathname.startsWith('/matters') : pathname.startsWith(item.href);
              return (
                <Link key={item.href} href={item.href} className={isActive ? 'active' : ''}>
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="header-actions">
            {boot?.counts?.needsCounsel > 0 && (
              <span style={{ padding: '3px 9px', borderRadius: 999, background: '#fffbeb', color: '#b45309', border: '1px solid #fde68a', fontSize: '0.78rem', fontWeight: 600 }}>
                {boot.counts.needsCounsel} awaiting counsel
              </span>
            )}
            <button type="button" className="btn" onClick={() => setOpen(true)}>
              {agentName} Copilot
            </button>
            {boot?.actor && (
              <span style={{ fontSize: '0.82rem', color: 'var(--muted)' }}>
                {boot.actor.email} ({boot.actor.role})
              </span>
            )}
          </div>
        </div>
      </header>

      <main style={{ flex: 1, maxWidth: 1280, width: '100%', margin: '0 auto', padding: '24px 20px 64px' }}>
        {children}
      </main>
    </div>
  );
}
