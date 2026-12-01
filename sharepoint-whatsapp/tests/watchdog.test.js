import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWatchdog, isStuck, patienceMs } from "../watchdog.js";

const MIN = 60 * 1000;
const T0 = Date.parse("2026-12-01T10:00:00Z");
const at = (state, minutesAgo) => ({ state, since: new Date(T0 - minutesAgo * MIN).toISOString() });
const dog = (status, extra = {}) => {
  const file = extra.file || join(mkdtempSync(join(tmpdir(), "wd-")), "watchdog.json");
  let restarted = 0;
  const w = createWatchdog({ file, status, restart: () => { restarted += 1; }, now: () => T0, everyMs: 1e9 });
  w.stop();
  return { w, file, restarted: () => restarted };
};

test("the wait doubles after each restart that did not help, up to half an hour", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map((n) => patienceMs(n) / MIN), [3, 6, 12, 24, 30, 30]);
});

test("a link that is ready, or waiting for its QR, is never called stuck", () => {
  assert.equal(isStuck(at("ready", 600), 0, T0), false);
  assert.equal(isStuck(at("qr", 600), 0, T0), false);
  assert.equal(isStuck(at("starting", 2), 0, T0), false);
  assert.equal(isStuck(at("starting", 4), 0, T0), true);
  assert.equal(isStuck(at("disconnected", 4), 0, T0), true);
});

test("a link hung in starting is restarted once, and the restart is counted", () => {
  const { w, file, restarted } = dog(at("starting", 4));
  assert.equal(w.check(), true);
  assert.equal(w.check(), false);
  assert.equal(restarted(), 1);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).restarts, 1);
});

test("after a restart that did not help it waits longer, and a ready link clears the count", () => {
  const file = join(mkdtempSync(join(tmpdir(), "wd-")), "watchdog.json");
  writeFileSync(file, JSON.stringify({ restarts: 1 }));
  const status = at("starting", 4);
  const { w, restarted } = dog(status, { file });
  assert.equal(w.check(), false);
  assert.equal(restarted(), 0);
  Object.assign(status, at("ready", 0));
  w.check();
  assert.equal(JSON.parse(readFileSync(file, "utf8")).restarts, 0);
});
