// The WhatsApp file finder: what to do with one incoming message. A firm
// member messages the number describing a file; this runs the same search
// as the Hub's "Search SharePoint" page, replies with what it found and why,
// and sends the files themselves as WhatsApp documents.
//
// Nothing here knows about WhatsApp's library or about HTTP: the messenger
// (`wa`), the SharePoint connection, the search and the list of allowed
// people are handed in, so all of it runs in tests without a phone.

export const LIMITS = {
  autoSend: 3,          // strong matches sent without being asked for
  listed: 12,           // files named in the reply (all the search can report)
  pickAtOnce: 12,       // files one "send 1, 2 and 3" (or "all") may fetch: the whole list
  perDay: 30,           // searches one person may run in a day
  atOnce: 2,            // searches running at the same moment, all people together
  rememberMs: 2 * 60 * 60 * 1000,   // how long "send 2" still refers to the last list
  staleMs: 10 * 60 * 1000,          // a message older than this (the service was down) is not answered
};

const HELP = `This is AKLA's file finder. Tell me the file you need in plain words, for example:

_our comments on the KPT direct agreement_

I look through the firm's SharePoint Data Room and send you the file here. Scanned PDFs can only be found by their file name.`;

const OWNER_HELP = `

You manage who may use this number:
*add 0300 1234567 Name* lets someone in
*remove 0300 1234567* takes them off
*list* shows who is on the list and who has tried`;

const GREETING = /^(hi+|hello+|hey+|salam|salaam|assalam\S*( o)?( alaikum| alaykum)?|aoa|help|menu|start|\?+)[\s.!?]*$/i;
const NOTHING_TO_DO = /^(ok(ay)?|thanks?( you)?|thank you|thx|got it|great|perfect|noted|jazak\S*( allah)?( khair)?|👍+)[\s.!?]*$/i;
const NUMBER = String.raw`\+?[\d\s()-]{7,20}`;

/** The numbers in a reply like "2", "send 1 and 3" or "#2, 4"; "all"; or null when the message is not a pick. */
export function picksIn(text) {
  const rest = String(text ?? "").toLowerCase().replace(/[.!?]+$/, "")
    .replace(/^(please\s+)?(send|share|give|get|forward)(\s+me)?\s+/, "")
    .replace(/^(the\s+)?(files?|numbers?|nos?\.?|#)\s*/, "")
    .replace(/\s+please$/, "")
    .trim();
  if (/^(all|all of them|everything|both)$/.test(rest)) return "all";
  if (!/^\d{1,2}(\s*(,|and|&|\s)\s*\d{1,2})*$/.test(rest)) return null;
  return [...new Set(rest.match(/\d{1,2}/g).map(Number))];
}

const megabytes = (bytes) => `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * @param people      createPeople()'s list of who may ask
 * @param sharepoint  createSharePoint()'s connection (search + download)
 * @param findFiles   ({ question, sharepoint, signal }) => the search's result (chat-service's findSharePointFiles, bound to a model)
 * @param wa          { text(chatId, text), file(chatId, { bytes, name }) }
 * @param record      one line per request, for the log of what left SharePoint
 */
export function createBot({ people, sharepoint, findFiles, wa, log = () => {}, record = () => {}, now = Date.now, limits = LIMITS }) {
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
      const lines = [allowed.length ? `On the list (${allowed.length}):` : "Nobody is on the list yet.", ...allowed.map((p) => `${p.name ?? "No name"} (${p.phone})`)];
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
    if (!wanted.length) return wa.text(m.chatId, `The list has ${list.items.length} file${list.items.length === 1 ? "" : "s"}. Reply with a number from 1 to ${list.items.length}.`);
    const batch = wanted.slice(0, limits.pickAtOnce);
    const outcome = { sent: [], links: [], failed: [] };
    for (const n of batch) {
      const how = await sendFile(m.chatId, list.items[n - 1], n);
      outcome[how === "sent" ? "sent" : how === "link" ? "links" : "failed"].push(list.items[n - 1].name);
    }
    if (wanted.length > batch.length) await wa.text(m.chatId, `That was ${batch.length}. Ask for the others in a second message.`);
    record({ kind: "pick", phone: m.phone, name: m.name, question: list.question, ...outcome });
  }

  async function search(m, question) {
    if (searching.has(m.phone)) return wa.text(m.chatId, "I am still looking for your last request. I will reply as soon as it is done.");
    const today = dayOf(now());
    const count = counts.get(m.phone)?.day === today ? counts.get(m.phone).n : 0;
    if (count >= limits.perDay) return wa.text(m.chatId, `You have reached today's limit of ${limits.perDay} requests. It starts again tomorrow.`);
    counts.set(m.phone, { day: today, n: count + 1 });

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

  /**
   * One incoming message: { id, chatId, phone, name, text, kind: "text" | "other", at }.
   * `phone` is the sender's number in digits (null when WhatsApp did not say).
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
    if (m.kind !== "text") return wa.text(m.chatId, "I can only read typed messages. Type the file you are looking for.");
    const text = String(m.text ?? "").replace(/\s+/g, " ").trim();
    if (!text || NOTHING_TO_DO.test(text)) return;
    if (owner) {
      const reply = ownerCommand(text, m.phone);
      if (reply) return wa.text(m.chatId, reply);
    }
    const picks = picksIn(text);
    if (picks) return sendPicked(m, picks);
    if (GREETING.test(text) || text.length < 3) return wa.text(m.chatId, HELP + (owner ? OWNER_HELP : ""));
    return search(m, text.slice(0, 600));
  }

  return { handle };
}
