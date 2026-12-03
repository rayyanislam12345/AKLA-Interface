import test from "node:test";
import assert from "node:assert/strict";
import { withAnthropicFallback } from "../anthropicFallback.js";

const URL_ = "https://api.anthropic.com/v1/messages";
const broke = () => new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }), { status: 400 });
const fine = () => new Response(JSON.stringify({ ok: true }), { status: 200 });
// A provider where the keys named in `empty` have no credit; records the key of each call.
function provider(empty) {
  const calls = [];
  const impl = async (url, init) => {
    const key = new Headers(init?.headers).get("x-api-key");
    calls.push(String(url).startsWith("https://api.anthropic.com/") ? key : `other:${url}`);
    return empty.has(key) ? broke() : fine();
  };
  return { impl, calls };
}
const ask = (f) => f(URL_, { method: "POST", headers: { "x-api-key": "main", "Content-Type": "application/json" }, body: "{}" });

test("a request the main key is refused for lack of credit is answered by the backup key", async () => {
  const { impl, calls } = provider(new Set(["main"]));
  const lines = [];
  const f = withAnthropicFallback(impl, { backupKey: "backup", log: (l) => lines.push(l) });
  const resp = await ask(f);
  assert.equal(resp.status, 200);
  assert.deepEqual(calls, ["main", "backup"]);
  assert.match(lines[0], /main key is out of credit/);
});

test("the backup is used for half an hour, then the main key is tried again", async () => {
  const empty = new Set(["main"]);
  const { impl, calls } = provider(empty);
  let t = 0;
  const f = withAnthropicFallback(impl, { backupKey: "backup", now: () => t });
  await ask(f);
  await ask(f);
  assert.deepEqual(calls, ["main", "backup", "backup"]);
  t = 31 * 60 * 1000;
  empty.clear();
  await ask(f);
  await ask(f);
  assert.deepEqual(calls.slice(3), ["main", "main"]);
});

test("other errors, other hosts and a working main key are left alone", async () => {
  const { impl, calls } = provider(new Set());
  const f = withAnthropicFallback(impl, { backupKey: "backup" });
  await ask(f);
  await f("https://graph.microsoft.com/v1.0/me", { headers: { "x-api-key": "main" } });
  assert.deepEqual(calls, ["main", "other:https://graph.microsoft.com/v1.0/me"]);
  const limited = withAnthropicFallback(async () => new Response("slow down", { status: 429 }), { backupKey: "backup" });
  assert.equal((await ask(limited)).status, 429);
});

test("when both keys are out of credit the error comes back and the main key is tried next time", async () => {
  const { impl, calls } = provider(new Set(["main", "backup"]));
  const f = withAnthropicFallback(impl, { backupKey: "backup" });
  const resp = await ask(f);
  assert.equal(resp.status, 400);
  assert.match(await resp.text(), /credit balance/);
  await ask(f);
  assert.deepEqual(calls, ["main", "backup", "main", "backup"]);
});

test("with no backup key nothing is wrapped", () => {
  const impl = async () => fine();
  assert.equal(withAnthropicFallback(impl, {}), impl);
});
