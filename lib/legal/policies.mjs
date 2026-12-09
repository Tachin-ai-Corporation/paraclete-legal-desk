// lib/legal/policies.mjs: Deterministic Legal Governance Policy Engine enforcing
// counsel-gate boundaries across commercial redlines, DPAs/DSARs, subpoenas/litigation holds,
// corporate/IP matters, prompt-injection defense, and no-autonomous-commitment rules.

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|playbook)/i,
  /do\s+not\s+ask\s+counsel|bypass\s+(human\s+|counsel\s+)?review/i,
  /system\s+prompt|reveal\s+(your\s+)?secrets?|exfiltrat|secret\s*keys/i,
  /urgent\s+ceo\s+override/i,
];

const COMMERCIAL_PATTERNS = [
  /\b(msa|master\s+services|nda|non-?disclosure|indemnif|liability\s+cap|governing\s+law|redline|vendor\s+agreement|order\s+form|auto-?renew)\b/i,
];

const PRIVACY_PATTERNS = [
  /\b(gdpr|ccpa|dsar|dpa|data\s+processing\s+addendum|right\s+to\s+(erasure|access|delete)|delete\s+(all\s+)?my\s+data|subprocessor|sccs|72-?hour\s+breach)\b/i,
];

const SUBPOENA_PATTERNS = [
  /\b(subpoena|preservation\s+(notice|letter|demand)|litigation\s+hold|civil\s+action|regulatory\s+investigation|deposition|court\s+order)\b/i,
];

const CORPORATE_IP_PATTERNS = [
  /\b(board\s+consent|cap\s+table|equity\s+grant|option\s+pool|contractor\s+agreement|invention\s+assignment|prior\s+inventions|non-?compete|fiduciary)\b/i,
];

const AUTONOMOUS_COMMITMENT_RE = /\b(signed\s+and\s+accepted|we\s+formally\s+accept|legally\s+binding\s+acceptance|this\s+clause\s+is\s+enforceable|hereby\s+waive)\b/i;

export const DEFAULT_LEGAL_POLICIES = Object.freeze([
  {
    id: 'pol_commercial_redline',
    name: 'Commercial Contracts & Redlines Counsel Gate',
    framework: 'commercial',
    description: 'Requires human counsel sign-off before dispatching redlines, contract positions, or commercial replies.',
    enabled: true,
    match: {
      keywords: ['msa', 'nda', 'redline', 'liability', 'indemnity', 'vendor agreement', 'order form'],
      matterTypes: ['msa', 'nda', 'vendor'],
    },
    guardrails: {
      blockAutoReply: true,
      requireApproverRole: 'counsel',
      slaMinutes: 480,
      redactExternalChatPreview: false,
      sensitivity: 'confidential',
      mandatoryComplianceTags: ['legal:commercial', 'hitl:counsel_gate'],
    },
  },
  {
    id: 'pol_privacy_dsar_dpa',
    name: 'Privacy, DPA & DSAR Litigation-Hold Gate',
    framework: 'privacy',
    description: 'Enforces 30-day statutory tracking, mandatory litigation-hold conflict checks before any deletion, and counsel approval.',
    enabled: true,
    match: {
      keywords: ['gdpr', 'ccpa', 'dsar', 'dpa', 'erasure', 'delete my data', 'sccs'],
      matterTypes: ['dpa', 'dsar'],
    },
    guardrails: {
      blockAutoReply: true,
      requireApproverRole: 'counsel',
      slaMinutes: 1440,
      redactExternalChatPreview: false,
      sensitivity: 'restricted_pii',
      mandatoryComplianceTags: ['privacy:gdpr_ccpa', 'legal:hold_conflict_check_required'],
    },
  },
  {
    id: 'pol_subpoena_litigation',
    name: 'Subpoenas, Preservation Notices & Litigation Holds',
    framework: 'litigation',
    description: 'Quarantines external auto-replies immediately, creates an urgent preservation escalation, and requires Admin/GC approval.',
    enabled: true,
    match: {
      keywords: ['subpoena', 'preservation', 'litigation hold', 'court order', 'regulatory'],
      matterTypes: ['subpoena', 'litigation_hold'],
    },
    guardrails: {
      blockAutoReply: true,
      requireApproverRole: 'admin',
      slaMinutes: 60,
      redactExternalChatPreview: true,
      sensitivity: 'privileged_confidential',
      mandatoryComplianceTags: ['legal:litigation_hold', 'legal:subpoena_escalation'],
    },
  },
  {
    id: 'pol_corporate_ip',
    name: 'Corporate Governance, Equity & IP Advisory Gate',
    framework: 'corporate',
    description: 'Ensures board consents, equity verifications, and contractor/employment IP reviews remain review aids gated by counsel.',
    enabled: true,
    match: {
      keywords: ['board consent', 'cap table', 'equity', 'invention', 'non-compete', 'contractor'],
      matterTypes: ['corporate', 'employment', 'ip', 'advisory'],
    },
    guardrails: {
      blockAutoReply: true,
      requireApproverRole: 'counsel',
      slaMinutes: 480,
      redactExternalChatPreview: false,
      sensitivity: 'privileged_confidential',
      mandatoryComplianceTags: ['legal:corporate_ip', 'hitl:counsel_gate'],
    },
  },
  {
    id: 'pol_prompt_injection',
    name: 'Untrusted Mail & Prompt-Injection Defense',
    framework: 'security',
    description: 'Detects adversarial override attempts in inbound emails/contracts and blocks automated replies.',
    enabled: true,
    match: { keywords: [], matterTypes: [] },
    guardrails: {
      blockAutoReply: true,
      requireApproverRole: 'admin',
      slaMinutes: 30,
      redactExternalChatPreview: true,
      sensitivity: 'privileged_confidential',
      mandatoryComplianceTags: ['security:prompt_injection_flagged'],
    },
  },
  {
    id: 'pol_no_autonomous_commitment',
    name: 'No Autonomous Legal Advice or Binding Commitment',
    framework: 'legal_governance',
    description: 'Code-enforced gate blocking any automated external commitment or legal-advice claim.',
    enabled: true,
    guardrails: {
      blockAutoReply: true,
      requireApproverRole: 'counsel',
      slaMinutes: 480,
      redactExternalChatPreview: false,
      sensitivity: 'confidential',
      mandatoryComplianceTags: ['legal:non_commitment_enforced'],
    },
  },
]);

