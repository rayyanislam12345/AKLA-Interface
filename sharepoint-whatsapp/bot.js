// The WhatsApp file finder: what to do with one incoming message. A firm
// member messages the number describing a file; this runs the same search
// as the Hub's "Search SharePoint" page, replies with what it found and why,
// and sends the files themselves as WhatsApp documents.
//
// A request that speaks of an email ("the email where KPT sent its
// comments") is searched for in the firm's Outlook mailboxes instead, the
// same search as the Hub's "Search Email" page. The reply lists the emails
// found with the names of their attachments; a number picked from that list
// sends the email's text and its attachments. Email reaches every mailbox,
// so only the owners and the people they let in to it may ask for one.
//
// Nothing here knows about WhatsApp's library or about HTTP: the messenger
// (`wa`), the SharePoint and mail connections, the searches and the list of
// allowed people are handed in, so all of it runs in tests without a phone.

export const LIMITS = {
  autoSend: 3,          // strong matches sent without being asked for
  listed: 12,           // files named in the reply (all the search can report)
  pickAtOnce: 12,       // files one "send 1, 2 and 3" (or "all") may fetch: the whole list
  perDay: 30,           // searches one person may run in a day
  atOnce: 2,            // searches running at the same moment, all people together
  emailsAtOnce: 5,      // emails one pick may send, each with its attachments
  sendBytes: 20 * 1024 * 1024,      // an attachment larger than this is not sent (WhatsApp Web chokes)
  emailChars: 6000,     // an email's own text sent, at most, split into messages of
  messageChars: 3500,   // this many characters
  rememberMs: 2 * 60 * 60 * 1000,   // how long "send 2" still refers to the last list
  staleMs: 10 * 60 * 1000,          // a message older than this (the service was down) is not answered
  voiceSeconds: 120,    // a voice note longer than this is not listened to
  voiceBytes: 8 * 1024 * 1024,      // nor one larger than this
};

const HELP = `This is AKLA's file finder. Tell me the file you need in plain words, for example:

_our comments on the KPT direct agreement_

I look through the firm's SharePoint Data Room and send you the file here. You can also say it in a voice note, in English or Urdu. Scanned PDFs can only be found by their file name.`;

const EMAIL_HELP = `

To find an email, say it is an email, for example:

_the email where KPT sent its comments on the direct agreement_

I list the emails I find with the documents attached to each. Reply with a number and I send you that email's text and its attachments.`;

const OWNER_HELP = `

You manage who may use this number:
*add 0300 1234567 Name* lets someone in
*remove 0300 1234567* takes them off
*email on 0300 1234567* lets someone on the list search the firm's email (*email off …* stops it)
*list* shows who is on the list and who has tried`;

const GREETING = /^(hi+|hello+|hey+|salam|salaam|assalam\S*( o)?( alaikum| alaykum)?|aoa|help|menu|start|\?+)[\s.!?]*$/i;
const NOTHING_TO_DO = /^(ok(ay)?|thanks?( you)?|thank you|thx|got it|great|perfect|noted|jazak\S*( allah)?( khair)?|👍+)[\s.!?]*$/i;
const NUMBER = String.raw`\+?[\d\s()-]{7,20}`;
const EMAIL = /\b(e[- ]?mails?|e[- ]?mailed|mails?|mailed|inbox|outlook|correspondence)\b/i;

/** Whether a request is for an email rather than a file: it says so, in whatever words. */
export const wantsEmail = (text) => EMAIL.test(String(text ?? ""));

