// lib/ui-labels.js: Human-friendly labels, relative timestamps, Drive links, and dark-mode safe pill mappings.

export const MATTER_TYPE_LABELS = {
  msa: 'Vendor MSA / Order Form',
  nda: 'NDA',
  dpa: 'DPA / Subprocessor',
  vendor: 'Vendor Agreement',
  dsar: 'Privacy / DSAR',
  subpoena: 'Subpoena / Legal Process',
  litigation_hold: 'Litigation Hold / Dispute',
  corporate: 'Corporate Governance',
  employment: 'Employment / HR',
  ip: 'IP / Assignments',
  advisory: 'Internal Advisory',
  general: 'General Legal',
};

export const STATUS_LABELS = {
  new: 'New Intake',
  agent_preparing: 'Agent Preparing',
  needs_counsel: 'Awaiting Counsel',
  counterparty_waiting: 'With Counterparty',
  reopened: 'Reopened',
  executed_vault: 'Executed Vault',
  closed: 'Closed',
  quarantine: 'Quarantined',
};

export const PRIORITY_LABELS = {
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

export const RISK_LABELS = {
  low: 'Low Risk',
  medium: 'Medium Risk',
  high: 'High Risk',
  critical: 'Critical Risk',
};

export function hueFor(str) {
  return [...String(str || 'l')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 17);
}

export function formatAgo(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 14) return `${days}d`;
  const weeks = Math.floor(days / 7);
  return `${weeks}w`;
}

export function formatAgoLong(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const totalMin = Math.floor(ms / 60_000);
  if (totalMin < 1) return 'just now';
  if (totalMin < 60) return `${totalMin}m ago`;
  const totalHours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  if (totalHours < 24) return remMin ? `${totalHours}h ${remMin}m ago` : `${totalHours}h ago`;
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours ? `${days}d ${remHours}h ago` : `${days}d ago`;
}

