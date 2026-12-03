import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBot, LIMITS } from '../bot.js';
import { createPeople } from '../people.js';
import { createHearing, recordingFrom } from '../voice.js';

const OWNER = '923001111111';
const STRANGER = '923009999999';

function setUp({ hear, limits } = {}) {
  const sent = [];
  const records = [];
  const asked = [];
  const fetched = [];
  const people = createPeople({ file: join(mkdtempSync(join(tmpdir(), 'finder-voice-')), 'people.json'), owners: ['0300 1111111'] });
  const bot = createBot({
    people, hear, limits: { ...LIMITS, ...limits },
    sharepoint: { search: async () => ({ total: 0, files: [] }), download: async () => new Uint8Array() },
    wa: { text: async (chatId, text) => { sent.push(text); }, file: async () => {} },
    record: (r) => records.push(r),
    findFiles: async ({ question }) => { asked.push(question); return { results: [], note: null, complete: true }; },
  });
  let n = 0;
  const speak = (phone, extra = {}) => bot.handle({
    id: `v${++n}`, chatId: `${phone}@c.us`, phone, name: 'Someone', text: '', kind: 'voice', seconds: 6,
    audio: async () => { fetched.push(phone); return { bytes: Buffer.from('ogg'), mime: 'audio/ogg' }; },
    ...extra,
  });
  return { bot, people, sent, records, asked, fetched, speak };
}

test('a voice note is heard, said back, and searched for as if it had been typed', async () => {
  const { speak, sent, asked, records } = setUp({ hear: async (bytes, mime) => { assert.equal(mime, 'audio/ogg'); return 'The latest risk allocation matrix for the bus project.'; } });
  await speak(OWNER);
  assert.equal(sent[0], 'I heard: _The latest risk allocation matrix for the bus project_');
  assert.equal(sent[1], 'Looking through the Data Room. This usually takes under a minute.');
  assert.deepEqual(asked, ['The latest risk allocation matrix for the bus project']);
  assert.deepEqual(records[0], { kind: 'voice', phone: OWNER, name: 'Someone', seconds: 6, heard: 'The latest risk allocation matrix for the bus project' });
  assert.equal(records[1].kind, 'search');
});

test("a stranger's voice note is never fetched or answered", async () => {
  const { speak, sent, fetched } = setUp({ hear: async () => 'anything' });
  await speak(STRANGER);
  assert.deepEqual([sent, fetched], [[], []]);
});

test('a spoken owner command is searched for, never carried out', async () => {
  const { speak, people, asked } = setUp({ hear: async () => 'add 0300 2222222 Areen' });
  await speak(OWNER);
  assert.equal(people.list().length, 0);
  assert.deepEqual(asked, ['add 0300 2222222 Areen']);
});

test('a note that is too long, cannot be heard, or says nothing is answered plainly', async () => {
  const long = setUp({ hear: async () => 'x' });
  await long.speak(OWNER, { seconds: 400 });
  assert.match(long.sent[0], /^That voice note is longer than 2 minutes\./);
  assert.deepEqual(long.fetched, []);

  const broken = setUp({ hear: async () => { throw new Error('the transcription service answered 500'); } });
  await broken.speak(OWNER);
  assert.match(broken.sent[0], /^I could not make out that voice note\./);
  assert.equal(broken.records[0].error, 'the transcription service answered 500');
  assert.deepEqual(broken.asked, []);

  const silent = setUp({ hear: async () => '' });
  await silent.speak(OWNER);
  assert.match(silent.sent[0], /^I could not make out that voice note\./);

  const off = setUp({});
  await off.speak(OWNER);
  assert.equal(off.sent[0], 'I can only read typed messages. Type the file you are looking for.');
});

test('English is passed on as heard; a request with Urdu in it is put into English first', async () => {
  const calls = [];
  const said = { text: '' };
  const hear = createHearing({
    deepgramKey: 'k', model: 'm',
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), auth: init.headers.Authorization, type: init.headers['Content-Type'] });
      return new Response(JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: said.text }] }] } }), { status: 200 });
    },
    anthropicJson: async (body) => { calls.push({ model: body.model, asked: body.messages[0].content }); return { content: [{ type: 'text', text: 'Send me the concession agreement for the electric buses project.' }] }; },
  });
  said.text = 'Please find the direct agreement.';
  assert.equal(await hear(Buffer.from('a'), 'audio/ogg'), 'Please find the direct agreement.');
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /model=nova-3&language=hi/);
  assert.deepEqual([calls[0].auth, calls[0].type], ['Token k', 'audio/ogg']);

  said.text = 'मुझे electric busओं के project का concession agreement भेज दो.';
  assert.equal(await hear(Buffer.from('a'), 'audio/ogg'), 'Send me the concession agreement for the electric buses project.');
  assert.deepEqual(calls[2], { model: 'm', asked: said.text });
});

test('if the English step fails the words as heard are still used', async () => {
  const hear = createHearing({
    deepgramKey: 'k', model: 'm',
    fetchImpl: async () => new Response(JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: 'agreement भेज दो' }] }] } }), { status: 200 }),
    anthropicJson: async () => { throw new Error('AI provider answered 529'); },
  });
  assert.equal(await hear(Buffer.from('a')), 'agreement भेज दो');
});

test("a recording is read from either form WhatsApp's library returns", () => {
  const b64 = Buffer.from('hello').toString('base64');
  assert.deepEqual(recordingFrom(`data:audio/ogg; codecs=opus;base64,${b64}`), { bytes: Buffer.from('hello'), mime: 'audio/ogg' });
  assert.deepEqual(recordingFrom(b64, 'audio/mp4'), { bytes: Buffer.from('hello'), mime: 'audio/mp4' });
  assert.deepEqual(recordingFrom(Buffer.from('hello')), { bytes: Buffer.from('hello'), mime: 'audio/ogg' });
});
