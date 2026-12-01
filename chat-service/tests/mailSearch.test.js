import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMailQuery, searchDate, createMail, MailError, tidyBody, hitToEmail } from '../mailGraph.js';
import { findEmails, LIMITS } from '../mailSearch.js';

const ENV = { AZURE_TENANT_ID: 't', AZURE_CLIENT_ID: 'c', AZURE_CLIENT_SECRET: 's' };
const BOXES = [{ address: 'Ali@akla.com.pk', name: 'Ali Khan' }, { address: 'usama@akla.com.pk', name: 'Usama' }, { address: 'left@akla.com.pk', name: 'Left Firm' }];
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const msg = (id, extra = {}) => ({
  id, subject: `Subject ${id}`, from: { emailAddress: { name: 'Usama', address: 'Usama@akla.com.pk' } },
  toRecipients: [{ emailAddress: { name: 'KPT', address: 'legal@kpt.gov.pk' } }], receivedDateTime: '2026-11-20T10:00:00Z',
  bodyPreview: 'Please find attached   the signed direct agreement.', hasAttachments: true, internetMessageId: `<${id}@akla>`, webLink: `https://outlook/${id}`, ...extra,
});

// Outlook as the app sees it: `boxes` maps a mailbox to what its search returns (or an error status).
function fakeOutlook(boxes, { message = {}, attachments = [] } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: decodeURIComponent(url), headers: init.headers });
    if (url.includes('login.microsoftonline.com')) return json({ access_token: 'tok', expires_in: 3600 });
    const m = /\/users\/([^/]+)\/messages(.*)$/.exec(url);
    const box = decodeURIComponent(m[1]);
    const rest = m[2];
    if (rest.startsWith('?$search=')) {
      const answer = boxes[box];
      if (typeof answer === 'number') return json({ error: { code: answer === 404 ? 'MailboxNotEnabledForRESTAPI' : 'Authorization_RequestDenied', message: 'no' } }, answer);
      return json({ value: answer ?? [] });
    }
    if (/\/attachments\/[^/?]+\/\$value$/.test(rest)) return new Response(new Uint8Array([7, 7]), { headers: { 'content-type': 'application/pdf' } });
    if (/\/attachments\/[^/?]+\?/.test(rest)) return json(attachments.find((a) => rest.includes(a.id)) ?? {});
    if (rest.includes('/attachments')) return json({ value: attachments });
    return json({ ...msg('M1'), body: { content: 'Dear Sir,\r\n\r\n\r\n\r\nThe stamp duty is payable.\r\n____________________\r\nFrom: someone' }, ...message });
  };
  return { fetchImpl, calls };
}

test('the search as Outlook takes it: words and filters joined with AND, in one pair of quotes', () => {
  assert.equal(buildMailQuery({ words: 'direct agreement' }), '"direct agreement"');
  // Without AND, Outlook silently ignores a date range: every part is joined with it.
  assert.equal(buildMailQuery({ words: '"direct agreement" KPT', from: 'usama', after: '2026-11-01', before: '2026-11-30', attachments: true }), '"\\"direct agreement\\" KPT AND from:usama AND received>=2026-11-01 AND received<=2026-11-30 AND hasattachments:true"');
  // Alternatives are bracketed so the filters apply to all of them.
  assert.equal(buildMailQuery({ words: 'KPT OR karachi port', after: '2025-06-01' }), '"(KPT OR karachi port) AND received>=2025-06-01"');
  assert.equal(buildMailQuery({ words: '', to: 'Karachi Port Trust' }), '"to:(Karachi Port Trust)"');
  assert.equal(buildMailQuery({ before: '2025-03-31' }), '"received<=2025-03-31"');
  // A name cannot end the search early or smuggle in a clause; brackets in the words are dropped; an unclosed quote is dropped; bad dates are ignored.
  assert.equal(buildMailQuery({ from: 'x" OR "y' }), '"from:(x OR y)"');
  assert.equal(buildMailQuery({ words: 'a) OR (b' }), '"(a OR b)"');
  assert.equal(buildMailQuery({ words: '"unclosed phrase', after: '2026-02-30', before: 'last week' }), '"unclosed phrase"');
  assert.equal(buildMailQuery({ words: '  ' }), null);
  assert.equal(searchDate('2026-1-5'), '2026-01-05');
  assert.equal(searchDate('5 Jan'), null);
});

