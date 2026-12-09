'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useCopilot } from './CopilotContext.jsx';
import { SafeMarkdown } from './SafeMarkdown.jsx';

export function CopilotDrawer() {
  const { open, setOpen, viewContext, agentName } = useCopilot();
  const [messages, setMessages] = useState([]);
  const [presence, setPresence] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef(null);

  async function loadMessages() {
    try {
      const [mRes, pRes] = await Promise.all([
        fetch('/api/v1/copilot/messages'),
        fetch('/api/v1/copilot/presence'),
      ]);
      if (mRes.ok) {
        const d = await mRes.json();
        setMessages(d.messages || []);
      }
      if (pRes.ok) {
        const p = await pRes.json();
        setPresence(p.missions || []);
      }
    } catch {
      // ignore background poll errors
    }
  }

  useEffect(() => {
    if (!open) return undefined;
    loadMessages();
    const timer = setInterval(loadMessages, 4000);
    return () => clearInterval(timer);
  }, [open]);

  useEffect(() => {
    if (open && endRef.current) {
      endRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, open]);

  async function send(e) {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending) return;
    setSending(true);
    setError('');
    try {
      const res = await fetch('/api/v1/copilot/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, context: viewContext }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setInput('');
      if (data.message) setMessages((prev) => [...prev, data.message]);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  if (!open) return null;

  return (
    <aside
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        width: 'min(420px, 100vw)',
        background: 'var(--surface)',
        borderLeft: '1px solid var(--border)',
        zIndex: 60,
        display: 'flex',
        flexDirection: 'column',
        boxShadow: '-12px 0 32px rgba(0,0,0,0.12)',
      }}
    >
      <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 10 }}>
        <span className="orb" />
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 600, fontSize: '0.95rem' }}>{agentName} Copilot</div>
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
            {viewContext?.label ? `Context: ${viewContext.label}` : 'Legal Desk Advisory Assistant'}
          </div>
        </div>
        <button className="btn" onClick={() => setOpen(false)} style={{ padding: '4px 10px' }}>Close</button>
      </div>

      {presence.length > 0 && (
        <div style={{ padding: '8px 16px', background: 'var(--accent-soft)', fontSize: '0.8rem', borderBottom: '1px solid var(--border)' }}>
          Active tasks: {presence.map((m) => m.title).join(', ')}
        </div>
      )}

      <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {messages.length === 0 && (
          <div style={{ color: 'var(--muted)', fontSize: '0.88rem' }}>
            Ask {agentName} to check a playbook deviation, summarize cross-references, or prepare an alternate fallback clause. Advisory only — counsel makes final calls.
          </div>
        )}
        {messages.map((m) => (
          <div
            key={m.id}
            style={{
              alignSelf: m.from === 'user' ? 'flex-end' : 'flex-start',
              maxWidth: '90%',
              padding: '10px 12px',
              borderRadius: 10,
              background: m.from === 'user' ? 'var(--accent-soft)' : 'var(--surface-2)',
              border: '1px solid var(--border)',
              fontSize: '0.88rem',
            }}
          >
            <div style={{ fontSize: '0.72rem', color: 'var(--muted)', marginBottom: 4 }}>
              {m.sender_name || m.from}
            </div>
            <SafeMarkdown>{m.text}</SafeMarkdown>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      {error && (
        <div style={{ padding: '6px 16px', color: '#b91c1c', fontSize: '0.82rem' }}>{error}</div>
      )}

      <form onSubmit={send} style={{ padding: 12, borderTop: '1px solid var(--border)', display: 'flex', gap: 8 }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={`Message ${agentName}…`}
          style={{ flex: 1, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--fg)' }}
        />
        <button type="submit" disabled={sending || !input.trim()} className="btn btn-primary">
          {sending ? '…' : 'Send'}
        </button>
      </form>
    </aside>
  );
}
