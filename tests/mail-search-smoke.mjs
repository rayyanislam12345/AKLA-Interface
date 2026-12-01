import { chromium } from '@playwright/test';
// Search Email in a real browser with made-up results: run a dev server on
// port 5178 (npx vite --port 5178), then node tests/mail-search-smoke.mjs [screenshot folder].
const out = process.argv[2] ?? (await import("node:os")).tmpdir();
const base = 'http://127.0.0.1:5178';
const p = (name, address) => ({ name, address });
const result = { query: 'q', note: 'ADB also left comments directly in the shared draft the same day; those arrive as "mentioned you" notifications, not listed here.', searches: ['M6 concession agreement comments, from adb.org', 'M6 concession agreement'], seen: 29, opened: 1, mailboxes: 8, unreadable: [], complete: true, results: [
  { mailbox: 'usama@akla.com.pk', mailboxes: [{ address: 'usama@akla.com.pk', name: 'Usama Siddiqui' }, { address: 'me@akla.com.pk', name: 'Fixture Counsel' }], id: 'M1', subject: 'RE: M6 Motorway (Section I): Draft Concession Agreement', from: p('Kiran Fatima', 'kfatima@adb.org'), to: [p('Ali Khan', 'ali@akla.com.pk'), p('Usama Siddiqui', 'usama@akla.com.pk'), p('Ayaan Qureshi', 'ayaan@akla.com.pk'), p('Ahmed Yasin', 'ahmed@akla.com.pk')], date: '2026-11-30T11:20:00Z', preview: 'Dear Ali, we have completed our review…', hasAttachments: true, attachmentNames: ['M6 CA (ADB Review).docx'], webLink: 'https://outlook.office.com/x', why: 'Kiran Fatima of ADB wrote to Ali Khan and the team on 30 Nov 2026 saying ADB had finished reviewing the draft concession agreement, with comments on everything except Schedules L, P and R.', fit: 'strong', opened: true },
  { mailbox: 'usama@akla.com.pk', mailboxes: [{ address: 'usama@akla.com.pk', name: 'Usama Siddiqui' }], id: 'M2', subject: 'ADB Final M6 Reviewed CA', from: p('Usama Siddiqui', 'usama@akla.com.pk'), to: [p('Ali Khan', 'ali@akla.com.pk')], date: '2026-11-30T20:05:00Z', preview: '', hasAttachments: true, attachmentNames: null, webLink: null, why: "Usama sent Ali the live document as downloaded after ADB's review, carrying their comments.", fit: 'possible', opened: false },
] };
const full = { id: 'M1', mailbox: 'usama@akla.com.pk', mailboxName: 'Usama Siddiqui', subject: result.results[0].subject, from: p('Kiran Fatima', 'kfatima@adb.org'), to: result.results[0].to, cc: [p('Legal Team', 'legal@adb.org')], date: '2026-11-30T11:20:00Z', webLink: null,
  body: 'Dear Ali,\n\nWe have completed our review of the draft Concession Agreement and attach it with our edits and comments for finalisation. Schedules L, P and R are still with our safeguards team.\n\nKind regards,\nKiran\n──────────\nFrom: Ali Khan\nSent: 23 November 2026\nSubject: M6 Motorway (Section I): Draft Concession Agreement',
  attachments: [{ id: 'A1', name: 'M6 CA (ADB Review).docx', size: 312000, contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'file' }, { id: 'A2', name: 'RE: Schedules', size: 40000, contentType: null, kind: 'email' }] };
const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const fails = [];
const check = (ok, what) => { if (!ok) fails.push(what); };
try {
  for (const width of [1200, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 860 }, acceptDownloads: true });
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    let release; const held = new Promise((r) => { release = r; });
    let bodies = [];
    await page.route('**/mail/**', async (route) => {
      const req = route.request();
      if (req.method() !== 'POST') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' } });
      bodies.push({ url: req.url(), body: req.postDataJSON() });
      const cors = { 'Access-Control-Allow-Origin': '*' };
      if (req.url().endsWith('/mail/search')) { await held; return route.fulfill({ status: 200, headers: cors, contentType: 'text/event-stream', body: `event: step\ndata: {"text":"Searching email for M6"}\n\nevent: result\ndata: ${JSON.stringify(result)}\n\n` }); }
      if (req.url().endsWith('/mail/message')) return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(full) });
      if (req.url().endsWith('/mail/attachment')) return route.fulfill({ status: 200, headers: cors, contentType: 'application/octet-stream', body: 'docx bytes' });
    });
    await page.goto(`${base}/tests/mail-search.html`);
    await page.getByTestId('mail-search-input').waitFor();
    await page.screenshot({ path: `${out}/mail-idle-${width}.png` });
    await page.getByTestId('mail-search-input').fill('The latest email from ADB with their comments on the M6 concession agreement');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByTestId('mail-search-progress').waitFor();
    await page.screenshot({ path: `${out}/mail-running-${width}.png` });
    release();
    await page.getByTestId('mail-hit').first().waitFor();
    check((await page.getByTestId('mail-hit').count()) === 2, 'two results');
    check(new URL(page.url()).searchParams.get('q')?.startsWith('The latest email from ADB'), 'query kept in the address');
    // Outlook's link only for the viewer's own mailbox.
    check((await page.getByRole('link', { name: 'Open in Outlook' }).count()) === 1, 'Outlook link only on own mailbox');
    await page.getByRole('button', { name: 'Read the email' }).first().click();
    await page.getByTestId('mail-full').getByText('We have completed our review').waitFor();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /M6 CA \(ADB Review\)\.docx/ }).click()]);
    check(download.suggestedFilename() === 'M6 CA (ADB Review).docx', 'download keeps the attachment name');
    const [eml] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /RE: Schedules/ }).click()]);
    check(eml.suggestedFilename() === 'RE: Schedules.eml' || eml.suggestedFilename().endsWith('.eml'), 'attached email downloads as .eml');
    check(bodies.some((b) => b.url.endsWith('/mail/message') && b.body.mailbox === 'usama@akla.com.pk' && b.body.id === 'M1'), 'message asked by mailbox and id');
    check(bodies.some((b) => b.url.endsWith('/mail/attachment') && b.body.attachmentId === 'A1' && b.body.messageId === 'M1'), 'attachment asked by ids');
    await page.screenshot({ path: `${out}/mail-results-${width}.png`, fullPage: true });
    check(!errors.length, `no page errors: ${errors.join('; ')}`);
    await page.close();
  }
  const locked = await browser.newPage({ viewport: { width: 1200, height: 600 } });
  let asked = false;
  await locked.route('**/mail/**', (route) => { asked = true; return route.abort(); });
  await locked.goto(`${base}/tests/mail-search.html?role=associate&q=anything`);
  await locked.getByTestId('mail-search-locked').waitFor();
  check(!(await locked.getByTestId('mail-search-input').count()), 'associate sees no search box');
  check(!asked, 'associate page never calls the mail routes');
  await locked.screenshot({ path: `${out}/mail-locked.png` });
} finally {
  await browser.close();
}
console.log(fails.length ? `FAIL: ${fails.join(' | ')}` : 'PASS: Search Email shows progress, results, the email in full and its attachments; associates are kept out');
