import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBot, picksIn, LIMITS } from '../bot.js';
import { createPeople, phoneDigits } from '../people.js';

const OWNER = '923001111111';
const AREEN = '923002222222';
const STRANGER = '923009999999';

const file = (id, name, extra = {}) => ({ id, driveId: 'd', name, webUrl: `https://sp/${id}`, folder: 'Areen - Backup/KPT', folderUrl: 'https://sp/folder', size: 84_000, ...extra });

// A bot with stand-ins for WhatsApp, SharePoint and the search. `found` is
// what the search reports: [fileObject, fit, why] rows.
function setUp({ found = [], note = null, download, findFiles, limits, clock } = {}) {
  const sent = [];
  const records = [];
  const people = createPeople({ file: join(mkdtempSync(join(tmpdir(), 'finder-test-')), 'people.json'), owners: ['0300 1111111'] });
  const sharepoint = {
    search: async () => ({ total: found.length, files: found.map(([f]) => f) }),
    download: download ?? (async (f) => new TextEncoder().encode(`bytes of ${f.id}`)),
  };
  const bot = createBot({
    people, sharepoint, limits: { ...LIMITS, ...limits }, now: clock ?? Date.now,
    wa: { text: async (chatId, text) => { sent.push({ chatId, text }); }, file: async (chatId, f) => { sent.push({ chatId, file: f.name, bytes: new TextDecoder().decode(f.bytes) }); } },
    record: (r) => records.push(r),
    findFiles: findFiles ?? (async ({ sharepoint: sp }) => {
      await sp.search({ words: 'x' });
      return { results: found.map(([f, fit, why]) => ({ name: f.name, webUrl: f.webUrl, folder: f.folder, size: f.size, fit, why })), note, complete: true };
    }),
  });
  let n = 0;
  const say = (phone, text, extra = {}) => bot.handle({ id: `m${++n}`, chatId: `${phone}@c.us`, phone, name: 'Someone', text, kind: 'text', ...extra });
  return { bot, people, sent, records, say };
}

test('a phone number is read however it is written', () => {
  for (const written of ['0300 1234567', '+92 300 1234567', '00923001234567', '923001234567@c.us', '(0300) 123-4567']) assert.equal(phoneDigits(written), '923001234567');
  assert.equal(phoneDigits('+44 7700 900123'), '447700900123');
  for (const junk of ['', 'hello', '12345', '1234567890123456789']) assert.equal(phoneDigits(junk), '');
});

test('a reply that picks from the list is told apart from a description', () => {
  assert.deepEqual(picksIn('2'), [2]);
  assert.deepEqual(picksIn('Send 1 and 3'), [1, 3]);
  assert.deepEqual(picksIn('please send me the file 2, 4.'), [2, 4]);
  assert.deepEqual(picksIn('#3'), [3]);
  assert.equal(picksIn('send all'), 'all');
  for (const description of ['Form 29', 'SKM15 direct agreement', '2024 audit report', 'send me the KPT direct agreement', 'the 2 opinions on stamp duty']) assert.equal(picksIn(description), null);
});

test('a number that is not on the list gets no reply at all, and the owner can see it tried', async () => {
  const { say, sent, people, records } = setUp({ found: [[file('A', 'Secret.docx'), 'strong', 'It is the one.']] });
  await say(STRANGER, 'send me the KPT direct agreement', { name: 'Unknown Caller' });
  await say(null, 'hello', { chatId: '555@lid' });
  assert.deepEqual(sent, []);
  assert.deepEqual(records, []);
  await say(OWNER, 'list');
  assert.match(sent[0].text, /Nobody is on the list yet/);
  assert.match(sent[0].text, /Unknown Caller \(923009999999\)/);
});

test('the owner adds and removes people by message; nobody else can', async () => {
  const { say, sent, people } = setUp();
  await say(OWNER, 'add 0300 2222222 Areen Khan');
  assert.equal(sent.at(-1).text, 'Added Areen Khan (923002222222). They can message this number now.');
  assert.ok(people.isAllowed(AREEN));
  // A number that is not one is said to be wrong, not added.
  await say(OWNER, 'add 0300 12 Bad');
  assert.equal(sent.at(-1).text, 'That does not look like a phone number. Send it like this: add 0300 1234567 Name');
  // "add" followed by words is a description of a file, not a command.
  await say(OWNER, 'addendum to the KPT concession agreement');
  assert.equal(sent.at(-2).text, 'Looking through the Data Room. This usually takes under a minute.');
  // Someone on the list who is not an owner cannot add anyone: their message is a search.
  await say(AREEN, 'add 0300 3333333 Friend');
  assert.ok(!people.isAllowed('923003333333'));
  await say(OWNER, 'remove 03002222222');
  assert.equal(sent.at(-1).text, 'Removed 923002222222. This number will no longer answer them.');
  assert.ok(!people.isAllowed(AREEN));
  await say(OWNER, 'remove 0300 2222222');
  assert.equal(sent.at(-1).text, 'That number is not on the list.');
});

