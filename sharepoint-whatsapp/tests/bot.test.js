import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBot, picksIn, wantsEmail, ownText, inParts, LIMITS } from '../bot.js';
import { createPeople, phoneDigits } from '../people.js';

const OWNER = '923001111111';
const AREEN = '923002222222';
const STRANGER = '923009999999';

const file = (id, name, extra = {}) => ({ id, driveId: 'd', name, webUrl: `https://sp/${id}`, folder: 'Areen - Backup/KPT', folderUrl: 'https://sp/folder', size: 84_000, ...extra });

// A bot with stand-ins for WhatsApp, SharePoint and the search. `found` is
// what the search reports: [fileObject, fit, why] rows.
function setUp({ found = [], note = null, download, findFiles, limits, clock, hear } = {}) {
  const sent = [];
  const records = [];
  const people = createPeople({ file: join(mkdtempSync(join(tmpdir(), 'finder-test-')), 'people.json'), owners: ['0300 1111111'] });
  const sharepoint = {
    search: async () => ({ total: found.length, files: found.map(([f]) => f) }),
    download: download ?? (async (f) => new TextEncoder().encode(`bytes of ${f.id}`)),
  };
  const bot = createBot({
    people, sharepoint, limits: { ...LIMITS, ...limits }, now: clock ?? Date.now, hear,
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

test('greetings get the instructions, thanks get nothing, pictures are declined, a repeat is not answered twice', async () => {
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

// ------------------------------------------------------------------ email

const ADB_EMAIL = {
  mailbox: 'usama@akla.com.pk', mailboxes: [{ address: 'usama@akla.com.pk', name: 'Usama Khan' }, { address: 'ali_khan@akla.com.pk', name: 'Ali Asgher Khan' }],
  id: 'M1', subject: 'ADB comments on M6', from: { name: 'ADB Legal', address: 'legal@adb.org' }, to: [{ name: 'Usama Khan', address: 'usama@akla.com.pk' }],
  date: '2025-03-12T09:05:00Z', preview: 'Please find our comments', hasAttachments: true, attachmentNames: null, fit: 'strong', why: 'ADB sent its comments on 12 March 2025.',
};
const NOTE_EMAIL = { ...ADB_EMAIL, id: 'M2', subject: 'Call tomorrow', hasAttachments: false, fit: 'possible', why: 'A note about the call.', mailboxes: [ADB_EMAIL.mailboxes[0]] };
const FULL = {
  M1: {
    subject: 'ADB comments on M6', from: ADB_EMAIL.from, to: ADB_EMAIL.to, cc: [{ name: "'Ali Asgher Khan'", address: 'ali_khan@akla.com.pk' }, { name: 'Billings@akla.com.pk', address: 'billings@akla.com.pk' }], date: ADB_EMAIL.date,
    body: 'Dear Usama,\n\nPlease find our comments on the concession agreement attached.\n\nRegards,\nADB Legal\n\n[cid:image001.jpg@01DA069C.F6F0C510]\n\n──────────\nFrom: Usama Khan\nSent: 10 March 2025\nSubject: M6\n\nThe earlier email, which is not sent.',
    attachments: [{ id: 'A1', name: 'M6 CA - ADB comments.docx', size: 90_000, kind: 'file' }, { id: 'A2', name: 'Scanned annex.pdf', size: 40 * 1024 * 1024, kind: 'file' }],
  },
  M2: { subject: 'Call tomorrow', from: ADB_EMAIL.from, to: ADB_EMAIL.to, cc: [], date: ADB_EMAIL.date, body: 'Shall we speak at 3?', attachments: [] },
};

function setUpMail({ results = [ADB_EMAIL, NOTE_EMAIL], note = null, findEmails } = {}) {
  const audits = [];
  const opened = [];
  const mail = {
    message: async ({ mailbox, id }) => { opened.push(id); return { id, mailbox, ...FULL[id] }; },
    attachment: async ({ attachmentId }) => ({ bytes: new TextEncoder().encode(`bytes of ${attachmentId}`), name: FULL.M1.attachments.find((a) => a.id === attachmentId).name }),
  };
  const sent = [];
  const records = [];
  const people = createPeople({ file: join(mkdtempSync(join(tmpdir(), 'finder-test-')), 'people.json'), owners: ['0300 1111111'] });
  const bot = createBot({
    people, sharepoint: { search: async () => ({ files: [] }), download: async () => new Uint8Array() }, mail,
    wa: { text: async (chatId, text) => { sent.push({ chatId, text }); }, file: async (chatId, f) => { sent.push({ chatId, file: f.name, bytes: new TextDecoder().decode(f.bytes) }); } },
    record: (r) => records.push(r), audit: (a) => audits.push(a),
    findFiles: async () => ({ results: [], note: null }),
    findEmails: findEmails ?? (async () => ({ results: results.map((r) => ({ ...r })), note, complete: true })),
  });
  let n = 0;
  const say = (phone, text) => bot.handle({ id: `m${++n}`, chatId: `${phone}@c.us`, phone, name: 'Someone', text, kind: 'text' });
  return { say, sent, records, audits, opened, people };
}

test('a request that speaks of an email is told apart from one for a file', () => {
  for (const asks of ['the email where KPT sent its comments', 'Usama emailed ADB the draft in March', 'mail from the client about stamp duty', 'E-mail with the signed DA', 'correspondence with Zorlu on fees', 'what is in my inbox from Scatec']) assert.ok(wantsEmail(asks), asks);
  for (const asks of ['the KPT direct agreement', 'our comments on the M6 concession', 'Mailsi power plant lease']) assert.ok(!wantsEmail(asks), asks);
  assert.deepEqual(picksIn('send email 2'), [2]);
});

test('an email request lists every email found with the names of its attachments, then a pick sends the email and its documents', async () => {
  const { say, sent, records, audits, opened } = setUpMail({ note: 'No signed copy was sent by email.' });
  await say(OWNER, 'the email where ADB sent comments on M6');
  assert.equal(sent[0].text, "Looking through the firm's email. This usually takes under a minute.");
  assert.deepEqual(opened, ['M1']); // only the email with attachments is opened to read their names
  assert.equal(sent[1].text, [
    'Found 2 emails.',
    '',
    '1. *ADB comments on M6*',
    'From ADB Legal, 12 Mar 2025',
    'Attached (2):',
    '- M6 CA - ADB comments.docx',
    '- Scanned annex.pdf',
    'Strong match. ADB sent its comments on 12 March 2025.',
    '',
    '2. *Call tomorrow*',
    'From ADB Legal, 12 Mar 2025',
    'No attachments',
    'Possible. A note about the call.',
    '',
    'Reply with a number and I will send you that email and its attachments, for example *1* or *1 and 2*.',
    '',
    'No signed copy was sent by email.',
  ].join('\n'));
  assert.equal(sent.length, 2); // nothing is sent until one is picked
  assert.deepEqual(audits, [{ action: 'search', phone: OWNER, query: 'the email where ADB sent comments on M6', result_count: 2 }]);

  await say(OWNER, '1');
  assert.equal(sent[2].text, [
    '*1. ADB comments on M6*',
    'From: ADB Legal <legal@adb.org>',
    'To: Usama Khan <usama@akla.com.pk>',
    'Cc: Ali Asgher Khan <ali_khan@akla.com.pk>, billings@akla.com.pk',
    'Date: 12 Mar 2025, 14:05',
    'Attachments: 2, sent below',
    '',
    'Dear Usama,\n\nPlease find our comments on the concession agreement attached.\n\nRegards,\nADB Legal',
    '',
    '_Earlier emails in the thread are quoted below it in Outlook; they are left out here._',
  ].join('\n'));
  assert.deepEqual(sent[3], { chatId: `${OWNER}@c.us`, file: 'M6 CA - ADB comments.docx', bytes: 'bytes of A1' });
  assert.equal(sent[4].text, "Scanned annex.pdf is too large to send on WhatsApp (40 MB). It is attached to the email in Usama Khan's and Ali Asgher Khan's Outlook.");
  assert.deepEqual(opened, ['M1']); // the email read for the list is the one sent
  assert.deepEqual(audits.slice(1).map((a) => [a.action, a.message_id, a.attachment_name ?? null]), [['open', 'M1', null], ['attachment', 'M1', 'M6 CA - ADB comments.docx']]);
  assert.deepEqual(records.at(-1), { kind: 'email-pick', phone: OWNER, name: 'Someone', question: 'the email where ADB sent comments on M6', emails: ['ADB comments on M6'], sent: ['M6 CA - ADB comments.docx'], tooLarge: ['Scanned annex.pdf'], failed: [] });

  await say(OWNER, '2');
  assert.match(sent.at(-1).text, /^\*2\. Call tomorrow\*\n[\s\S]*No attachments\n\nShall we speak at 3\?$/);
  await say(OWNER, '5');
  assert.equal(sent.at(-1).text, 'The list has 2 emails. Reply with a number from 1 to 2.');
});

test('email is open to owners and the people an owner lets in to it, not to everyone on the list', async () => {
  const { say, sent, people, records } = setUpMail();
  await say(OWNER, 'add 0300 2222222 Areen');
  await say(AREEN, 'the email from ADB on M6');
  assert.match(sent.at(-1).text, /^Searching the firm's email from this number is open only to the people an owner has let in to it\./);
  assert.equal(records.at(-1).kind, 'email-refused');
  await say(AREEN, 'hi');
  assert.ok(!sent.at(-1).text.includes('To find an email'));

  await say(OWNER, 'email on 0300 2222222');
  assert.equal(sent.at(-1).text, 'Areen (923002222222) can now search the firm\'s email from this number.');
  assert.ok(people.canEmail(AREEN));
  await say(OWNER, 'list');
  assert.match(sent.at(-1).text, /Areen \(923002222222\), can search email/);
  await say(AREEN, 'hi');
  assert.match(sent.at(-1).text, /To find an email, say it is an email/);
  await say(AREEN, 'the email from ADB on M6');
  assert.match(sent.at(-1).text, /^Found 2 emails\./);
  // Adding them again under another name keeps what they may do.
  await say(OWNER, 'add 0300 2222222 Areen Khan');
  assert.ok(people.canEmail(AREEN));

  await say(OWNER, 'email off 0300 2222222');
  assert.equal(sent.at(-1).text, 'Areen Khan (923002222222) can no longer search email. They can still ask for files.');
  assert.ok(!people.canEmail(AREEN) && people.isAllowed(AREEN));
  await say(OWNER, 'email on 0300 7777777');
  assert.equal(sent.at(-1).text, 'That number is not on the list. Add them first: add 0300 1234567 Name');
});

test('no email found, and a failed email search, are said plainly', async () => {
  const none = setUpMail({ results: [], note: 'The mailboxes hold email only from November 2024.' });
  await none.say(OWNER, 'the 2019 email from KPT');
  assert.equal(none.sent[1].text, 'I could not find an email that fits that description.\n\nThe mailboxes hold email only from November 2024.');
  const failing = setUpMail({ findEmails: async () => { throw Object.assign(new Error('Email search is not switched on: the Hub\'s mail app has no permission to read the firm\'s mail.'), { name: 'MailError', code: 'not_approved' }); } });
  await failing.say(OWNER, 'the email from ADB');
  assert.equal(failing.sent.at(-1).text, 'Email search is not switched on: the Hub\'s mail app has no permission to read the firm\'s mail.');
});

test("an email's own text is kept apart from the thread quoted below it, and long text goes in parts", () => {
  // "FYI" and a forward keep the email below them; a real reply does not.
  const fyi = 'FYI\n\nOn Mon, 3 Mar 2025 at 10:00, Usama Khan wrote:\n> the draft';
  assert.deepEqual(ownText(fyi), { text: fyi, cut: false, quoted: false });
  const forward = `${'Sharing the client\'s note on fees for your review. '.repeat(3)}\n\n---------- Forwarded message ---------\nFrom: Client\n\nOur note on fees.`;
  assert.equal(ownText(forward).text, forward);
  assert.deepEqual(ownText('Thanks, agreed. We will sign on Monday.\n\nOn Mon, 3 Mar 2025 at 10:00, Usama Khan wrote:\n> the draft'), { text: 'Thanks, agreed. We will sign on Monday.', cut: false, quoted: true });
  const reply = `${'We accept the change to clause 4. '.repeat(12)}\n\nFrom: KPT\nSent: 2 March\n\nOld text`;
  assert.deepEqual(ownText(reply), { text: 'We accept the change to clause 4. '.repeat(12).trim(), cut: false, quoted: true });
  const long = ownText('line of text\n'.repeat(1000), { max: 500 });
  assert.ok(long.cut && long.text.length <= 500);
  const parts = inParts('abc\n'.repeat(2000), 3500);
  assert.ok(parts.length === 3 && parts.every((p) => p.length <= 3500));
});