test('how far back each mailbox goes is looked up once and kept', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(decodeURIComponent(url));
    if (url.includes('login.microsoftonline.com')) return json({ access_token: 'tok', expires_in: 3600 });
    if (url.includes('/users/left%40')) return json({ error: { code: 'MailboxNotEnabledForRESTAPI', message: 'no' } }, 404);
    return json({ value: [{ receivedDateTime: url.includes('/users/ali%40') ? '2024-11-28T08:00:00Z' : '2025-06-25T00:00:00Z' }] });
  };
  const mail = createMail({ env: ENV, fetchImpl, listMailboxes: async () => BOXES });
  assert.deepEqual(await mail.coverage(), { 'ali@akla.com.pk': '2024-11-28', 'usama@akla.com.pk': '2025-06-25', 'left@akla.com.pk': null });
  assert.ok(calls.some((c) => c.includes('$orderby=receivedDateTime asc&$top=1')));
  const before = calls.length;
  await mail.coverage();
  assert.equal(calls.length, before);
});

test('an email read whole is tidied, and a hit keeps who, when and where', () => {
  assert.equal(tidyBody('a  \r\n\r\n\r\n\r\nb\n______________________\nc'), 'a\n\nb\n──────────\nc');
  const e = hitToEmail(msg('X', { subject: '  ' }), 'ali@akla.com.pk');
  assert.deepEqual([e.subject, e.from, e.to, e.preview, e.mailbox], ['(no subject)', { name: 'Usama', address: 'usama@akla.com.pk' }, [{ name: 'KPT', address: 'legal@kpt.gov.pk' }], 'Please find attached the signed direct agreement.', 'ali@akla.com.pk']);
  assert.equal(hitToEmail({}, 'x'), null);
});

test('a search covers every firm mailbox, shows each email once with every mailbox it is in, newest first', async () => {
  const sent = msg('S1', { receivedDateTime: '2026-11-20T10:00:00Z' });
  const { fetchImpl, calls } = fakeOutlook({
    'ali@akla.com.pk': [{ ...sent, id: 'ali-copy' }, msg('OLD', { receivedDateTime: '2025-01-01T00:00:00Z' })],
    'usama@akla.com.pk': [sent, msg('NEW', { receivedDateTime: '2026-12-01T00:00:00Z' })],
    'left@akla.com.pk': 404,
  });
  const mail = createMail({ env: ENV, fetchImpl, listMailboxes: async () => BOXES });
  const found = await mail.search({ words: 'direct agreement', from: 'usama' });
  assert.deepEqual(found.emails.map((e) => [e.id, e.mailboxes]), [['NEW', ['usama@akla.com.pk']], ['ali-copy', ['ali@akla.com.pk', 'usama@akla.com.pk']], ['OLD', ['ali@akla.com.pk']]]);
  assert.deepEqual([found.searched, found.unreadable], [2, ['Left Firm']]);
  assert.ok(calls.some((c) => c.url.includes('$search="direct agreement AND from:usama"')));
  // A Hub account with no mailbox is not asked again.
  const before = calls.filter((c) => c.url.includes('/users/left@')).length;
  await mail.search({ words: 'again' });
  assert.equal(calls.filter((c) => c.url.includes('/users/left@')).length, before);
});

test('only the firm mailboxes on the list are ever opened', async () => {
  const { fetchImpl, calls } = fakeOutlook({});
  const mail = createMail({ env: ENV, fetchImpl, listMailboxes: async () => BOXES });
  for (const attempt of [
    () => mail.search({ words: 'x', mailbox: 'ceo@other.com' }),
    () => mail.message({ mailbox: 'ceo@other.com', id: 'M1' }),
    () => mail.attachment({ mailbox: 'ceo@other.com', messageId: 'M1', attachmentId: 'A1' }),
  ]) await assert.rejects(attempt(), (err) => err instanceof MailError && err.code === 'not_listed');
  assert.ok(!calls.some((c) => c.url.includes('other.com')));
});

