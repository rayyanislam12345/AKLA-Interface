// The check that the WhatsApp link has not hung.
//
// A start can hang: the browser opens, WhatsApp Web signs in, and the
// "linked" signal never arrives (seen on 1 December 2026 after WhatsApp Web
// changed version). The service then sits in "starting" and answers nobody,
// and only a restart clears it. This check does that restart by itself: when
// the link has been "starting" or "disconnected" for too long, the process
// ends and systemd starts it afresh.
//
// It waits longer after each restart that did not help (3, 6, 12, 24, then
// 30 minutes), so a phone that is really offline is not hammered, and goes
// back to 3 minutes once the link has been ready. The count is kept in a
// small file because the process itself does not survive a restart. A link
// waiting for its QR to be scanned is left alone: that needs a person.
import { readFileSync, writeFileSync } from "node:fs";

const MINUTE = 60 * 1000;
export const STUCK_STATES = new Set(["starting", "disconnected"]);

/** How long the link may sit unlinked before a restart, given the restarts already tried in a row. */
export function patienceMs(restarts, { firstMinutes = 3, maxMinutes = 30 } = {}) {
  const n = Math.max(0, Math.min(Number(restarts) || 0, 10));
  return Math.min(firstMinutes * 2 ** n, maxMinutes) * MINUTE;
}

/** True when the link has been unlinked for longer than it is allowed. */
export function isStuck(status, restarts, now = Date.now(), options) {
  if (!STUCK_STATES.has(status?.state)) return false;
  const since = Date.parse(status.since);
  return Number.isFinite(since) && now - since >= patienceMs(restarts, options);
}

export function createWatchdog({ file, status, restart, log = () => {}, now = () => Date.now(), everyMs = 30 * 1000, options }) {
  const read = () => {
    try { return Math.max(0, Number(JSON.parse(readFileSync(file, "utf8")).restarts) || 0); } catch { return 0; }
  };
  const write = (restarts) => {
    try { writeFileSync(file, JSON.stringify({ restarts, at: new Date(now()).toISOString() })); } catch (err) { log(`watchdog: could not save its count: ${err?.message ?? err}`); }
  };
  let restarts = read();
  let done = false;

  function check() {
    if (done) return false;
    if (status.state === "ready") {
      if (restarts) { restarts = 0; write(0); }
      return false;
    }
    if (!isStuck(status, restarts, now(), options)) return false;
    const minutes = Math.round((now() - Date.parse(status.since)) / MINUTE);
    log(`watchdog: '${status.state}' for ${minutes} min, restarting the service (restart ${restarts + 1} in a row)`);
    write(restarts + 1);
    done = true;
    restart();
    return true;
  }

  const timer = setInterval(check, everyMs);
  timer.unref?.();
  return { check, stop: () => clearInterval(timer), restarts: () => restarts };
}