/** The numbers in a reply like "2", "send 1 and 3" or "#2, 4"; "all"; or null when the message is not a pick. */
export function picksIn(text) {
  const rest = String(text ?? "").toLowerCase().replace(/[.!?]+$/, "")
    .replace(/^(please\s+)?(send|share|give|get|forward)(\s+me)?\s+/, "")
    .replace(/^(the\s+)?(files?|e-?mails?|numbers?|nos?\.?|#)\s*/, "")
    .replace(/\s+please$/, "")
    .trim();
  if (/^(all|all of them|everything|both)$/.test(rest)) return "all";
  if (!/^\d{1,2}(\s*(,|and|&|\s)\s*\d{1,2})*$/.test(rest)) return null;
  return [...new Set(rest.match(/\d{1,2}/g).map(Number))];
}

const megabytes = (bytes) => `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const andList = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

const KARACHI = { timeZone: "Asia/Karachi", day: "numeric", month: "short", year: "numeric" };
const dated = (iso, withTime = false) => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "date unknown";
  return d.toLocaleString("en-GB", withTime ? { ...KARACHI, hour: "2-digit", minute: "2-digit" } : KARACHI);
};
// A name as Outlook keeps it, without the quotes some senders wrap it in,
// and none at all when it is only the address again.
const cleanName = (p) => {
  const name = String(p?.name ?? "").replace(/^['"\s]+|['"\s]+$/g, "");
  return name && name.toLowerCase() !== String(p?.address ?? "").toLowerCase() ? name : "";
};
const nameOf = (p) => cleanName(p) || p?.address || "unknown";
const fullName = (p) => (cleanName(p) && p?.address ? `${cleanName(p)} <${p.address}>` : p?.address || cleanName(p) || "unknown");
const everyone = (list, max = 6) => (list?.length ? `${list.slice(0, max).map(fullName).join(", ")}${list.length > max ? ` and ${list.length - max} more` : ""}` : "");

// Where the earlier emails of a thread start, quoted below the one sent.
const QUOTED = [
  /^[─_-]{8,}[ \t]*\n\s*(From|De|Von):/m,
  /^[ \t]*From: .+\n[ \t]*(Sent|Date): /m,
  /^On .{5,300}wrote:[ \t]*$/m,
  /^-{2,}\s*(Original Message|Forwarded message)\s*-{2,}/im,
];

/**
 * The email's own text, without the earlier emails of its thread quoted
 * below it. A forward, or a line or two like "FYI" or "See below", keeps
 * what follows, since that is what it is about.
 */
export function ownText(body, { max = LIMITS.emailChars } = {}) {
  // Outlook writes "[cid:image001.jpg@…]" where a logo or picture sat.
  const all = String(body ?? "").replace(/^[ \t]*\[cid:[^\]]*\][ \t]*\n?/gim, "").replace(/\[cid:[^\]]*\]/gi, "").replace(/\n{3,}/g, "\n\n").trim();
  let at = -1;
  let forward = false;
  for (const re of QUOTED) {
    const m = re.exec(all);
    if (m && m.index > 0 && (at < 0 || m.index < at)) {
      at = m.index;
      forward = /forwarded/i.test(m[0]);
    }
  }
  const own = at > 0 ? all.slice(0, at).trim() : all;
  const text = forward || own.length < 30 ? all : own;
  const quoted = text.length < all.length;
  if (text.length <= max) return { text, cut: false, quoted };
  const end = text.lastIndexOf("\n", max);
  return { text: text.slice(0, end > max * 0.6 ? end : max).trim(), cut: true, quoted };
}

/** Text split into messages of at most `size` characters, at line ends where it can. */
export function inParts(text, size = LIMITS.messageChars) {
  const parts = [];
  let rest = String(text);
  while (rest.length > size) {
    const end = rest.lastIndexOf("\n", size);
    const at = end > size * 0.5 ? end : size;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/**
 * @param people      createPeople()'s list of who may ask
 * @param sharepoint  createSharePoint()'s connection (search + download)
 * @param findFiles   ({ question, sharepoint, signal }) => the search's result (chat-service's findSharePointFiles, bound to a model)
 * @param mail        createMail()'s connection (search, message, attachment); null when email is not set up
 * @param findEmails  ({ question, mail }) => the email search's result (chat-service's findEmails, bound to a model)
 * @param wa          { text(chatId, text), file(chatId, { bytes, name }) }
 * @param hear        (bytes, mime) => the words of a voice note (voice.js); null when voice notes are not set up
 * @param record      one line per request, for the log of what left SharePoint and Outlook
 * @param audit       one row per email search, email sent and attachment sent, for the Hub's mail lookup log
 */
export function createBot({ people, sharepoint, findFiles, mail = null, findEmails = null, hear = null, wa, log = () => {}, record = () => {}, audit = () => {}, now = Date.now, limits = LIMITS }) {
  const answered = new Set();          // message ids already handled
  const searching = new Set();         // phones with a search running
  const counts = new Map();            // phone -> { day, n }
  const lists = new Map();             // phone -> { at, items }
  let running = 0;
  const waiting = [];

  const acquire = () => (running < limits.atOnce ? (running++, Promise.resolve()) : new Promise((resolve) => waiting.push(resolve)));
  const release = () => {
    const next = waiting.shift();
    if (next) next();
    else running--;
  };

  function ownerCommand(text, phone) {
    let m = new RegExp(`^add\\s+(${NUMBER})(?:\\s+(.*))?$`, "i").exec(text);
    if (m) {
      const added = people.add(m[1], m[2], phone);
      if (!added) return "That does not look like a phone number. Send it like this: add 0300 1234567 Name";
      record({ kind: "owner", phone, action: "add", target: added, targetName: people.nameOf(added) });
      return `Added ${people.nameOf(added) ? `${people.nameOf(added)} ` : ""}(${added}). They can message this number now.`;
    }
    m = new RegExp(`^email\\s+(on|off)\\s+(${NUMBER})$`, "i").exec(text);
    if (m) {
      const on = m[1].toLowerCase() === "on";
      const changed = people.setEmail(m[2], on, phone);
      if (!changed) return "That number is not on the list. Add them first: add 0300 1234567 Name";
      record({ kind: "owner", phone, action: on ? "email on" : "email off", target: changed, targetName: people.nameOf(changed) });
      const who = `${people.nameOf(changed) ? `${people.nameOf(changed)} ` : ""}(${changed})`;
      return on ? `${who} can now search the firm's email from this number.` : `${who} can no longer search email. They can still ask for files.`;
    }
    m = new RegExp(`^remove\\s+(${NUMBER})$`, "i").exec(text);
    if (m) {
      const removed = people.remove(m[1]);
      if (!removed) return "That number is not on the list.";
      record({ kind: "owner", phone, action: "remove", target: removed });
      return `Removed ${removed}. This number will no longer answer them.`;
    }
    if (/^(list|who)$/i.test(text)) {
      const allowed = people.list();
      const tried = people.turnedAway();
      const lines = [allowed.length ? `On the list (${allowed.length}):` : "Nobody is on the list yet.", ...allowed.map((p) => `${p.name ?? "No name"} (${p.phone})${p.email ? ", can search email" : ""}`)];
      lines.push("", `Owners: ${people.owners().join(", ")}`);
      if (tried.length) lines.push("", "Messaged but not on the list:", ...tried.map((t) => `${t.name ?? "No name"} (${t.phone})`), "", "Send *add <number> <name>* to let one of them in.");
      return lines.join("\n");
    }
    return null;
  }

  /** Sends one file, or its link when it cannot go as a document. Returns "sent", "link" or "failed". */
  async function sendFile(chatId, item, n) {
    try {
      const bytes = await sharepoint.download(item.file);
      await wa.file(chatId, { bytes, name: item.name });
      return "sent";
    } catch (err) {
      const tooLarge = err?.code === "too_large";
      if (!tooLarge) log(`could not send "${item.name}": ${err?.message ?? err}`);
      const why = tooLarge ? `is too large to send on WhatsApp${item.size ? ` (${megabytes(item.size)})` : ""}` : "could not be sent";
      await wa.text(chatId, `${n}. ${item.name} ${why}. Open it on SharePoint:\n${item.webUrl}`).catch(() => {});
      return tooLarge ? "link" : "failed";
    }
  }

  async function sendPicked(m, picks) {
    const list = lists.get(m.phone);
    if (!list || now() - list.at > limits.rememberMs) {
      lists.delete(m.phone);
      return wa.text(m.chatId, "I have no list to pick from. Tell me which file you need.");
    }
    const wanted = (picks === "all" ? list.items.map((_, i) => i + 1) : picks).filter((n) => n >= 1 && n <= list.items.length);
    if (!wanted.length) return wa.text(m.chatId, `The list has ${plural(list.items.length, list.kind === "email" ? "email" : "file")}. Reply with a number from 1 to ${list.items.length}.`);
    if (list.kind === "email") return sendEmails(m, list, wanted);
    const batch = wanted.slice(0, limits.pickAtOnce);
    const outcome = { sent: [], links: [], failed: [] };
    for (const n of batch) {
      const how = await sendFile(m.chatId, list.items[n - 1], n);
      outcome[how === "sent" ? "sent" : how === "link" ? "links" : "failed"].push(list.items[n - 1].name);
    }
    if (wanted.length > batch.length) await wa.text(m.chatId, `That was ${batch.length}. Ask for the others in a second message.`);
    record({ kind: "pick", phone: m.phone, name: m.name, question: list.question, ...outcome });
  }

  /** Whether a new search may start for this person now; says why not when it may not. */
  async function mayStart(m) {
    if (searching.has(m.phone)) {
      await wa.text(m.chatId, "I am still looking for your last request. I will reply as soon as it is done.");
      return false;
    }
    const today = dayOf(now());
    const count = counts.get(m.phone)?.day === today ? counts.get(m.phone).n : 0;
    if (count >= limits.perDay) {
      await wa.text(m.chatId, `You have reached today's limit of ${limits.perDay} requests. It starts again tomorrow.`);
      return false;
    }
    counts.set(m.phone, { day: today, n: count + 1 });
    return true;
  }

  async function search(m, question) {
    if (!(await mayStart(m))) return;
    searching.add(m.phone);
    const started = now();
    try {
      await wa.text(m.chatId, "Looking through the Data Room. This usually takes under a minute.");
      await acquire();
      let result;
      const byUrl = new Map();
      try {
        // The search's results carry a file's name and address; sending the
        // file needs SharePoint's own id for it, kept here as it is found.
        const tracked = { ...sharepoint, search: async (args) => {
          const found = await sharepoint.search(args);
          for (const file of found.files ?? []) byUrl.set(file.webUrl, file);
          return found;
        } };
        result = await findFiles({ question, sharepoint: tracked });
      } finally {
        release();
      }

      const items = (result.results ?? []).filter((r) => byUrl.has(r.webUrl)).slice(0, limits.listed).map((r) => ({ ...r, file: byUrl.get(r.webUrl) }));
      const note = result.note ? `\n\n${result.note}` : "";
      if (!items.length) {
        lists.delete(m.phone);
        await wa.text(m.chatId, `I could not find a file that fits that description.${note || "\n\nTry the matter's name, the document's title or the other party's name."}`);
        record({ kind: "search", phone: m.phone, name: m.name, question, found: 0, sent: [], links: [], failed: [], seconds: Math.round((now() - started) / 1000) });
        return;
      }
      lists.set(m.phone, { at: now(), question, items });

      const sending = items.map((item, i) => ({ item, n: i + 1 })).filter(({ item }) => item.fit === "strong").slice(0, limits.autoSend);
      const label = { strong: "Strong match", possible: "Possible", unchecked: "Not checked" };
      const lines = [`Found ${items.length} file${items.length === 1 ? "" : "s"}.`];
      items.forEach((item, i) => {
        lines.push("", `${i + 1}. *${item.name}*`, `${label[item.fit] ?? label.unchecked}${item.why ? `. ${item.why}` : ""}`, `Folder: ${item.folder || "Data Room"}`);
      });
      const numbers = sending.map((s) => s.n);
      const others = items.length - sending.length;
      lines.push("");
      if (!sending.length) lines.push("None of these is a certain match, so I have not sent any. Reply with a number and I will send that file.");
      else lines.push(`Sending ${numbers.length === 1 ? numbers[0] : `${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`} now.${others ? " Reply with a number to get one of the others." : ""}`);
      await wa.text(m.chatId, lines.join("\n") + note);

      const outcome = { sent: [], links: [], failed: [] };
      for (const { item, n } of sending) {
        const how = await sendFile(m.chatId, item, n);
        outcome[how === "sent" ? "sent" : how === "link" ? "links" : "failed"].push(item.name);
      }
      record({ kind: "search", phone: m.phone, name: m.name, question, found: items.length, ...outcome, complete: result.complete !== false, seconds: Math.round((now() - started) / 1000) });
    } catch (err) {
      log(`search failed for ${m.phone}: ${err?.stack ?? err}`);
      // A SharePointError is written for the person asking; anything else is not.
      const said = err?.name === "SharePointError" ? err.message : "Something went wrong on my side. Try again in a minute.";
      await wa.text(m.chatId, said).catch(() => {});
      record({ kind: "search", phone: m.phone, name: m.name, question, error: String(err?.message ?? err).slice(0, 300), seconds: Math.round((now() - started) / 1000) });
    } finally {
      searching.delete(m.phone);
    }
  }

  // ------------------------------------------------------------- email

  /** Runs fn over items, a few at a time, keeping their order. */
  async function eachFew(items, fn, few = 4) {
    const out = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(few, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }));
    return out;
  }

  // A MailError is written for the person asking, except Outlook's own words.
  const mailSaid = (err) => (err?.name === "MailError" && err.code !== "graph" ? err.message : "Something went wrong on my side. Try again in a minute.");

  async function searchEmail(m, question) {
    if (!mail || !findEmails) return wa.text(m.chatId, "Email search is not set up on this number yet. Describe a file and I will look for it in SharePoint.");
    if (!people.canEmail(m.phone)) {
      record({ kind: "email-refused", phone: m.phone, name: m.name, question });
      return wa.text(m.chatId, "Searching the firm's email from this number is open only to the people an owner has let in to it. Ask an owner, or describe a file and I will look for it in SharePoint.");
    }
    if (!(await mayStart(m))) return;
    searching.add(m.phone);
    const started = now();
    try {
      await wa.text(m.chatId, "Looking through the firm's email. This usually takes under a minute.");
      await acquire();
      let result;
      try {
        result = await findEmails({ question, mail });
      } finally {
        release();
      }
      const items = (result.results ?? []).slice(0, limits.listed).map((r) => ({ ...r }));
      audit({ action: "search", phone: m.phone, query: question, result_count: items.length });
      const note = result.note ? `\n\n${result.note}` : "";
      if (!items.length) {
        lists.delete(m.phone);
        await wa.text(m.chatId, `I could not find an email that fits that description.${note || "\n\nTry who sent it, the matter's name or roughly when it was sent."}`);
        record({ kind: "email-search", phone: m.phone, name: m.name, question, found: 0, seconds: Math.round((now() - started) / 1000) });
        return;
      }

      // The names of every email's attachments: the search knows them only
      // for the emails it opened, so the rest are opened here. The email
      // read now is the one sent if it is picked.
      await eachFew(items, async (item) => {
        if (!item.hasAttachments && item.attachmentNames == null) return;
        try {
          item.full = await mail.message({ mailbox: item.mailbox, id: item.id });
          item.attachmentNames = item.full.attachments.map((a) => a.name);
        } catch (err) {
          log(`could not open "${item.subject}" in ${item.mailbox}: ${err?.message ?? err}`);
        }
      });
      lists.set(m.phone, { kind: "email", at: now(), question, items });

      const label = { strong: "Strong match", possible: "Possible", unchecked: "Not checked" };
      const lines = [`Found ${plural(items.length, "email")}.`];
      items.forEach((item, i) => {
        const names = item.attachmentNames;
        const attached = names?.length > 1 ? `Attached (${names.length}):\n${names.map((name) => `- ${name}`).join("\n")}` : names?.length ? `Attached: ${names[0]}` : names || !item.hasAttachments ? "No attachments" : "Has attachments (their names could not be read)";
        lines.push("", `${i + 1}. *${item.subject}*`, `From ${nameOf(item.from)}, ${dated(item.date)}`, attached, `${label[item.fit] ?? label.unchecked}${item.why ? `. ${item.why}` : ""}`);
      });
      lines.push("", `Reply with a number and I will send you that email and its attachments, for example *1*${items.length > 1 ? " or *1 and 2*" : ""}.`);
      await wa.text(m.chatId, lines.join("\n") + note);
      record({ kind: "email-search", phone: m.phone, name: m.name, question, found: items.length, emails: items.map((it) => it.subject), complete: result.complete !== false, seconds: Math.round((now() - started) / 1000) });
    } catch (err) {
      log(`email search failed for ${m.phone}: ${err?.stack ?? err}`);
      await wa.text(m.chatId, mailSaid(err)).catch(() => {});
      record({ kind: "email-search", phone: m.phone, name: m.name, question, error: String(err?.message ?? err).slice(0, 300), seconds: Math.round((now() - started) / 1000) });
    } finally {
      searching.delete(m.phone);
    }
  }

  /** The email as a WhatsApp message (or two): who, when, the attachments, then its own text. */
  function emailMessages(n, full, attachments) {
    const own = ownText(full.body, { max: limits.emailChars });
    const head = [
      `*${n}. ${full.subject}*`,
      `From: ${fullName(full.from)}`,
      full.to?.length ? `To: ${everyone(full.to)}` : null,
      full.cc?.length ? `Cc: ${everyone(full.cc)}` : null,
      `Date: ${dated(full.date, true)}`,
      attachments.length ? `Attachments: ${attachments.length}, sent below` : "No attachments",
    ].filter(Boolean).join("\n");
    const tail = own.cut ? "\n\n_The email goes on; the rest is in Outlook._" : own.quoted ? "\n\n_Earlier emails in the thread are quoted below it in Outlook; they are left out here._" : "";
    return inParts(`${head}\n\n${own.text || "(The email has no text.)"}${tail}`, limits.messageChars);
  }

  async function sendEmails(m, list, wanted) {
    const batch = wanted.slice(0, limits.emailsAtOnce);
    const outcome = { emails: [], sent: [], tooLarge: [], failed: [] };
    for (const n of batch) {
      const item = list.items[n - 1];
      let full = item.full;
      try {
        full ??= item.full = await mail.message({ mailbox: item.mailbox, id: item.id });
      } catch (err) {
        log(`could not open "${item.subject}" in ${item.mailbox}: ${err?.message ?? err}`);
        outcome.failed.push(item.subject);
        await wa.text(m.chatId, `${n}. "${item.subject}" could not be opened. ${err?.name === "MailError" && err.code !== "graph" ? err.message : "Try again in a minute."}`).catch(() => {});
        continue;
      }
      const attachments = full.attachments ?? [];
      for (const part of emailMessages(n, full, attachments)) await wa.text(m.chatId, part);
      outcome.emails.push(full.subject);
      audit({ action: "open", phone: m.phone, query: list.question, mailbox: item.mailbox, message_id: item.id, subject: full.subject });

      const where = andList((item.mailboxes ?? []).map((b) => `${b.name}'s`)) || "the sender's";
      for (const att of attachments) {
        if (typeof att.size === "number" && att.size > limits.sendBytes) {
          outcome.tooLarge.push(att.name);
          await wa.text(m.chatId, `${att.name} is too large to send on WhatsApp (${megabytes(att.size)}). It is attached to the email in ${where} Outlook.`).catch(() => {});
          continue;
        }
        try {
          const got = await mail.attachment({ mailbox: item.mailbox, messageId: item.id, attachmentId: att.id });
          await wa.file(m.chatId, { bytes: got.bytes, name: got.name || att.name });
          outcome.sent.push(got.name || att.name);
          audit({ action: "attachment", phone: m.phone, mailbox: item.mailbox, message_id: item.id, subject: full.subject, attachment_name: got.name || att.name });
        } catch (err) {
          const tooLarge = err?.code === "too_large";
          if (!tooLarge) log(`could not send "${att.name}": ${err?.message ?? err}`);
          (tooLarge ? outcome.tooLarge : outcome.failed).push(att.name);
          await wa.text(m.chatId, `${att.name} ${tooLarge ? "is too large to send on WhatsApp" : "could not be sent"}. It is attached to the email in ${where} Outlook.`).catch(() => {});
        }
      }
    }
    if (wanted.length > batch.length) await wa.text(m.chatId, `That was ${batch.length} emails. Ask for the others in a second message.`);
    record({ kind: "email-pick", phone: m.phone, name: m.name, question: list.question, ...outcome });
  }

  // ------------------------------------------------------------- voice

  const NOT_HEARD = "I could not make out that voice note. Send it again, or type the file you are looking for.";

  /**
   * A voice note: its words are heard, said back so the person can see what
   * was understood, and then treated as a typed request. Never as an owner's
   * command: a misheard number must not add or remove anyone.
   */
  async function voiceNote(m) {
    if (!hear || !m.audio) return wa.text(m.chatId, "I can only read typed messages. Type the file you are looking for.");
    if (m.seconds > limits.voiceSeconds) return wa.text(m.chatId, `That voice note is longer than ${Math.round(limits.voiceSeconds / 60)} minutes. Send a shorter one, or type the file you are looking for.`);
    if (searching.has(m.phone)) return wa.text(m.chatId, "I am still looking for your last request. I will reply as soon as it is done.");
    let text;
    try {
      const { bytes, mime } = await m.audio();
      if (!bytes?.length) throw new Error("the recording came back empty");
      if (bytes.length > limits.voiceBytes) return wa.text(m.chatId, "That voice note is too large for me to listen to. Send a shorter one, or type the file you are looking for.");
      text = String(await hear(bytes, mime) ?? "").replace(/\s+/g, " ").trim().replace(/[.。]+$/, "");
    } catch (err) {
      log(`voice note from ${m.phone} failed: ${err?.message ?? err}`);
      record({ kind: "voice", phone: m.phone, name: m.name, seconds: m.seconds ?? null, error: String(err?.message ?? err).slice(0, 300) });
      return wa.text(m.chatId, NOT_HEARD);
    }
    record({ kind: "voice", phone: m.phone, name: m.name, seconds: m.seconds ?? null, heard: text.slice(0, 600) });
    if (text.length < 3) return wa.text(m.chatId, NOT_HEARD);
    await wa.text(m.chatId, `I heard: _${text.slice(0, 600)}_`);
    if (NOTHING_TO_DO.test(text) || GREETING.test(text)) return;
    const picks = picksIn(text);
    if (picks) return sendPicked(m, picks);
    if (wantsEmail(text)) return searchEmail(m, text.slice(0, 600));
    return search(m, text.slice(0, 600));
  }

  /**
   * One incoming message: { id, chatId, phone, name, text, kind: "text" | "voice" | "other", at }.
   * `phone` is the sender's number in digits (null when WhatsApp did not say).
   * A voice note also carries `seconds` and `audio()`, which fetches the
   * recording ({ bytes, mime }) only once the sender is known to be allowed.
   */
  async function handle(m) {
    if (m.id) {
      if (answered.has(m.id)) return;
      answered.add(m.id);
      if (answered.size > 1000) answered.delete(answered.values().next().value);
    }
    if (m.at && now() - m.at > limits.staleMs) return log(`ignored an old message from ${m.phone ?? m.chatId}`);
    if (!m.phone || !people.isAllowed(m.phone)) {
      // No reply at all: a stranger learns nothing, not even that this is a bot.
      people.noteTurnedAway(m.phone || String(m.chatId), m.name);
      return log(`not on the list: ${m.phone ?? `unknown number (${m.chatId})`}${m.name ? ` "${m.name}"` : ""}`);
    }
    const owner = people.isOwner(m.phone);
    if (m.kind === "voice") return voiceNote(m);
    if (m.kind !== "text") return wa.text(m.chatId, `I can only read typed messages${hear ? " and voice notes" : ""}. Type the file you are looking for.`);
    const text = String(m.text ?? "").replace(/\s+/g, " ").trim();
    if (!text || NOTHING_TO_DO.test(text)) return;
    if (owner) {
      const reply = ownerCommand(text, m.phone);
      if (reply) return wa.text(m.chatId, reply);
    }
    const picks = picksIn(text);
    if (picks) return sendPicked(m, picks);
    if (GREETING.test(text) || text.length < 3) return wa.text(m.chatId, HELP + (mail && people.canEmail(m.phone) ? EMAIL_HELP : "") + (owner ? OWNER_HELP : ""));
    if (wantsEmail(text)) return searchEmail(m, text.slice(0, 600));
    return search(m, text.slice(0, 600));
  }

  return { handle };
}
