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

export function statusBadgeStyle(status) {
  switch (status) {
    case 'quarantine':
      return { background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca' };
    case 'needs_counsel':
    case 'reopened':
      return { background: '#fffbeb', color: '#b45309', border: '1px solid #fde68a' };
    case 'counterparty_waiting':
      return { background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe' };
    case 'executed_vault':
    case 'closed':
      return { background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0' };
    default:
      return { background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1' };
  }
}

export function riskBadgeStyle(risk) {
  switch (risk) {
    case 'critical':
      return { background: '#7f1d1d', color: '#ffffff' };
    case 'high':
      return { background: '#fee2e2', color: '#b91c1c' };
    case 'medium':
      return { background: '#fef3c7', color: '#92400e' };
    default:
      return { background: '#dcfce7', color: '#166534' };
  }
}