test('an email read whole carries its text and its attachments; an attachment comes as bytes', async () => {
  const atts = [
    { id: 'A1', name: 'Signed DA.pdf', size: 2048, contentType: 'application/pdf', isInline: false, '@odata.type': '#microsoft.graph.fileAttachment' },
    { id: 'A2', name: 'logo.png', size: 10, isInline: true, '@odata.type': '#microsoft.graph.fileAttachment' },
    { id: 'A3', name: 'RE: comments', size: 99, isInline: false, '@odata.type': '#microsoft.graph.itemAttachment' },
  ];
  const { fetchImpl, calls } = fakeOutlook({}, { attachments: atts });
  const mail = createMail({ env: ENV, fetchImpl, listMailboxes: async () => BOXES });
  const email = await mail.message({ mailbox: 'USAMA@akla.com.pk', id: 'M1' });
  assert.equal(email.body, 'Dear Sir,\n\nThe stamp duty is payable.\n──────────\nFrom: someone');
  assert.equal(email.mailboxName, 'Usama');
  assert.deepEqual(email.attachments.map((a) => [a.name, a.kind]), [['Signed DA.pdf', 'file'], ['RE: comments', 'email']]);
  assert.ok(calls.some((c) => c.headers?.Prefer === 'outlook.body-content-type="text"'));
  const file = await mail.attachment({ mailbox: 'usama@akla.com.pk', messageId: 'M1', attachmentId: 'A3' });
  assert.deepEqual([file.name, file.contentType, [...file.bytes]], ['RE: comments.eml', 'message/rfc822', [7, 7]]);
});

test('a permission refusal says who must act; a busy Outlook is asked again', async () => {
  const denied = createMail({ env: ENV, fetchImpl: fakeOutlook({ 'ali@akla.com.pk': 403 }).fetchImpl, listMailboxes: async () => BOXES.slice(0, 1) });
  await assert.rejects(denied.search({ words: 'x' }), (err) => err.code === 'not_approved');
  let tries = 0;
  const waits = [];
  const busy = createMail({
    env: ENV, wait: async (ms) => { waits.push(ms); }, listMailboxes: async () => BOXES.slice(0, 1),
    fetchImpl: async (url) => (url.includes('login') ? json({ access_token: 't', expires_in: 3600 }) : ++tries < 3 ? json({}, 429, { 'Retry-After': '2' }) : json({ value: [msg('Z')] })),
  });
  assert.equal((await busy.search({ words: 'x' })).emails.length, 1);
  assert.deepEqual(waits, [2000, 2000]);
});

// The model loop, with a scripted model.
function scripted(turns) {
  const bodies = [];
  let i = 0;
  return { bodies, anthropicJson: async (body) => { bodies.push(structuredClone(body)); return turns[Math.min(i++, turns.length - 1)]; } };
}
const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
const email = (id, extra = {}) => ({ ...hitToEmail(msg(id), 'usama@akla.com.pk'), mailboxes: ['usama@akla.com.pk'], ...extra });

test('it searches with filters, reads what the preview does not settle, and reports each email once in plain words', async () => {
  const searched = [];
  const mail = {
    mailboxes: async () => [{ address: 'ali@akla.com.pk', name: 'Ali Khan' }, { address: 'usama@akla.com.pk', name: 'Usama' }],
    coverage: async () => ({ 'ali@akla.com.pk': '2024-11-28', 'usama@akla.com.pk': null }),
    search: async (args) => { searched.push(args); return { emails: [email('M1'), email('M2', { internetMessageId: '<M2@akla>', subject: 'Invoice' })], searched: 2, unreadable: ['Left Firm'] }; },
    message: async () => ({ ...email('M1'), body: 'Dear KPT, attached is the signed direct agreement. Stamp duty was paid.', attachments: [{ name: 'Signed DA.pdf' }] }),
  };
  const { anthropicJson, bodies } = scripted([
    { stop_reason: 'tool_use', content: [{ type: 'thinking', thinking: '', signature: 'sig' }, use('u1', 'search_email', { query: 'direct agreement', from: 'usama', with_attachments: true }), use('u2', 'search_email', { to: 'kpt.gov.pk', after: '2026-11-01' })] },
    { stop_reason: 'tool_use', content: [use('u3', 'read_email', { email: 'e1', look_for: 'stamp duty' })] },
    { stop_reason: 'tool_use', content: [use('u4', 'report_emails', { emails: [{ email: 'E1', why: 'Usama sent KPT the signed copy, unlike E2.', fit: 'strong' }, { email: 'E1', why: 'again', fit: 'strong' }, { email: 'E9', why: 'made up', fit: 'strong' }, { email: 'E2', why: 'An invoice.', fit: 'maybe' }], note: 'A later reply (E2) exists.' })] },
  ]);
  const steps = [];
  const result = await findEmails({ question: 'the email where usama sent KPT the signed DA', mail, anthropicJson, model: 'm', onStep: (s) => steps.push(s.text) });

  assert.match(bodies[0].messages[0].content, /ali@akla.com.pk: Ali Khan \(email from 28 Nov 2024\)\nusama@akla.com.pk: Usama \(how far back is not known\)/);
  assert.match(bodies[0].messages[0].content, /^Today is \d{4}-\d{2}-\d{2}\./);
  assert.deepEqual(searched.map((a) => [a.words, a.from, a.to, a.after, a.attachments]), [['direct agreement', 'usama', undefined, undefined, true], ['', undefined, 'kpt.gov.pk', '2026-11-01', false]]);
  // Every result of a turn goes back in one message, the thinking block untouched.
  assert.deepEqual(bodies[1].messages[1].content[0], { type: 'thinking', thinking: '', signature: 'sig' });
  assert.equal(bodies[1].messages[2].content.length, 2);
  assert.match(bodies[1].messages[2].content[0].content, /\[E1\] Subject M1\n.*from Usama <usama@akla.com.pk> · to KPT <legal@kpt.gov.pk> · has attachments\n\s+in: Usama/);
  assert.match(bodies[2].messages.at(-1).content[0].content, /Attachments: Signed DA.pdf[\s\S]*Stamp duty was paid/);

  assert.deepEqual(result.results.map((r) => [r.subject, r.fit, r.opened, r.attachmentNames]), [['Subject M1', 'strong', true, ['Signed DA.pdf']], ['Invoice', 'unchecked', false, null]]);
  assert.equal(result.results[0].why, 'Usama sent KPT the signed copy, unlike "Invoice".');
  assert.equal(result.note, 'A later reply "Invoice" exists.');
  assert.deepEqual(result.results[0].mailboxes, [{ address: 'usama@akla.com.pk', name: 'Usama' }]);
  assert.deepEqual([result.seen, result.opened, result.mailboxes, result.unreadable, result.complete], [2, 1, 2, ['Left Firm'], true]);
  assert.deepEqual(steps, ['Searching email for direct agreement, from usama, with attachments', 'Searching email for to kpt.gov.pk, after 2026-11-01', 'Reading "Subject M1"']);
});

