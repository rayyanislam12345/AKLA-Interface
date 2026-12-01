// The firm's Outlook mail, for the Hub's "Search Email" page: a word search
// of the firm's mailboxes, one email read whole, and one attachment fetched.
// Nothing here sends, moves, flags or deletes mail.
//
// It uses the SharePoint app ("AKLA WhatsApp Filer", app-only), which the
// firm's administrator granted Mail.Read for the mail filer. That permission
// reaches every mailbox in the firm, so this module only ever opens the
// mailboxes on its own list (the Hub's @akla.com.pk accounts, plus any named
// in MAIL_EXTRA_MAILBOXES), and the Hub only lets senior counsel, the founder
// and admins use it (server.js).
//
// The app cannot list the firm's users (no User.Read.All), which is why the
// list of mailboxes comes from the Hub.

const GRAPH = "https://graph.microsoft.com/v1.0";
const TIMEOUT_MS = 30_000;
export const MAX_ATTACHMENT_BYTES = 35 * 1024 * 1024;
export const MAX_BODY_CHARS = 60_000;

/** A failure the lawyer can be told about in the message's own words. */
export class MailError extends Error {
  constructor(message, { status = 502, code = "mail" } = {}) {
    super(message);
    this.name = "MailError";
    this.status = status;
    this.code = code;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const lower = (s) => String(s ?? "").trim().toLowerCase();

/** A date as Outlook's search takes it (YYYY-MM-DD), or null when it is not one. */
export function searchDate(value) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(value ?? "").trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return Number.isNaN(d.getTime()) || d.getUTCDate() !== +m[3] ? null : d.toISOString().slice(0, 10);
}

/** One name or address for from:/to:, with nothing that could close the search early. */
const person = (value) => String(value ?? "").replace(/["\\()]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

/**
 * The search as Outlook takes it: the words (quoted phrases and OR kept as
 * written), with the sender, recipient, dates and attachments as filters.
 * Returns null when there is nothing to search for. The whole of it goes in
 * one pair of quotes, so a quote inside is escaped.
 *
 * The parts are joined with AND: without it Outlook silently ignores a date
 * range (tested on the firm's mailboxes, 1 Dec 2026). Words joined with OR
 * are bracketed so the AND applies to all of them.
 */
export function buildMailQuery({ words, from, to, after, before, attachments } = {}) {
  let q = String(words ?? "").replace(/[“”]/g, '"').replace(/\\/g, " ").replace(/[()]/g, " ").replace(/\s+/g, " ").trim();
  if ((q.match(/"/g) ?? []).length % 2) q = q.replace(/"([^"]*)$/, "$1").trim();
  const parts = [];
  if (q.replace(/["\s]/g, "")) parts.push(/\bOR\b/.test(q) ? `(${q})` : q);
  const f = person(from);
  const t = person(to);
  if (f) parts.push(/\s/.test(f) ? `from:(${f})` : `from:${f}`);
  if (t) parts.push(/\s/.test(t) ? `to:(${t})` : `to:${t}`);
  if (searchDate(after)) parts.push(`received>=${searchDate(after)}`);
  if (searchDate(before)) parts.push(`received<=${searchDate(before)}`);
  if (attachments) parts.push("hasattachments:true");
  if (!parts.length) return null;
  return `"${parts.join(" AND ").replace(/"/g, '\\"')}"`;
}

const address = (r) => ({ name: r?.emailAddress?.name || null, address: lower(r?.emailAddress?.address) || null });

/** Outlook's answer for one email, as the search's results carry it. */
export function hitToEmail(m, mailbox) {
  if (!m?.id) return null;
  return {
    id: m.id,
    mailbox,
    subject: String(m.subject ?? "").trim() || "(no subject)",
    from: address(m.from),
    to: (m.toRecipients ?? []).map(address).filter((a) => a.address),
    cc: (m.ccRecipients ?? []).map(address).filter((a) => a.address),
    date: m.receivedDateTime ?? m.sentDateTime ?? null,
    preview: String(m.bodyPreview ?? "").replace(/\s+/g, " ").trim().slice(0, 400),
    hasAttachments: !!m.hasAttachments,
    internetMessageId: m.internetMessageId ?? null,
    conversationId: m.conversationId ?? null,
    webLink: m.webLink ?? null,
    folder: m.parentFolderId ?? null,
  };
}

/** Text the way Outlook gives it, with quoted replies' long runs of blank lines and lines of underscores tidied. */
export function tidyBody(text) {
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\u00a0]+\n/g, "\n")
    .replace(/_{10,}/g, "──────────")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_BODY_CHARS);
}

const SELECT = "id,subject,from,toRecipients,ccRecipients,receivedDateTime,sentDateTime,bodyPreview,hasAttachments,internetMessageId,conversationId,webLink,parentFolderId";

/**
 * The connection.
 * @param env           sharePointEnv()'s answer (the same app)
 * @param listMailboxes () => Promise<[{ address, name }]>, the mailboxes it may open
 */
export function createMail({ env, listMailboxes, fetchImpl = fetch, log = () => {}, wait = sleep, mailboxTtlMs = 10 * 60 * 1000, concurrency = 4 }) {
  let token = null;
  let tokenExpires = 0;
  let boxes = null;
  let boxesAt = 0;
  const missing = new Set(); // addresses with no mailbox (a Hub account with no Outlook)

  const withTimeout = (signal) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS));

  async function accessToken(signal) {
    if (token && Date.now() < tokenExpires - 300_000) return token;
    const resp = await fetchImpl(`https://login.microsoftonline.com/${env.AZURE_TENANT_ID}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: env.AZURE_CLIENT_ID, client_secret: env.AZURE_CLIENT_SECRET, scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" }).toString(),
      signal: withTimeout(signal),
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok || !body.access_token) {
      log(`mail: sign-in refused (${resp.status}): ${String(body.error_description ?? body.error ?? "").slice(0, 200)}`);
      throw new MailError("The Hub could not sign in to Outlook. Ask an administrator to check the mail app's key.", { status: 502, code: "sign_in" });
    }
    token = body.access_token;
    tokenExpires = Date.now() + Number(body.expires_in ?? 3600) * 1000;
    return token;
  }

  async function call(path, { signal, raw = false, headers = {} } = {}) {
    for (let attempt = 0; ; attempt++) {
      const resp = await fetchImpl(GRAPH + path, { headers: { Authorization: `Bearer ${await accessToken(signal)}`, ...headers }, signal: withTimeout(signal) });
      if (resp.ok && raw) {
        if (Number(resp.headers?.get?.("content-length")) > MAX_ATTACHMENT_BYTES) {
          await resp.body?.cancel?.().catch(() => {});
          throw new MailError("The attachment is too large to fetch here.", { status: 413, code: "too_large" });
        }
        return { bytes: new Uint8Array(await resp.arrayBuffer()), type: resp.headers?.get?.("content-type") || "application/octet-stream" };
      }
      if (resp.ok) return resp.json().catch(() => ({}));
      if ([429, 503, 504].includes(resp.status) && attempt < 3) {
        await wait(Math.min(Number(resp.headers?.get?.("Retry-After")) || 2 ** attempt, 8) * 1000);
        continue;
      }
      const detail = await resp.json().catch(() => ({}));
      const code = String(detail?.error?.code ?? "");
      if (resp.status === 401 || (resp.status === 403 && code !== "ErrorAccessDenied")) {
        throw new MailError("Email search is not switched on: the Hub's mail app has no permission to read the firm's mail.", { status: 503, code: "not_approved" });
      }
      throw new MailError(String(detail?.error?.message ?? `Outlook answered ${resp.status}`), { status: resp.status, code: resp.status === 404 || code === "MailboxNotEnabledForRESTAPI" || code === "ErrorAccessDenied" ? "no_mailbox" : "graph" });
    }
  }

  /** The mailboxes it may open, [{ address, name }], refreshed every ten minutes. */
  async function mailboxes() {
    if (boxes && Date.now() - boxesAt < mailboxTtlMs) return boxes;
    const listed = await listMailboxes();
    const byAddress = new Map();
    for (const box of listed ?? []) {
      const a = lower(box?.address);
      if (a && !byAddress.has(a)) byAddress.set(a, { address: a, name: String(box.name ?? "").trim() || a });
    }
    boxes = [...byAddress.values()];
    boxesAt = Date.now();
    return boxes;
  }

  /** The mailbox as it is on the list, or a MailError: only listed mailboxes are ever opened. */
  async function listed(mailbox) {
    const a = lower(mailbox);
    const box = (await mailboxes()).find((b) => b.address === a);
    if (!box) throw new MailError("That mailbox is not one of the firm's mailboxes the Hub searches.", { status: 403, code: "not_listed" });
    return box;
  }

  /** Runs `fn` over `items`, at most `concurrency` at once, in order. */
  async function eachLimited(items, fn) {
    const out = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }));
    return out;
  }

  /**
   * Emails matching the search in one mailbox, or in every listed one.
   * The same email in several mailboxes (the sender's Sent Items and each
   * recipient's Inbox) comes back once, with every mailbox it is in.
   * @returns {Promise<{ emails: object[], query: string, searched: number, unreadable: string[] }>}
   */
  async function search({ words, mailbox = null, from = null, to = null, after = null, before = null, attachments = false, size = 10, signal }) {
    const query = buildMailQuery({ words, from, to, after, before, attachments });
    if (!query) return { emails: [], query: "", searched: 0, unreadable: [] };
    const targets = mailbox ? [await listed(mailbox)] : (await mailboxes()).filter((b) => !missing.has(b.address));
    const top = Math.max(1, Math.min(size, 25));
    const unreadable = [];
    const perBox = await eachLimited(targets, async (box) => {
      try {
        const answer = await call(`/users/${encodeURIComponent(box.address)}/messages?$search=${encodeURIComponent(query)}&$top=${top}&$select=${SELECT}`, { signal });
        return (answer.value ?? []).map((m) => hitToEmail(m, box.address)).filter(Boolean);
      } catch (err) {
        if (err?.code === "not_approved" || signal?.aborted) throw err;
        if (err?.code === "no_mailbox") missing.add(box.address);
        else log(`mail: search in ${box.address} failed: ${err?.message ?? err}`);
        unreadable.push(box.name);
        return [];
      }
    });
    // Merge: newest first (Outlook's own order within a mailbox), one entry per email.
    const merged = new Map();
    for (const email of perBox.flat()) {
      const key = email.internetMessageId || `${email.mailbox}:${email.id}`;
      const kept = merged.get(key);
      if (kept) {
        if (!kept.mailboxes.includes(email.mailbox)) kept.mailboxes.push(email.mailbox);
      } else merged.set(key, { ...email, mailboxes: [email.mailbox] });
    }
    const emails = [...merged.values()].sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
    return { emails, query, searched: targets.length - unreadable.length, unreadable };
  }

  /** One email whole: its text, recipients and the list of its attachments. */
  async function message({ mailbox, id, signal }) {
    const box = await listed(mailbox);
    const base = `/users/${encodeURIComponent(box.address)}/messages/${encodeURIComponent(id)}`;
    const [m, atts] = await Promise.all([
      call(`${base}?$select=${SELECT},body`, { signal, headers: { Prefer: 'outlook.body-content-type="text"' } }),
      call(`${base}/attachments?$select=id,name,size,contentType,isInline`, { signal }).catch((err) => {
        if (err?.code === "not_approved") throw err;
        log(`mail: attachments of a message in ${box.address} failed: ${err?.message ?? err}`);
        return { value: [] };
      }),
    ]);
    const email = hitToEmail(m, box.address);
    return {
      ...email,
      mailboxName: box.name,
      body: tidyBody(m.body?.content),
      attachments: (atts.value ?? [])
        .filter((a) => !a.isInline && a["@odata.type"] !== "#microsoft.graph.referenceAttachment")
        .map((a) => ({ id: a.id, name: a.name || "attachment", size: typeof a.size === "number" ? a.size : null, contentType: a.contentType || null, kind: a["@odata.type"] === "#microsoft.graph.itemAttachment" ? "email" : "file" })),
    };
  }

  /** One attachment's bytes. An attached email comes as its .eml text. */
  async function attachment({ mailbox, messageId, attachmentId, signal }) {
    const box = await listed(mailbox);
    const path = `/users/${encodeURIComponent(box.address)}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`;
    const meta = await call(`${path}?$select=id,name,size,contentType`, { signal });
    if (typeof meta.size === "number" && meta.size > MAX_ATTACHMENT_BYTES) throw new MailError("The attachment is too large to fetch here.", { status: 413, code: "too_large" });
    const { bytes, type } = await call(`${path}/$value`, { signal, raw: true });
    const isEmail = meta["@odata.type"] === "#microsoft.graph.itemAttachment";
    const name = String(meta.name || "attachment") + (isEmail && !/\.eml$/i.test(meta.name ?? "") ? ".eml" : "");
    return { bytes, name, contentType: isEmail ? "message/rfc822" : meta.contentType || type };
  }

  /**
   * How far back each mailbox goes: { address: "YYYY-MM-DD" | null }, the
   * date of its oldest email, looked up once every six hours. The search
   * reaches only the newest few hundred matches of a word, so the model needs
   * this to know when to search by dates and when an older email cannot be
   * there at all.
   */
  let reach = null;
  let reachAt = 0;
  async function coverage(signal) {
    if (reach && Date.now() - reachAt < 6 * 60 * 60 * 1000) return reach;
    const list = (await mailboxes()).filter((b) => !missing.has(b.address));
    const dates = await eachLimited(list, async (box) => {
      try {
        const answer = await call(`/users/${encodeURIComponent(box.address)}/messages?$orderby=receivedDateTime asc&$top=1&$select=receivedDateTime`, { signal });
        return String(answer.value?.[0]?.receivedDateTime ?? "").slice(0, 10) || null;
      } catch (err) {
        if (err?.code === "not_approved" || signal?.aborted) throw err;
        if (err?.code === "no_mailbox") missing.add(box.address);
        return null;
      }
    });
    reach = Object.fromEntries(list.map((b, i) => [b.address, dates[i]]));
    reachAt = Date.now();
    return reach;
  }

  return { search, message, attachment, mailboxes, coverage };
}
