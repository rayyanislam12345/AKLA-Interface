// The WhatsApp file finder's service: one linked WhatsApp number of its own
// that firm members message to get a file from the SharePoint Data Room, or
// (for the people allowed it) an email and its attachments from the firm's
// Outlook mailboxes.
//
// Kept apart from the firm's other WhatsApp links on this server (the Filer's
// readers, the email watch's bridge): its own folder, its own WhatsApp
// session and browser profile, its own port, its own systemd unit. It reads
// SharePoint and Outlook and writes nothing there. The searches are the
// Hub's (chat-service/sharepointSearch.js and mailSearch.js), so an answer
// here matches the pages. Every email search, email sent and attachment sent
// is written to the Hub's mail_lookup_log, beside the page's own lookups.
//
//   GET /health   {ok, state: starting|qr|ready|disconnected, me, people}
//   GET /qr.png   the QR to scan while state is "qr" (404 otherwise)
//
// Both on 127.0.0.1 only. bot.js decides what to do with a message; this
// file is the WhatsApp connection, which mirrors the email bridge's handling
// (the launch options and the reconnect rules there were hard-won).
import { execFileSync } from "node:child_process";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import wppconnect from "@wppconnect-team/wppconnect";
import { createSharePoint, sharePointEnv } from "../chat-service/sharepointGraph.js";
import { findSharePointFiles } from "../chat-service/sharepointSearch.js";
import { createMail } from "../chat-service/mailGraph.js";
import { findEmails } from "../chat-service/mailSearch.js";
import { createBot } from "./bot.js";
import { createPeople, phoneDigits } from "./people.js";
import { createWatchdog } from "./watchdog.js";
import { createHearing, recordingFrom } from "./voice.js";
import { installAnthropicFallback } from "../chat-service/anthropicFallback.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.BOT_PORT || "3792", 10);
const SESSION = process.env.WA_SESSION || "sharepoint-finder";
const AUTH_DIR = resolve(process.env.WA_AUTH_DIR || join(HERE, ".wppconnect_auth"));
const STATE_DIR = resolve(process.env.BOT_STATE_DIR || join(HERE, "state"));
const QR_FILE = join(STATE_DIR, "qr.png");
const MODEL = process.env.BOT_MODEL || "claude-sonnet-5";
// Puppeteer ships no Chrome for linux-arm64: the server's own Chromium is used.
const CHROMIUM_PATH = process.env.WA_CHROMIUM_PATH || (existsSync("/usr/bin/chromium-browser") ? "/usr/bin/chromium-browser" : "");
// Set to the bot's own number to link by a typed code instead of a QR.
const LINK_PHONE = phoneDigits(process.env.BOT_PHONE || "");

const log = (line) => console.log(`[finder] ${line}`);
mkdirSync(STATE_DIR, { recursive: true });

