'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCopilot } from './CopilotContext.jsx';

const NAV_ITEMS = [
  { href: '/', label: 'Queue', match: (p) => p === '/' || p.startsWith('/matters') },
  { href: '/team', label: 'Team', match: (p) => p.startsWith('/team') },
  { href: '/audit', label: 'Audit', match: (p) => p.startsWith('/audit') || p.startsWith('/obligations') || p.startsWith('/policies') || p.startsWith('/knowledge') },
  { href: '/settings', label: 'Settings', match: (p) => p.startsWith('/settings') },
];

export function NavShell({ children }) {
  const path = usePathname() || '/';
  const copilot = useCopilot();
  const syncBootstrapMeta = copilot?.syncBootstrapMeta;
  const [boot, setBoot] = useState(null);

  const loadBoot = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/bootstrap');
      if (!res.ok) return;
      const d = await res.json();
      setBoot(d);
    } catch {
      // ignore transient poll error
    }
  }, []);

  useEffect(() => {
    loadBoot();
    const onRefresh = () => loadBoot();
    window.addEventListener('legal-desk:refresh', onRefresh);
    return () => window.removeEventListener('legal-desk:refresh', onRefresh);
  }, [loadBoot]);

  useEffect(() => {
    if (syncBootstrapMeta && boot) {
      syncBootstrapMeta(boot);
    }
  }, [syncBootstrapMeta, boot]);

  const org = boot?.org || {};
  const actor = boot?.actor || null;
  const agentName = org?.agentName || boot?.agentName || copilot?.agentName || 'Legal Advisor';
  const isBusy = Boolean(copilot?.missions?.length || copilot?.reply?.kind === 'thinking' || copilot?.reply?.kind === 'working');
  const displayName = actor?.displayName?.trim() || actor?.email || 'Counsel Team';
  const initial = displayName.charAt(0).toUpperCase() || 'L';
  const knowledgeDesk = boot?.addons?.knowledge_desk?.installed && boot?.addons?.knowledge_desk?.url
    ? boot.addons.knowledge_desk
    : null;

  return (
    <>
      <header className="site-header">
        <div className="shell">
          <Link href="/" className="brand">
            <span className="orb" aria-hidden="true" />
            <span>Paraclete</span>
            <span className="brand-sub">Legal Desk</span>
          </Link>

          <nav className="nav" aria-label="Legal Desk">
            {NAV_ITEMS.map((item) => (
              <Link key={item.href} href={item.href} className={item.match(path) ? 'active' : ''}>
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="header-actions">
            {copilot && (
              <button
                type="button"
                className={`btn btn-sm ${copilot.isOpen ? 'btn-primary' : 'btn-secondary'} copilot-toggle`}
                onClick={copilot.toggleOpen}
                aria-expanded={copilot.isOpen}
                title={`Ask ${agentName} Copilot (Ctrl/⌘ + K)`}
              >
                <span className="orb" style={{ width: 14, height: 14 }} aria-hidden="true" />
                <span>Ask {agentName}</span>
                {isBusy && <span className="copilot-live-dot" aria-label="Working" />}
              </button>
            )}

            {knowledgeDesk && (
              <a
                href={knowledgeDesk.url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-ghost btn-sm"
              >
                Knowledge ↗
              </a>
            )}

            {org?.agentDashboardUrl && (
              <a
                href={org.agentDashboardUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-ghost btn-sm"
              >
                {agentName} ↗
              </a>
            )}

            <details className="account">
              <summary aria-label={`Account: ${actor?.email || 'Loading'}`}>
                <span className="avatar" aria-hidden="true">{initial}</span>
                <span className="account-label">{displayName}</span>
              </summary>
              <div className="account-menu">
                <div className="account-who">
                  <div><strong style={{ color: 'var(--fg)' }}>{displayName}</strong></div>
                  <div>{actor?.email || '—'}</div>
                  <div style={{ marginTop: 6 }}>
                    <span className="pill pill-busy">{actor?.role || 'counsel'}</span>
                  </div>
                </div>
                <Link href="/?view=mine">
                  <span>My Queue</span>
                </Link>
                <Link href="/team">
                  <span>Team</span>
                </Link>
                <Link href="/settings">
                  <span>Settings</span>
                </Link>
              </div>
            </details>
          </div>
        </div>
      </header>

      <main>
        <div className="shell page">{children}</div>
      </main>

      <footer className="site-footer">
        <div className="shell">
          <span className="footer-copy">
            Paraclete Legal Desk
            {org?.primaryDomain ? ` · ${org.primaryDomain}` : ''}
          </span>
          <Link href="/">Queue</Link>
          <Link href="/team">Team</Link>
          <Link href="/audit">Audit</Link>
          <Link href="/settings">Settings</Link>
        </div>
      </footer>
    </>
  );
}
