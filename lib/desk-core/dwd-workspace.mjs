// lib/desk-core/dwd-workspace.mjs: Domain-Wide Delegation Google Workspace client for
// Gmail (`gmail.readonly` + optional `gmail.send` with simulated-outbox fallback), Docs, and Drive.

import { getGcpAccessToken } from './firestore.mjs';

const IAM_CREDS = 'https://iamcredentials.googleapis.com/v1';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const DOCS_API = 'https://docs.googleapis.com/v1/documents';

const dwdCache = new Map();

export function extractEmail(value) {
  const s = String(value || '').trim();
  const angled = /<([^<>\s]+@[^<>\s]+)>/.exec(s);
  if (angled) return angled[1].toLowerCase();
  const bare = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(s);
  return bare ? bare[0].toLowerCase() : '';
}

export function displayName(value) {
  const s = String(value || '').trim();
  const m = /^(.*?)<[^<>\s]+@[^<>\s]+>$/.exec(s);
  return m ? m[1].trim().replace(/^["']|["']$/g, '').trim() : '';
}

function header(headers, name) {
  const h = (headers || []).find((x) => String(x?.name || '').toLowerCase() === name.toLowerCase());
  return h?.value ?? '';
}

function decodeBody(data, contentType) {
  const bytes = Buffer.from(String(data || ''), 'base64url');
  const charset = /charset\s*=\s*"?([^";\s]+)"?/i.exec(contentType || '')?.[1] || 'utf-8';
  try { return new TextDecoder(charset.toLowerCase(), { fatal: false }).decode(bytes); }
  catch { return new TextDecoder('utf-8', { fatal: false }).decode(bytes); }
}

export function decodeHtmlEntities(text) {
  const MAP = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—' };
  return String(text ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : whole;
    }
    return MAP[code.toLowerCase()] ?? whole;
  });
}

