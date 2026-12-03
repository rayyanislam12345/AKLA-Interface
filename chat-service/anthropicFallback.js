// A second Anthropic key for when the first one's credit runs out.
//
// On 3 December 2026 the firm's Anthropic account ran out of credit and
// every AI feature (the Hub's chat, the SharePoint and email searches, the
// WhatsApp number) answered with an error until someone topped it up. With
// ANTHROPIC_API_KEY_BACKUP set, a request the main key is refused for lack
// of credit is sent again with the backup key, and the backup is used for
// the next half hour before the main key is tried again; so the main key
// comes back into use by itself once it has credit.
//
// It works by wrapping fetch for api.anthropic.com only, so every caller in
// the process is covered without being changed. Import it first in a
// service's entry file. Nothing else is retried: a wrong request, a rate
// limit or an outage is passed back as it is.
import { readFileSync } from "node:fs";

const HOST = "https://api.anthropic.com/";
const OUT_OF_CREDIT = /credit balance is too low/i;
const STAY_MS = 30 * 60 * 1000;

export function withAnthropicFallback(fetchImpl, { backupKey, log = () => {}, now = () => Date.now(), stayMs = STAY_MS } = {}) {
  if (!backupKey) return fetchImpl;
  let backupUntil = 0;

  const withKey = (init, key) => {
    const headers = new Headers(init?.headers);
    if (headers.has("x-api-key")) headers.set("x-api-key", key);
    else if (headers.has("authorization")) headers.set("authorization", `Bearer ${key}`);
    else headers.set("x-api-key", key);
    return { ...init, headers };
  };
  const outOfCredit = async (resp) => {
    if (resp.ok || ![400, 401, 402, 403].includes(resp.status)) return false;
    try { return OUT_OF_CREDIT.test(await resp.clone().text()); } catch { return false; }
  };
  // A body that was a stream has been used up by the first try.
  const canResend = (init) => init?.body == null || typeof init.body === "string" || init.body instanceof Uint8Array || init.body instanceof ArrayBuffer;

  return async function fetchWithFallback(input, init) {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : null;
    if (!url || !url.startsWith(HOST)) return fetchImpl(input, init);

    if (now() < backupUntil) {
      const resp = await fetchImpl(input, withKey(init, backupKey));
      if (await outOfCredit(resp)) {
        backupUntil = 0;
        log("anthropic: the backup key is out of credit too");
      }
      return resp;
    }
    const resp = await fetchImpl(input, init);
    if (!(await outOfCredit(resp))) return resp;
    backupUntil = now() + stayMs;
    log(`anthropic: the main key is out of credit; using the backup key for the next ${Math.round(stayMs / 60000)} minutes`);
    if (!canResend(init)) return resp;
    const second = await fetchImpl(input, withKey(init, backupKey));
    if (await outOfCredit(second)) {
      backupUntil = 0;
      log("anthropic: the backup key is out of credit too");
    }
    return second;
  };
}

/** The backup key: this process's own setting, else the line in the chat service's settings file, the one place the key is kept. */
export function backupKeyFromSettings(file = process.env.ANTHROPIC_ENV_FILE || "/opt/chat-service/.env") {
  if (process.env.ANTHROPIC_API_KEY_BACKUP) return process.env.ANTHROPIC_API_KEY_BACKUP;
  try {
    const m = /^\s*ANTHROPIC_API_KEY_BACKUP\s*=\s*(.*?)\s*$/m.exec(readFileSync(file, "utf8"));
    return m ? m[1].replace(/^(['"])(.*)\1$/, "$2") : null;
  } catch {
    return null;
  }
}

/** Wraps the process's own fetch. Safe to call twice. */
export function installAnthropicFallback({ backupKey = backupKeyFromSettings(), log = (line) => console.warn(`[anthropic] ${line}`) } = {}) {
  if (!backupKey || globalThis.fetch.__anthropicFallback) return false;
  const wrapped = withAnthropicFallback(globalThis.fetch.bind(globalThis), { backupKey: String(backupKey).trim(), log });
  wrapped.__anthropicFallback = true;
  globalThis.fetch = wrapped;
  return true;
}