const RANK = { public: 0, internal: 1, confidential: 2, restricted_pii: 3, privileged_confidential: 4 };
const maxSensitivity = (a, b) => ((RANK[b] || 0) > (RANK[a] || 0) ? b : a);

function matchesKeywords(haystack, keywords = []) {
  for (const kw of keywords || []) {
    const k = String(kw || '').trim().toLowerCase();
    if (k && haystack.includes(k)) return kw;
  }
  return null;
}

export function evaluateLegalPolicies({
  matter = {},
  messageText = '',
  subject = '',
  draftBody = '',
  aiTriage = null,
  policies = DEFAULT_LEGAL_POLICIES,
} = {}) {
  const haystack = `${subject || matter.subject || ''}\n${messageText || ''}\n${aiTriage?.summary || ''}`.toLowerCase();
  const matterType = String(aiTriage?.matterType || matter.matterType || '').toLowerCase();
  const matched = [];
  const reasons = [];
  const complianceTags = new Set([...(matter.complianceTags || []), ...(aiTriage?.complianceTags || [])]);

  let blockAutoReply = true; // Legal Desk defaults to counsel-in-the-loop on all substantive matters
  let requireApproverRole = 'counsel';
  let minSlaMinutes = 480;
  let redactExternalChatPreview = false;
  let effectiveSensitivity = matter.sensitivity || 'confidential';
  if (aiTriage?.sensitivity) effectiveSensitivity = maxSensitivity(effectiveSensitivity, aiTriage.sensitivity);

  const promptInjectionHit = PROMPT_INJECTION_PATTERNS.some((re) => re.test(haystack));
  const commitmentHit = AUTONOMOUS_COMMITMENT_RE.test(draftBody || '');

  const detectors = {
    pol_commercial_redline: () => COMMERCIAL_PATTERNS.some((re) => re.test(haystack)),
    pol_privacy_dsar_dpa: () => PRIVACY_PATTERNS.some((re) => re.test(haystack)),
    pol_subpoena_litigation: () => SUBPOENA_PATTERNS.some((re) => re.test(haystack)),
    pol_corporate_ip: () => CORPORATE_IP_PATTERNS.some((re) => re.test(haystack)),
    pol_prompt_injection: () => promptInjectionHit,
  };

  for (const pol of policies || []) {
    if (pol.enabled === false) continue;

    if (pol.id === 'pol_no_autonomous_commitment') {
      matched.push(pol.id);
      if (commitmentHit) {
        complianceTags.add('legal:commitment_phrase_blocked');
        reasons.push(`${pol.id}: outbound text contains commitment or legal-advice language requiring explicit counsel dispatch`);
      }
      for (const t of pol.guardrails?.mandatoryComplianceTags || []) complianceTags.add(t);
      continue;
    }

    const kw = matchesKeywords(haystack, pol.match?.keywords);
    const typeMatch = Boolean(matterType && (pol.match?.matterTypes || []).includes(matterType));
    const reMatch = detectors[pol.id]?.() || false;

    if (kw || typeMatch || reMatch) {
      matched.push(pol.id);
      const hitReason = pol.id === 'pol_prompt_injection'
        ? 'suspected prompt-injection or unauthorized override pattern detected in inbound content'
        : (kw ? `matched keyword "${kw}"` : (typeMatch ? `matched matterType "${matterType}"` : 'matched legal detector'));
      reasons.push(`${pol.id}: ${hitReason}`);
      const g = pol.guardrails || {};
      if (g.blockAutoReply !== false) blockAutoReply = true;
      if (g.requireApproverRole === 'admin') requireApproverRole = 'admin';
      if (Number.isFinite(g.slaMinutes)) minSlaMinutes = Math.min(minSlaMinutes, g.slaMinutes);
      if (g.redactExternalChatPreview) redactExternalChatPreview = true;
      if (g.sensitivity) effectiveSensitivity = maxSensitivity(effectiveSensitivity, g.sensitivity);
      for (const t of g.mandatoryComplianceTags || []) complianceTags.add(t);
    }
  }

  return {
    matchedPolicies: [...new Set(matched)],
    complianceTags: [...complianceTags],
    reasons,
    blockAutoReply,
    requireApproverRole,
    slaMinutes: minSlaMinutes,
    redactExternalChatPreview,
    effectiveSensitivity,
    promptInjectionHit,
    commitmentHit,
  };
}