export function htmlToText(html) {
  return decodeHtmlEntities(
    String(html ?? '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|ul|ol|h[1-6]|table|blockquote)\s*>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '\n- ')
      .replace(/<[^>]+>/g, ''),
  ).replace(/[ \t\u00a0]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

export function sanitizeEmailHtml(html) {
  return String(html || '')
    .replace(/<(script|iframe|object|embed|form|meta|base|link)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(script|iframe|object|embed|form|meta|base|link)\b[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*["']\s*javascript:[^"']*["']/gi, '$1="#"');
}

export function parseGmailMessage(raw) {
  const plain = [];
  const html = [];
  const attachments = [];
  const walk = (part) => {
    if (!part) return;
    const type = String(part.mimeType || '').toLowerCase();
    const contentType = header(part.headers, 'Content-Type') || type;
    const disposition = header(part.headers, 'Content-Disposition');
    const isFile = Boolean(part.filename) || /^attachment/i.test(disposition);
    if (Array.isArray(part.parts) && part.parts.length) {
      for (const child of part.parts) walk(child);
    } else if (isFile) {
      attachments.push({
        partId: part.partId || '',
        filename: part.filename || `attachment-${attachments.length + 1}`,
        mimeType: type || 'application/octet-stream',
        size: Number(part.body?.size || 0),
        attachmentId: part.body?.attachmentId || null,
        inline: /^inline/i.test(disposition),
      });
    } else if (type === 'text/plain' && part.body?.data) {
      plain.push(decodeBody(part.body.data, contentType));
    } else if (type === 'text/html' && part.body?.data) {
      html.push(decodeBody(part.body.data, contentType));
    }
  };
  walk(raw?.payload);
  const headers = raw?.payload?.headers || [];
  const rawHtml = html.join('\n').trim();
  const textBody = plain.length ? plain.join('\n').replace(/\r\n/g, '\n').trim() : htmlToText(rawHtml);

  return {
    id: raw?.id || '',
    threadId: raw?.threadId || '',
    historyId: raw?.historyId ? String(raw.historyId) : null,
    labelIds: raw?.labelIds || [],
    snippet: decodeHtmlEntities(raw?.snippet || ''),
    from: header(headers, 'From'),
    to: header(headers, 'To'),
    cc: header(headers, 'Cc'),
    replyTo: header(headers, 'Reply-To'),
    deliveredTo: header(headers, 'Delivered-To'),
    subject: header(headers, 'Subject') || '(no subject)',
    date: header(headers, 'Date'),
    internalDate: raw?.internalDate ? Number(raw.internalDate) : null,
    messageIdHeader: header(headers, 'Message-ID'),
    inReplyTo: header(headers, 'In-Reply-To'),
    references: header(headers, 'References'),
    autoSubmitted: header(headers, 'Auto-Submitted'),
    precedence: header(headers, 'Precedence'),
    listId: header(headers, 'List-Id'),
    mailingList: header(headers, 'Mailing-list'),
    xOriginalSender: header(headers, 'X-Original-Sender'),
    xOriginalFrom: header(headers, 'X-Original-From'),
    textBody,
    htmlSanitized: rawHtml ? sanitizeEmailHtml(rawHtml) : '',
    attachments,
  };
}

export const BOUNCE_LOCAL = /^(mailer-daemon|postmaster|bounces?)@/i;
export const NO_REPLY_LOCAL = /^(noreply|no-reply|donotreply|do-not-reply|auto-confirm)@/i;
export const AUTOMATED_LOCAL = /^(mailer-daemon|postmaster|noreply|no-reply|donotreply|do-not-reply|auto-confirm|bounces?)@/i;

export function resolveEffectiveSender(msg, { intakeAddress = '', watchedMailbox = '', aliases = [] } = {}) {
  const fromEmail = extractEmail(msg?.from);
  const fromName = displayName(msg?.from);
  const replyToEmail = extractEmail(msg?.replyTo);
  const replyToName = displayName(msg?.replyTo);
  const intakeSet = new Set(
    [intakeAddress, watchedMailbox, ...(Array.isArray(aliases) ? aliases : [])]
      .map(extractEmail)
      .filter(Boolean),
  );
  const isIntake = (addr) => Boolean(addr) && intakeSet.has(addr);

  if (replyToEmail && replyToEmail !== fromEmail && !isIntake(replyToEmail) && !AUTOMATED_LOCAL.test(replyToEmail)) {
    return { email: replyToEmail, name: replyToName || fromName, relayedBy: fromEmail || null };
  }
  if (isIntake(fromEmail)) {
    const xOrig = extractEmail(msg?.xOriginalSender) || extractEmail(msg?.xOriginalFrom);
    if (xOrig && !isIntake(xOrig) && !AUTOMATED_LOCAL.test(xOrig)) {
      return { email: xOrig, name: fromName.replace(/\s*'?\s*via\s+.+$/i, '').trim(), relayedBy: fromEmail };
    }
  }
  return { email: fromEmail, name: fromName, relayedBy: null };
}

function encodePlainMime({ from = '', to, cc = '', subject, body, inReplyTo = '', refs = [] }) {
  const cleanBody = String(body || '').replace(/\r?\n/g, '\r\n').trim();
  const lines = [];
  if (from) lines.push(`From: ${from}`);
  lines.push(`To: ${to}`);
  if (cc) lines.push(`Cc: ${cc}`);
  lines.push(`Subject: ${subject}`);
  if (inReplyTo) lines.push(`In-Reply-To: ${inReplyTo}`);
  if (refs.length) lines.push(`References: ${refs.join(' ')}`);
  lines.push('MIME-Version: 1.0');
  lines.push('Content-Type: text/plain; charset=UTF-8');
  lines.push('Content-Transfer-Encoding: base64');
  const b64 = Buffer.from(`${cleanBody}\r\n`, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n').trim();
  const mime = `${lines.join('\r\n')}\r\n\r\n${b64}`;
  return { raw: Buffer.from(mime, 'utf8').toString('base64url'), mime, to, from, cc, subject };
}

export function buildReplyMime({ original = {}, body, from = '', to = '', cc = '', subject = '' } = {}) {
  const recipient = String(to || original?.replyTo || original?.from || '').trim();
  const cleanBody = String(body || '').trim();
  if (!recipient) throw new Error('Reply recipient is missing');
  if (!cleanBody) throw new Error('Reply body cannot be empty');

  const subj = String(subject || '').trim()
    || (/^re:\s/i.test(original?.subject || '') ? original.subject : `Re: ${original?.subject || 'Legal Matter'}`);
  const inReplyTo = String(original?.messageIdHeader || '').trim();
  const refs = String(original?.references || '').trim().split(/\s+/).filter(Boolean);
  if (inReplyTo && !refs.includes(inReplyTo)) refs.push(inReplyTo);

  return encodePlainMime({ from, to: recipient, cc, subject: subj, body, inReplyTo, refs });
}

export function isSimulationRecipient(email) {
  const lower = extractEmail(email);
  return /@(?:example\.(?:com|org|net)|.*\.example\.com)$/i.test(lower);
}

export function createWorkspaceClient({
  dwdSigner,
  getGcpToken = () => getGcpAccessToken(),
  fetch = globalThis.fetch,
  now = Date.now,
} = {}) {
  async function getDwdToken(subjectEmail, scopes) {
    const scopeStr = [...scopes].sort().join(' ');
    const key = `${subjectEmail}|${scopeStr}`;
    const cached = dwdCache.get(key);
    if (cached && now() < cached.expiresAt - 90_000) return cached.token;

    const iat = Math.floor(now() / 1000);
    const claims = { iss: dwdSigner, sub: subjectEmail, scope: scopeStr, aud: OAUTH_TOKEN_URL, iat, exp: iat + 3600 };
    const gcpTok = await getGcpToken();
    const signRes = await fetch(
      `${IAM_CREDS}/projects/-/serviceAccounts/${encodeURIComponent(dwdSigner)}:signJwt`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${gcpTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: JSON.stringify(claims) }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!signRes.ok) throw new Error(`DWD signJwt failed (${signRes.status}): ${await signRes.text()}`);
    const { signedJwt } = await signRes.json();

    const exRes = await fetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signedJwt }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!exRes.ok) throw new Error(`DWD OAuth exchange failed (${exRes.status}): ${await exRes.text()}`);
    const tok = await exRes.json();
    dwdCache.set(key, { token: tok.access_token, expiresAt: now() + (tok.expires_in || 3600) * 1000 });
    return tok.access_token;
  }

  async function gmailReq(mailbox, scopes, method, path, { query = {}, jsonBody = null } = {}) {
    const token = await getDwdToken(mailbox, scopes);
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === '') continue;
      if (Array.isArray(v)) for (const item of v) q.append(k, String(item));
      else q.set(k, String(v));
    }
    const qs = q.toString();
    const res = await fetch(`${GMAIL_API}${path}${qs ? `?${qs}` : ''}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(jsonBody ? { 'Content-Type': 'application/json' } : {}) },
      ...(jsonBody ? { body: JSON.stringify(jsonBody) } : {}),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) {
      const err = new Error(`Gmail ${method} ${path} failed (${res.status}): ${data?.error?.message || text}`);
      err.status = res.status;
      throw err;
    }
    return data ?? {};
  }

  const READ_SCOPE = ['https://www.googleapis.com/auth/gmail.readonly'];
  const SEND_SCOPE = ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/gmail.readonly'];
  const DOCS_SCOPE = ['https://www.googleapis.com/auth/documents'];
  const DRIVE_SCOPE = ['https://www.googleapis.com/auth/drive'];

  const FOLDER_MIME = 'application/vnd.google-apps.folder';
  const GOOGLE_DOC_MIME = 'application/vnd.google-apps.document';
  const GOOGLE_SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
  const GOOGLE_SLIDES_MIME = 'application/vnd.google-apps.presentation';

  function extractDriveId(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (/^[A-Za-z0-9_-]{10,128}$/.test(s) && !/^https?:/i.test(s)) return s;
    const m = /\/(?:d|folders)\/([A-Za-z0-9_-]{10,128})|[?&]id=([A-Za-z0-9_-]{10,128})/.exec(s);
    return m ? (m[1] || m[2]) : null;
  }

  async function driveFetch(mailbox, url, expect = 'json') {
    const token = await getDwdToken(mailbox, DRIVE_SCOPE);
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Drive API failed (${res.status}): ${txt.slice(0, 300)}`);
    }
    return expect === 'text' ? res.text() : res.json();
  }

  return {
    watchMailbox: (mailbox, topicName) => gmailReq(mailbox, READ_SCOPE, 'POST', '/watch', {
      jsonBody: { topicName, labelFilterBehavior: 'INCLUDE', labelIds: ['INBOX', 'SENT', 'SPAM'] },
    }),

    listHistory: (mailbox, startHistoryId) => gmailReq(mailbox, READ_SCOPE, 'GET', '/history', {
      query: { startHistoryId, historyTypes: ['messageAdded', 'labelAdded', 'labelRemoved'], maxResults: 100 },
    }),

    listMessages: (mailbox, { q = '', maxResults = 50, includeSpamTrash = false } = {}) => gmailReq(mailbox, READ_SCOPE, 'GET', '/messages', {
      query: { ...(q ? { q } : {}), maxResults, ...(includeSpamTrash ? { includeSpamTrash: true } : {}) },
    }),

    getMessage: async (mailbox, id) => parseGmailMessage(
      await gmailReq(mailbox, READ_SCOPE, 'GET', `/messages/${encodeURIComponent(id)}`, { query: { format: 'full' } }),
    ),

    getThread: async (mailbox, id) => {
      const thr = await gmailReq(mailbox, READ_SCOPE, 'GET', `/threads/${encodeURIComponent(id)}`, { query: { format: 'full' } });
      return { id: thr.id || id, messages: (thr.messages || []).map(parseGmailMessage) };
    },

    listSendAs: async (mailbox) => {
      const r = await gmailReq(mailbox, READ_SCOPE, 'GET', '/settings/sendAs');
      return (r.sendAs || []).map((a) => ({
        email: extractEmail(a.sendAsEmail),
        displayName: a.displayName || '',
        isPrimary: a.isPrimary === true,
        verificationStatus: a.verificationStatus || (a.isPrimary ? 'accepted' : 'unknown'),
      }));
    },

    sendReply: async (mailbox, { original, body, from, to, cc, subject, outboxMode = 'auto' }) => {
      const built = buildReplyMime({ original, body, from, to, cc, subject });
      if (outboxMode === 'ledger' || isSimulationRecipient(built.to) || !mailbox) {
        return {
          id: `sim_out_${now()}`,
          threadId: original?.threadId || null,
          from: built.from || mailbox || 'legal@example.com',
          to: built.to,
          subject: built.subject,
          deliveryTransport: 'simulated_outbox',
          mimePreview: built.mime.slice(0, 600),
        };
      }
      try {
        const sent = await gmailReq(mailbox, SEND_SCOPE, 'POST', '/messages/send', {
          jsonBody: { raw: built.raw, ...(original?.threadId ? { threadId: original.threadId } : {}) },
        });
        return {
          id: sent.id,
          threadId: sent.threadId || original?.threadId,
          from: built.from || mailbox,
          to: built.to,
          subject: built.subject,
          deliveryTransport: 'gmail_send',
        };
      } catch (err) {
        const hasAliasFrom = built.from && built.from.toLowerCase() !== String(mailbox).toLowerCase();
        if (hasAliasFrom && (err.status === 400 || err.status === 403) && /from|sendas|send-as|alias/i.test(err.message)) {
          const fallback = buildReplyMime({ original, body, from: mailbox, to, cc, subject });
          const sent = await gmailReq(mailbox, SEND_SCOPE, 'POST', '/messages/send', {
            jsonBody: { raw: fallback.raw, ...(original?.threadId ? { threadId: original.threadId } : {}) },
          });
          return {
            id: sent.id,
            threadId: sent.threadId || original?.threadId,
            from: fallback.from || mailbox,
            to: fallback.to,
            subject: fallback.subject,
            deliveryTransport: 'gmail_send',
            fallbackFromMailbox: true,
          };
        }
        if (/unauthorized_client|insufficient|scope/i.test(err.message)) {
          return {
            id: `outbox_${now()}`,
            threadId: original?.threadId || null,
            from: built.from || mailbox,
            to: built.to,
            subject: built.subject,
            deliveryTransport: 'ledger_outbox',
            warning: 'gmail.send is not granted on this Workspace role; recorded in outbox ledger.',
          };
        }
        throw err;
      }
    },

    readGoogleDocText: async (mailbox, docId) => {
      const token = await getDwdToken(mailbox, DOCS_SCOPE);
      const res = await fetch(`${DOCS_API}/${encodeURIComponent(docId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`Docs API failed for ${docId} (${res.status})`);
      const doc = await res.json();
      const chunks = [];
      for (const el of doc?.body?.content || []) {
        for (const pe of el?.paragraph?.elements || []) {
          if (pe?.textRun?.content) chunks.push(pe.textRun.content);
        }
      }
      return { title: doc?.title || docId, text: chunks.join('').trim() };
    },

    getDriveFileMeta: async (mailbox, target) => {
      const id = extractDriveId(target);
      if (!id) throw new Error(`Invalid Drive link or id: ${target}`);
      return driveFetch(
        mailbox,
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=id,name,mimeType,modifiedTime,webViewLink,shortcutDetails(targetId,targetMimeType)`,
      );
    },

    listDriveFolder: async (mailbox, folderTarget) => {
      const folderId = extractDriveId(folderTarget);
      if (!folderId) throw new Error(`Invalid Drive folder link or id: ${folderTarget}`);
      const q = `trashed = false and '${folderId.replace(/'/g, "\\'")}' in parents`;
      const data = await driveFetch(
        mailbox,
        `https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=allDrives&pageSize=200&q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,name,mimeType,modifiedTime,webViewLink,shortcutDetails(targetId,targetMimeType))')}`,
      );
      return Array.isArray(data?.files) ? data.files : [];
    },

    exportDriveFileText: async (mailbox, fileMeta) => {
      if (!fileMeta?.id || fileMeta.mimeType === FOLDER_MIME) return null;
      let exportMime = '';
      let kind = 'drive_file';
      if (fileMeta.mimeType === GOOGLE_DOC_MIME) {
        exportMime = 'text/markdown';
        kind = 'drive_doc';
      } else if (fileMeta.mimeType === GOOGLE_SHEET_MIME) {
        exportMime = 'text/csv';
        kind = 'drive_sheet';
      } else if (fileMeta.mimeType === GOOGLE_SLIDES_MIME) {
        exportMime = 'text/plain';
        kind = 'drive_slides';
      } else if (/^(text\/|application\/json)/.test(fileMeta.mimeType || '') || /\.(md|txt|csv|json)$/i.test(fileMeta.name || '')) {
        const text = await driveFetch(
          mailbox,
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileMeta.id)}?supportsAllDrives=true&alt=media`,
          'text',
        );
        return { kind: 'drive_file', text };
      } else {
        return null;
      }
      const text = await driveFetch(
        mailbox,
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileMeta.id)}/export?mimeType=${encodeURIComponent(exportMime)}`,
        'text',
      );
      return { kind, text };
    },
  };
}