test('limits hold, a model that never reports still shows the closest emails, and failures stop or are handed back', async () => {
  const mail = { mailboxes: async () => [{ address: 'a@akla.com.pk', name: 'A' }], search: async () => ({ emails: [email('M1')], searched: 1, unreadable: [] }), message: async () => ({ body: '', attachments: [] }) };
  const forever = scripted([{ stop_reason: 'tool_use', content: [use('s', 'search_email', { query: 'x' })] }]);
  const r = await findEmails({ question: 'q', mail, anthropicJson: forever.anthropicJson, model: 'm' });
  assert.equal(r.complete, false);
  assert.deepEqual(r.results.map((x) => x.fit), ['unchecked']);
  assert.equal(forever.bodies.length, LIMITS.rounds + 1);
  assert.equal(forever.bodies[LIMITS.rounds].messages.at(-1).content.at(-1).text, 'That was the last lookup. Call report_emails now with what you have found.');

  const empty = scripted([{ stop_reason: 'tool_use', content: [use('s', 'search_email', {})] }, { stop_reason: 'tool_use', content: [use('d', 'report_emails', { emails: [] })] }]);
  await findEmails({ question: 'q', mail, anthropicJson: empty.anthropicJson, model: 'm' });
  assert.equal(empty.bodies[1].messages.at(-1).content[0].is_error, true);

  const notOn = { ...mail, search: async () => { throw new MailError('no permission', { code: 'not_approved' }); } };
  await assert.rejects(findEmails({ question: 'q', mail: notOn, anthropicJson: scripted([{ stop_reason: 'tool_use', content: [use('s', 'search_email', { query: 'x' })] }]).anthropicJson, model: 'm' }), (err) => err.code === 'not_approved');

  const bad = { ...mail, search: async () => { throw new MailError('Syntax error', { code: 'graph' }); } };
  const reword = scripted([{ stop_reason: 'tool_use', content: [use('s', 'search_email', { query: 'x:' })] }, { stop_reason: 'tool_use', content: [use('d', 'report_emails', { emails: [] })] }]);
  await findEmails({ question: 'q', mail: bad, anthropicJson: reword.anthropicJson, model: 'm' });
  assert.match(reword.bodies[1].messages.at(-1).content[0].content, /could not run \(Syntax error\)/);

  await assert.rejects(findEmails({ question: 'q', mail: { ...mail, mailboxes: async () => [] }, anthropicJson: forever.anthropicJson, model: 'm' }), (err) => err.code === 'no_mailboxes');
  await assert.rejects(findEmails({ question: 'q', mail, anthropicJson: async () => ({ stop_reason: 'refusal', content: [] }), model: 'm' }), (err) => err.code === 'declined');
});