// A setting: this service's own, else the one line of the chat service's
// file that holds it. Only the AI key, the Hub's database address and key,
// and the mail settings are read from there, so the two services search the
// same mailboxes.
function chatSetting(name, file = process.env.ANTHROPIC_ENV_FILE || "/opt/chat-service/.env") {
  if (process.env[name]) return process.env[name];
  try {
    const text = readFileSync(file, "utf8");
    const m = new RegExp(`^\\s*${name}\\s*=\\s*(.*?)\\s*$`, "m").exec(text);
    return m ? m[1].replace(/^(['"])(.*)\1$/, "$2") : null;
  } catch {
    return null;
  }
}
const ANTHROPIC_KEY = chatSetting("ANTHROPIC_API_KEY");
// When the main key has no credit left, the backup key answers instead.
installAnthropicFallback({ backupKey: chatSetting("ANTHROPIC_API_KEY_BACKUP"), log });
// Voice notes are heard by the service the meeting recorder uses: its key is
// read from the recorder's settings unless this service has its own.
const DEEPGRAM_KEY = chatSetting("DEEPGRAM_API_KEY", process.env.DEEPGRAM_ENV_FILE || "/opt/transcription-relay/.env");
const VOICE_MODEL = process.env.BOT_VOICE_MODEL || "claude-haiku-4-5-20251001";
const HUB_URL = chatSetting("SUPABASE_URL")?.replace(/\/$/, "") || null;
const HUB_KEY = chatSetting("SUPABASE_SERVICE_ROLE_KEY");
const SHAREPOINT_ENV = sharePointEnv();
if (!ANTHROPIC_KEY || !SHAREPOINT_ENV) {
  console.error(`[finder] cannot start: ${!ANTHROPIC_KEY ? "no AI key" : "the SharePoint app's settings are missing"}`);
  process.exit(1);
}

async function anthropicJson(body, signal) {
  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": ANTHROPIC_KEY, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000),
  });
  if (!resp.ok) {
    console.error(`[finder] AI provider error ${resp.status}: ${(await resp.text()).slice(0, 300)}`);
    throw new Error(`AI provider answered ${resp.status}`);
  }
  return resp.json();
}

// ---------------------------------------------------------------- WhatsApp

const READY = new Set(["inChat", "isLogged", "qrReadSuccess"]);
const DEAD = new Set(["desconnectedMobile", "disconnectedMobile", "browserClose", "serverClose", "autocloseCalled", "qrReadError", "qrReadFail"]);
const status = { state: "starting", me: null, linkCode: null, since: new Date().toISOString(), lastError: null };
let client = null;
let launching = Promise.resolve();
let reconnecting = false;

function setState(state, extra = {}) {
  if (status.state !== state) log(`state: ${status.state} -> ${state}`);
  Object.assign(status, { state, since: new Date().toISOString() }, extra);
  if (state !== "qr") {
    status.linkCode = null;
    rmSync(QR_FILE, { force: true });
  }
}

// A browser left behind by a failed start keeps the profile locked.
function clearOrphanBrowser() {
  const profile = join(AUTH_DIR, SESSION);
  try {
    execFileSync("pkill", ["-f", `--user-data-dir=${profile}`], { stdio: "ignore" });
    log("closed a leftover browser on the session profile");
  } catch { /* nothing matched: the normal case */ }
  for (const lock of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) rmSync(join(profile, lock), { force: true });
}

async function onLinked(created) {
  if (!created || client !== created || status.state === "ready") return;
  try {
    const host = await created.getHostDevice();
    const wid = host?.wid?._serialized || host?.id?._serialized || host?.id || "";
    status.me = (host?.pushname ? `${host.pushname} ` : "") + (wid ? `(${String(wid).replace("@c.us", "")})` : "");
  } catch {
    status.me = null;
  }
  setState("ready", { lastError: null });
  log(`WhatsApp ready${status.me ? ` as ${status.me}` : ""}`);
}

/** The sender's phone number in digits, or null when WhatsApp gives only its private id and no number behind it. */
async function phoneOf(message) {
  const from = String(message.from || "");
  if (from.endsWith("@c.us")) return phoneDigits(from);
  try {
    const entry = await client.getPnLidEntry(from);
    const number = entry?.phoneNumber?._serialized || entry?.phoneNumber?.id || entry?.phoneNumber;
    if (number && phoneDigits(number)) return phoneDigits(number);
  } catch (err) {
    log(`no number behind ${from}: ${err?.message ?? err}`);
  }
  const sender = message.sender ?? {};
  for (const candidate of [sender.phoneNumber?._serialized, sender.phoneNumber, sender.id?._serialized, sender.id]) {
    if (candidate && !String(candidate).endsWith("@lid") && phoneDigits(candidate)) return phoneDigits(candidate);
  }
  return null;
}

const VOICE = new Set(["ptt", "audio"]);
const SPOKEN = new Set(["image", "video", "document", "sticker", "location", "vcard"]);

/** A voice note's recording, fetched through WhatsApp Web itself, or straight from WhatsApp's servers when that fails. */
async function recordingOf(message) {
  const current = ready();
  const mime = String(message.mimetype || "audio/ogg").split(";")[0].trim();
  try {
    return recordingFrom(await current.downloadMedia(message.id?._serialized || message.id), mime);
  } catch (err) {
    log(`voice note: the first way of fetching it failed (${err?.message ?? err}); trying the second`);
    return recordingFrom(await current.decryptFile(message), mime);
  }
}

async function onMessage(message) {
  try {
    if (message.isGroupMsg || message.fromMe) return;
    const chatId = String(message.from || "");
    // One-to-one chats only: no groups, status updates, channels or broadcasts.
    if (!/@(c\.us|lid)$/.test(chatId)) return;
    const kind = message.type === "chat" ? "text" : VOICE.has(message.type) ? "voice" : SPOKEN.has(message.type) ? "other" : null;
    if (!kind) return;
    await bot.handle({
      id: message.id?._serialized || message.id || null,
      chatId,
      phone: await phoneOf(message),
      name: message.sender?.pushname || message.notifyName || null,
      text: message.body || "",
      kind,
      ...(kind === "voice" ? { seconds: Number(message.duration) || null, audio: () => recordingOf(message) } : {}),
      at: Number(message.timestamp || message.t || 0) * 1000 || null,
    });
  } catch (err) {
    console.error("[finder] onMessage:", err?.stack || err);
  }
}

async function launch() {
  setState("starting");
  clearOrphanBrowser();
  await new Promise((r) => setTimeout(r, 1500));
  let created = null;
  created = await wppconnect.create({
    session: SESSION,
    folderNameToken: AUTH_DIR,
    headless: true,
    logQR: false,
    autoClose: 0,
    deviceSyncTimeout: 0,
    waitForLogin: false,
    disableWelcome: true,
    updatesLog: false,
    browserArgs: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
    ...(CHROMIUM_PATH ? { useChrome: false, puppeteerOptions: { executablePath: CHROMIUM_PATH } } : {}),
    ...(LINK_PHONE ? { phoneNumber: LINK_PHONE } : {}),
    catchQR: (base64Qr) => {
      try {
        writeFileSync(QR_FILE, Buffer.from(String(base64Qr).replace(/^data:image\/png;base64,/, ""), "base64"));
      } catch (err) {
        log(`could not save the QR: ${err?.message ?? err}`);
      }
      setState("qr");
    },
    catchLinkCode: (code) => {
      setState("qr", { linkCode: String(code) });
      status.linkCode = String(code);
      log(`link code for ${LINK_PHONE}: ${code}`);
    },
    statusFind: (code) => {
      log(`wppconnect status: ${code}`);
      if (code === "inChat") onLinked(created || client);
      else if (READY.has(code)) {
        if (status.state !== "ready") setState("starting");
      } else if (DEAD.has(code)) {
        setState("disconnected", { lastError: code });
        scheduleReconnect();
      }
    },
  });

  client = created;
  client.onMessage(onMessage);
  created.waitForLogin()
    .then(() => onLinked(created))
    .catch((err) => {
      const msg = String(err?.message || err);
      if (/Phone not connected/i.test(msg)) {
        log("phone not reachable yet; keeping the session and waiting");
        status.lastError = msg;
      } else {
        console.error("[finder] login failed:", msg);
        setState("disconnected", { lastError: msg });
        setTimeout(scheduleReconnect, 30 * 1000);
      }
    });
  return client;
}

function ensureClient() {
  launching = launching
    .catch(() => {})
    .then(() => launch())
    .catch((err) => {
      console.error("[finder] launch failed:", err?.stack || err);
      client = null;
      setState("disconnected", { lastError: String(err?.message || err) });
      setTimeout(scheduleReconnect, 30 * 1000);
    });
  return launching;
}

async function scheduleReconnect() {
  if (reconnecting) return;
  reconnecting = true;
  try {
    await new Promise((r) => setTimeout(r, 3000));
    if (status.state === "ready" && client) return;
    const old = client;
    client = null;
    if (old) {
      try { await old.close(); } catch (err) { console.error("[finder] close failed:", err?.message); }
    }
    await ensureClient();
  } finally {
    reconnecting = false;
  }
}

// --------------------------------------------------------------------- bot

const ready = () => {
  if (status.state !== "ready" || !client) throw new Error(`WhatsApp is not linked (state '${status.state}')`);
  return client;
};

const wa = {
  text: (chatId, text) => ready().sendText(chatId, text),
  // WhatsApp's library sends a file from disk: written to a folder of its
  // own under the system's temporary files, and removed once sent.
  async file(chatId, { bytes, name }) {
    const dir = await mkdtemp(join(tmpdir(), "finder-"));
    const safe = String(name).replace(/[/\\\0]/g, "_").slice(0, 200) || "file";
    try {
      await writeFile(join(dir, safe), bytes);
      await ready().sendFile(chatId, join(dir, safe), { type: "document", filename: safe });
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  },
};

const people = createPeople({
  file: join(STATE_DIR, "people.json"),
  owners: String(process.env.OWNER_NUMBERS || "").split(/[,;]/).map((s) => s.trim()).filter(Boolean),
});
const sharepoint = createSharePoint({ env: SHAREPOINT_ENV, log });

// The firm's mailboxes, as the Hub's Search Email page lists them: the
// Hub's @akla.com.pk accounts, plus MAIL_EXTRA_MAILBOXES.
const MAIL_DOMAIN = (chatSetting("MAIL_DOMAIN") || "akla.com.pk").toLowerCase();
const hub = (path, init = {}) => fetch(`${HUB_URL}/rest/v1/${path}`, {
  ...init,
  headers: { apikey: HUB_KEY, Authorization: `Bearer ${HUB_KEY}`, "Content-Type": "application/json", ...init.headers },
  signal: AbortSignal.timeout(20000),
});
const mail = HUB_URL && HUB_KEY ? createMail({
  env: SHAREPOINT_ENV,
  log,
  listMailboxes: async () => {
    const resp = await hub(`profiles?select=email,full_name&email=ilike.*${encodeURIComponent(`@${MAIL_DOMAIN}`)}`);
    if (!resp.ok) throw new Error(`could not list the firm's mailboxes (${resp.status})`);
    const extra = String(chatSetting("MAIL_EXTRA_MAILBOXES") || "").split(",").map((s) => s.trim()).filter(Boolean)
      .map((entry) => { const [address, ...name] = entry.split("="); return { address, name: name.join("=") || address }; });
    return [...(await resp.json()).map((p) => ({ address: p.email, name: p.full_name || p.email })), ...extra];
  },
}) : null;
if (!mail) log("the Hub's database settings are missing: email search is off");
// One row in the Hub's mail lookup log per email search, email sent and
// attachment sent, marked as coming from WhatsApp with the sender's number.
const audit = (row) => {
  if (!mail) return;
  hub("mail_lookup_log", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ channel: "whatsapp", ...row }) })
    .then(async (resp) => { if (!resp.ok) log(`mail lookup log: ${resp.status} ${(await resp.text()).slice(0, 200)}`); })
    .catch((err) => log(`mail lookup log: ${err?.message ?? err}`));
};
// Every request and every file sent, one line each: the record of what left SharePoint.
const record = (entry) => {
  appendFile(join(STATE_DIR, "requests.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`).catch((err) => log(`could not write the record: ${err?.message ?? err}`));
};
const hear = DEEPGRAM_KEY ? createHearing({
  deepgramKey: DEEPGRAM_KEY,
  anthropicJson,
  model: VOICE_MODEL,
  keyterms: String(process.env.VOICE_KEYTERMS || "").split(",").map((s) => s.trim()).filter(Boolean),
  log,
}) : null;
if (!hear) log("no transcription key: voice notes are off");
const bot = createBot({
  people, sharepoint, wa, log, record, mail, audit, hear,
  findFiles: ({ question, sharepoint: sp, signal }) => findSharePointFiles({ question, sharepoint: sp, anthropicJson, model: MODEL, signal, log }),
  findEmails: mail ? ({ question, signal }) => findEmails({ question, mail, anthropicJson, model: MODEL, signal, log }) : null,
});

// ------------------------------------------------------------------ health

const server = createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: true, service: "sharepoint-whatsapp", ...status, owners: people.owners().length, people: people.list().length }));
  }
  if (req.method === "GET" && req.url === "/qr.png" && existsSync(QR_FILE)) {
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
    return res.end(readFileSync(QR_FILE));
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: false, error: "Not found" }));
});

async function shutdown(signal) {
  log(`${signal} received, closing`);
  const current = client;
  client = null;
  setState("disconnected", { lastError: signal });
  if (current) {
    try { await current.close(); } catch { /* already gone */ }
  }
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (err) => console.error("[finder] unhandled rejection:", err?.stack || err));
process.on("uncaughtException", (err) => console.error("[finder] uncaught exception:", err?.stack || err));

await mkdir(AUTH_DIR, { recursive: true });
// Restarts the service when the link hangs unlinked (see watchdog.js).
createWatchdog({
  file: join(STATE_DIR, "watchdog.json"),
  status,
  log,
  restart: () => {
    const current = client;
    client = null;
    // Give the browser a moment to close, then end either way: systemd starts the service again.
    Promise.race([current ? current.close().catch(() => {}) : null, new Promise((r) => setTimeout(r, 8000))]).finally(() => process.exit(1));
  },
});

server.listen(PORT, "127.0.0.1", () => {
  log(`listening on http://127.0.0.1:${PORT} (session '${SESSION}'); ${people.owners().length} owner(s), ${people.list().length} on the list`);
  if (!people.owners().length) log("no OWNER_NUMBERS set: nobody can add people until one is");
  ensureClient();
});