export function driveDocUrl(idOrUrl, webViewLink = '') {
  const explicit = String(webViewLink || '').trim();
  if (/^https?:\/\//i.test(explicit)) return explicit;
  const raw = String(idOrUrl || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://drive.google.com/open?id=${encodeURIComponent(raw)}`;
}

export function matterStatusMeta(matter) {
  const s = matter?.status || 'new';
  switch (s) {
    case 'quarantine':
      return { label: 'Quarantined', pillClass: 'pill-failed' };
    case 'needs_counsel':
      return { label: 'Draft ready', pillClass: 'pill-busy' };
    case 'reopened':
      return { label: 'Reopened', pillClass: 'pill-created' };
    case 'new':
      return { label: 'New', pillClass: 'pill-cyan' };
    case 'agent_preparing':
      return { label: 'Preparing', pillClass: 'pill-cyan' };
    case 'counterparty_waiting':
      return { label: 'Waiting', pillClass: 'pill-subtle' };
    case 'executed_vault':
      return { label: 'Vaulted', pillClass: 'pill-running' };
    case 'closed':
      if (matter?.resolution === 'no_action_needed') return { label: 'No action needed', pillClass: 'pill-subtle' };
      if (matter?.resolution === 'duplicate') return { label: 'Duplicate', pillClass: 'pill-subtle' };
      return { label: 'Done', pillClass: 'pill-running' };
    default:
      return { label: STATUS_LABELS[s] || s, pillClass: 'pill-subtle' };
  }
}

const TAG_LABELS = Object.freeze({
  nda: 'NDA',
  msa: 'MSA',
  dpa: 'DPA',
  vendor: 'Vendor',
  dsar: 'Privacy / DSAR',
  subpoena: 'Subpoena',
  'litigation-hold': 'Litigation Hold',
  corporate: 'Corporate',
  employment: 'Employment',
  ip: 'IP',
  advisory: 'Advisory',
  'draft-ready': 'Draft ready',
  redlines: 'Redlines',
  'missing-exhibits': 'Missing exhibits',
  'high-risk': 'High risk',
});

export function tagLabel(slug) {
  return TAG_LABELS[slug] || String(slug || '').replace(/-/g, ' ');
}

export function isSignalTag(slug) {
  return slug === 'draft-ready' || slug === 'redlines' || slug === 'missing-exhibits' || slug === 'high-risk';
}

export function riskMeta(risk) {
  switch (risk) {
    case 'critical':
      return { label: 'Critical risk', pillClass: 'pill-failed' };
    case 'high':
      return { label: 'High risk', pillClass: 'pill-failed' };
    case 'medium':
      return { label: 'Medium risk', pillClass: 'pill-created' };
    default:
      return { label: 'Low risk', pillClass: 'pill-running' };
  }
}

export function playbookMeta(status) {
  switch (status) {
    case 'aligned':
      return { label: 'Playbook aligned', pillClass: 'pill-running' };
    case 'deviations_found':
      return { label: 'Playbook deviations', pillClass: 'pill-busy' };
    case 'incomplete_exhibits':
      return { label: 'Missing exhibits', pillClass: 'pill-created' };
    case 'escalate_counsel':
      return { label: 'Counsel escalation', pillClass: 'pill-failed' };
    default:
      return { label: 'Review pending', pillClass: 'pill-subtle' };
  }
}

const POLICY_NAMES = Object.freeze({
  pol_legal_hitl: 'Counsel HITL Gate',
  pol_playbook_guard: 'Playbook Guardrail',
  pol_litigation_hold: 'Litigation Hold Fence',
  pol_privacy_dsar: 'Privacy / DSAR Clock',
  pol_subpoena_quarantine: 'Legal Process Fence',
  pol_prompt_injection: 'Prompt-Injection Block',
  pol_commercial_redline: 'Commercial Redline Gate',
  pol_privacy_dsar_dpa: 'Privacy / DSAR Gate',
  pol_subpoena_litigation: 'Subpoena / Hold Gate',
  pol_corporate_ip: 'Corporate / IP Gate',
  pol_no_autonomous_commitment: 'Counsel Approval Gate',
});

export function formatMatterPreview(raw, maxLen = 220) {
  let text = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (!text) return '';
  text = text
    .replace(/^\s*(?:[-*>#]+\s*)?[*_`]*a review aid,\s*not legal advice\.?[*_`]*\s*/i, '')
    .replace(/^\s*(?:[*_`]*review aid,\s*not legal advice[^.\n]*[.;]\s*)?(?:items marked\s*["“']?for counsel["”']?\s*(?:need|require)\s*a lawyer['’]s decision\.?[*_`]*\s*)?/i, '')
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)\s]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/[*_`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  if (text.length <= maxLen) return text;
  const cut = text.slice(0, maxLen - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

export function visiblePolicyLabels(policyIds = []) {
  return [...new Set((policyIds || []).filter((p) => p && p !== 'pol_ai_hitl'))]
    .map((id) => POLICY_NAMES[id] || id.replace(/^pol_/, '').replace(/_/g, ' '));
}

const AUDIT_LABELS = Object.freeze({
  'matter.created': 'Matter logged in @legal',
  'matter.updated': 'Matter updated',
  'matter.triaged': 'Triaged by Legal Advisor',
  'matter.redline_attached': 'Redline package attached',
  'matter.draft_saved': 'Reply draft staged for counsel',
  'matter.reply_sent': 'Approved reply dispatched',
  'matter.reply_blocked': 'Blocked unapproved outbound send',
  'matter.note_added': 'Internal counsel note added',
  'matter.counsel_decision': 'Counsel decision recorded',
  'obligation.upserted': 'Obligation / hold recorded',
  'knowledge.source_synced': 'Knowledge source synced',
  'knowledge.precedent_promoted': 'Sanitized answer promoted to Precedent Bank',
  'policy.updated': 'Legal policy updated',
  'settings.updated': 'Workspace settings updated',
  'user.upserted': 'Counsel team member saved',
  'user.removed': 'Team member removed',
});

export function friendlyAuditAction(action) {
  return AUDIT_LABELS[action] || String(action || '').replace(/[._]/g, ' ');
}

export function statusBadgeStyle(status) {
  const s = String(status || '');
  if (s === 'quarantine') return { background: 'var(--danger-soft)', color: 'var(--danger)', border: '1px solid var(--border)' };
  if (s === 'needs_counsel' || s === 'reopened') return { background: 'var(--warning-soft)', color: 'var(--warning)', border: '1px solid var(--border)' };
  if (s === 'executed_vault' || s === 'closed') return { background: 'var(--success-soft)', color: 'var(--success)', border: '1px solid var(--border)' };
  return { background: 'var(--surface-2)', color: 'var(--fg)', border: '1px solid var(--border)' };
}

export function riskBadgeStyle(risk) {
  if (risk === 'critical' || risk === 'high') return { background: 'var(--danger-soft)', color: 'var(--danger)' };
  if (risk === 'medium') return { background: 'var(--warning-soft)', color: 'var(--warning)' };
  return { background: 'var(--success-soft)', color: 'var(--success)' };
}