test('the list of people survives a restart, and a damaged file lets nobody in', () => {
  const dir = mkdtempSync(join(tmpdir(), 'finder-test-'));
  const path = join(dir, 'people.json');
  createPeople({ file: path, owners: [OWNER] }).add('0300 2222222', 'Areen', OWNER);
  const again = createPeople({ file: path, owners: [OWNER] });
  assert.ok(again.isAllowed(AREEN));
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).people[AREEN].name, 'Areen');
  writeFileSync(path, '{ not json');
  const broken = createPeople({ file: path, owners: [OWNER] });
  assert.ok(!broken.isAllowed(AREEN));
  assert.ok(broken.isAllowed(OWNER));
  assert.ok(readdirSync(dir).some((f) => f.startsWith('people.json.unreadable-')));
});

test('a description is searched for; strong matches are sent as files and the rest are listed', async () => {
  const final = file('A', 'KGTML - Direct Agreement [May 18, 2026].docx');
  const draft = file('B', 'KGTML - Direct Agreement [First Draft].docx');
  const { say, sent, records } = setUp({ found: [[final, 'strong', 'The final circulated agreement.'], [draft, 'possible', 'An earlier draft.']], note: 'No signed copy was found.' });
  await say(OWNER, 'the KPT direct agreement');
  assert.equal(sent[0].text, 'Looking through the Data Room. This usually takes under a minute.');
  assert.equal(sent[1].text, [
    'Found 2 files.',
    '',
    '1. *KGTML - Direct Agreement [May 18, 2026].docx*',
    'Strong match. The final circulated agreement.',
    'Folder: Areen - Backup/KPT',
    '',
    '2. *KGTML - Direct Agreement [First Draft].docx*',
    'Possible. An earlier draft.',
    'Folder: Areen - Backup/KPT',
    '',
    'Sending 1 now. Reply with a number to get one of the others.',
    '',
    'No signed copy was found.',
  ].join('\n'));
  assert.deepEqual(sent[2], { chatId: `${OWNER}@c.us`, file: final.name, bytes: 'bytes of A' });
  assert.equal(sent.length, 3);
  assert.deepEqual(records.map((r) => [r.kind, r.phone, r.question, r.found, r.sent]), [['search', OWNER, 'the KPT direct agreement', 2, [final.name]]]);

  // "2" sends the second file of that list; a number off the list is explained.
  await say(OWNER, 'send 2');
  assert.deepEqual(sent[3], { chatId: `${OWNER}@c.us`, file: draft.name, bytes: 'bytes of B' });
  assert.deepEqual([records[1].kind, records[1].sent], ['pick', [draft.name]]);
  await say(OWNER, '7');
  assert.equal(sent[4].text, 'The list has 2 files. Reply with a number from 1 to 2.');
  // Someone else has no list of their own.
  const other = setUp();
  await other.say(OWNER, '2');
  assert.equal(other.sent[0].text, 'I have no list to pick from. Tell me which file you need.');
});

test('only possible matches: none is sent until one is picked; nothing found says so', async () => {
  const maybe = file('A', 'Pointers - ZKB Response.docx');
  const { say, sent } = setUp({ found: [[maybe, 'possible', 'A note that touches on it.']] });
  await say(OWNER, 'opinion on stamp duty on a share transfer');
  assert.match(sent[1].text, /^Found 1 file\./);
  assert.match(sent[1].text, /None of these is a certain match, so I have not sent any\. Reply with a number and I will send that file\.$/);
  assert.equal(sent.length, 2);

  const none = setUp({ found: [], note: 'I tried the lease and the landlord\'s name.' });
  await none.say(OWNER, 'the lease for the office on the moon');
  assert.equal(none.sent[1].text, 'I could not find a file that fits that description.\n\nI tried the lease and the landlord\'s name.');
  assert.deepEqual(none.records[0].found, 0);
});

test('a file too large for WhatsApp, or one that fails, goes as its SharePoint link', async () => {
  const big = file('BIG', 'Signed Concession Agreement.pdf', { size: 61 * 1024 * 1024 });
  const broken = file('BAD', 'Annexure.pdf');
  const fine = file('OK', 'Term Sheet.docx');
  const { say, sent, records } = setUp({
    found: [[big, 'strong', 'x'], [broken, 'strong', 'y'], [fine, 'strong', 'z']],
    download: async (f) => {
      if (f.id === 'BIG') throw Object.assign(new Error('too large'), { code: 'too_large' });
      if (f.id === 'BAD') throw new Error('SharePoint answered 500');
      return new Uint8Array([1]);
    },
  });
  await say(OWNER, 'the signed concession agreement');
  assert.match(sent[1].text, /Sending 1, 2 and 3 now\.$/);
  assert.equal(sent[2].text, '1. Signed Concession Agreement.pdf is too large to send on WhatsApp (61 MB). Open it on SharePoint:\nhttps://sp/BIG');
  assert.equal(sent[3].text, '2. Annexure.pdf could not be sent. Open it on SharePoint:\nhttps://sp/BAD');
  assert.equal(sent[4].file, 'Term Sheet.docx');
  assert.deepEqual([records[0].sent, records[0].links, records[0].failed], [['Term Sheet.docx'], ['Signed Concession Agreement.pdf'], ['Annexure.pdf']]);
});

test('no more than three files go unasked, and a result the search never saw is not sent', async () => {
  const files = ['A', 'B', 'C', 'D'].map((id) => file(id, `${id}.docx`));
  const { say, sent } = setUp({
    found: files.map((f) => [f, 'strong', 'fits']),
    findFiles: async ({ sharepoint: sp }) => {
      await sp.search({ words: 'x' });
      return { results: [...files.map((f) => ({ name: f.name, webUrl: f.webUrl, folder: f.folder, fit: 'strong', why: 'fits' })), { name: 'Invented.docx', webUrl: 'https://elsewhere/x', folder: '', fit: 'strong', why: 'made up' }], note: null, complete: true };
    },
  });
  await say(OWNER, 'all four');
  assert.match(sent[1].text, /^Found 4 files\./);
  assert.ok(!sent[1].text.includes('Invented'));
  assert.match(sent[1].text, /Sending 1, 2 and 3 now\. Reply with a number to get one of the others\.$/);
  assert.deepEqual(sent.slice(2).map((s) => s.file), ['A.docx', 'B.docx', 'C.docx']);
  await say(OWNER, 'all');
  assert.deepEqual(sent.slice(5).map((s) => s.file), ['A.docx', 'B.docx', 'C.docx', 'D.docx']);
});

test('greetings get the instructions, thanks get nothing, voice notes are declined, a repeat is not answered twice', async () => {
  const { say, sent, bot } = setUp();
  await say(OWNER, 'Hi');
  assert.match(sent[0].text, /^This is AKLA's file finder\./);
  assert.match(sent[0].text, /\*add 0300 1234567 Name\*/); // the owner also sees how to manage the list
  await say(OWNER, 'add 0300 2222222 Areen');
  await say(AREEN, 'salam');
  assert.ok(!sent.at(-1).text.includes('add 0300'));
  const before = sent.length;
  await say(AREEN, 'Thanks!');
  await say(AREEN, 'ok');
  assert.equal(sent.length, before);
  await say(AREEN, '', { kind: 'other' });
  assert.equal(sent.at(-1).text, 'I can only read typed messages. Type the file you are looking for.');
  const again = { id: 'same', chatId: `${AREEN}@c.us`, phone: AREEN, text: 'hello', kind: 'text' };
  await bot.handle(again);
  await bot.handle(again);
  assert.equal(sent.length, before + 2);
});

test('one search at a time per person, a daily limit, old messages ignored, and a failure is said plainly', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const slow = setUp({ findFiles: async () => { await gate; return { results: [], note: null, complete: true }; } });
  const first = slow.say(OWNER, 'the first file');
  await new Promise((r) => setTimeout(r, 5));
  await slow.say(OWNER, 'the second file');
  assert.equal(slow.sent.at(-1).text, 'I am still looking for your last request. I will reply as soon as it is done.');
  release();
  await first;

  const limited = setUp({ limits: { perDay: 2 } });
  await limited.say(OWNER, 'file one');
  await limited.say(OWNER, 'file two');
  await limited.say(OWNER, 'file three');
  assert.equal(limited.sent.at(-1).text, "You have reached today's limit of 2 requests. It starts again tomorrow.");

  const old = setUp();
  await old.say(OWNER, 'the KPT direct agreement', { at: Date.now() - 60 * 60 * 1000 });
  assert.deepEqual(old.sent, []);

  const failing = setUp({ findFiles: async () => { throw new Error('socket hang up at 10.0.0.1'); } });
  await failing.say(OWNER, 'the KPT direct agreement');
  assert.equal(failing.sent.at(-1).text, 'Something went wrong on my side. Try again in a minute.');
  assert.match(failing.records[0].error, /socket hang up/);
  const spDown = setUp({ findFiles: async () => { throw Object.assign(new Error('SharePoint search is not switched on yet.'), { name: 'SharePointError' }); } });
  await spDown.say(OWNER, 'the KPT direct agreement');
  assert.equal(spDown.sent.at(-1).text, 'SharePoint search is not switched on yet.');
});

test('"all" sends every file in the list, however many the search found', async () => {
  const files = Array.from({ length: 9 }, (_, i) => file(`F${i + 1}`, `File ${i + 1}.docx`));
  const { say, sent } = setUp({ found: files.map((f) => [f, 'possible', 'fits']) });
  await say(OWNER, 'every ADB concession agreement');
  assert.match(sent[1].text, /^Found 9 files\./);
  await say(OWNER, 'send all');
  assert.deepEqual(sent.slice(2).map((s) => s.file), files.map((f) => f.name));
  assert.ok(!sent.some((s) => s.text?.startsWith('That was')));
});
