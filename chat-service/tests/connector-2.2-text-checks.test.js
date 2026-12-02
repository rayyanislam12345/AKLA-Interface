// Piece 2.2: check_text (connector/tools/textChecks.js) against a stubbed
// database: the Hub's proof check on text claude.ai wrote, read-only,
// model-free and paged as the Hub's stored checks are. The text is read as
// the worker reads a saved Markdown file. compare_text_with_version, which
// read a stored version alongside, went with the connector's writing on
// 2 Dec 2026; the constants the two shared with the Hub's stored checks
// (the category names, the page, the cache and busy sentences) now live in
// textChecks.js itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHubTools, loadToolModules, BUILT_IN_TOOL_NAMES, MAX_RESULT_CHARS } from '../connector/tools.js';
import { READ_ONLY } from '../connector/app.js';
import textChecks, { readText, pageOf, MAX_TEXT_CHARS, MAX_WORD_CHARS, TEXT_FILE_NAME, EMPTY_TEXT, TOO_LONG_TEXT, LONG_WORD, NO_WORDS, PAGE_CHARS, BUSY, RESULT_CACHE_MS, CATEGORY_NAMES } from '../connector/tools/textChecks.js';
import { readForCompare } from '../versionCompare.js';

// A Supabase client over plain arrays. Every file download is counted in
// `downloads`, so a test can say the check read no file.
function fakeSupabase({ tables = {} } = {}) {
  const downloads = [];
  const chain = (table) => {
    let rows = [...(tables[table] ?? [])];
    let single = false;
    const q = {
      select() { return q; },
      eq(col, val) { rows = rows.filter((r) => r[col] === val); return q; },
      in(col, vals) { rows = rows.filter((r) => vals.includes(r[col])); return q; },
      order() { return q; }, limit() { return q; }, range() { return q; },
      maybeSingle() { single = true; return q; },
      then(ok, bad) { return Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null }).then(ok, bad); },
    };
    return q;
  };
  return {
    downloads,
    from: chain,
    storage: { from: () => ({ download: async (path) => { downloads.push(path); return { data: null, error: { message: 'Object not found' } }; } }) },
  };
}

// A draft with one of each of five slips.
const DRAFT = '# Concession Agreement\n\n## 1. Definitions\n\n1.1 "Term" means thirty (31) years from the Effective Date.\n\n1.2 "Concessionaire" means [●].\n\n## 2. Payment\n\n2.1 The Fee is [insert amount] and the Toll Notification applies, as set out in Schedule 9.\n\n## 4. Term\n\n4.1 This Agreement runs for the Term, subject to clause 17.3.';

function tools(extra = {}, fake = {}) {
  const supabase = fakeSupabase(fake);
  const list = createHubTools({ supabase, voyageKey: 'v', log: () => {}, modules: [textChecks], ...extra });
  const byName = Object.fromEntries(list.map((t) => [t.name, t]));
  return { supabase, list, byName, run: (name, input) => byName[name].run(input, { userId: 'u1', scope: 'hub:read' }) };
}

test('check_text registers from connector/tools/textChecks.js after the built-in eight, last in the directory, read-only in shape, and says what it is for', async () => {
  const modules = await loadToolModules();
  assert.ok(modules.some((m) => m.file === 'textChecks.js'));
  const { list } = tools({ modules });
  const names = list.map((t) => t.name);
  assert.deepEqual(names.slice(0, BUILT_IN_TOOL_NAMES.length), [...BUILT_IN_TOOL_NAMES]);
  assert.ok(names.includes('check_text'));
  assert.ok(!names.includes('compare_text_with_version'), 'the comparison against a stored version went with the connector\'s writing');
  assert.equal(new Set(names).size, names.length, 'no name twice');
  // File order: textChecks.js loads last, after standards.js, so check_text is the last tool.
  assert.equal(names.at(-1), 'check_text');
  const t = list.find((x) => x.name === 'check_text');
  assert.ok(t.title && t.description.length > 120, 'check_text tells a lawyer\'s Claude what it is for');
  assert.equal(t.write, undefined, 'check_text is not a write tool');
  assert.equal(t.annotations, READ_ONLY, 'check_text says it is read-only');
  assert.equal(t.annotations.readOnlyHint, true);
  assert.ok(t.inputSchema.text, 'check_text takes the text');
  assert.ok(t.inputSchema.from, 'check_text pages with from');
  assert.match(t.description, /nothing is saved/i, 'check_text says it saves nothing');
  assert.match(t.description, /300,000 characters/);
  assert.match(t.description, /same check the Hub runs on every saved version/, 'the same check as the stored one');
  assert.doesNotMatch(t.description, /save_note_to_project|save_draft_to_project|get_document_checks/, 'no filing or stored-check tools to point at');
  const { run } = tools();
  assert.match(await run('check_text', { text: 'A short note with nothing wrong in it.' }), /^Proof check of the text given/);
});

test('the constants the Hub\'s stored checks shared live here: the category names, a page of findings, the cache and busy sentences', () => {
  assert.deepEqual(Object.keys(CATEGORY_NAMES), ['placeholders', 'undefined_terms', 'unused_definitions', 'broken_references', 'number_words', 'numbering']);
  assert.equal(CATEGORY_NAMES.placeholders, 'blanks and placeholders');
  assert.equal(RESULT_CACHE_MS, 20 * 60 * 1000);
  assert.match(BUSY, /one on-demand read runs at a time[^\n]*Try again in a moment\.$/);
  assert.equal(PAGE_CHARS, 24_000);
  assert.ok(PAGE_CHARS < MAX_RESULT_CHARS, 'a page stops well under the wrapper\'s cap');
  const items = Array.from({ length: 10 }, (_, i) => `item ${i}`);
  assert.deepEqual(pageOf(items, 0, (it, n) => `${n}. ${it}`), { lines: items.map((it, i) => `${i + 1}. ${it}`), end: 10 });
  assert.deepEqual(pageOf(items, 8, (it) => it), { lines: ['item 8', 'item 9'], end: 10 });
  assert.deepEqual(pageOf(items, 10, (it) => it), { lines: [], end: 10 });
  // A page is full when the next item would take it over PAGE_CHARS; the first item always fits, however long.
  const halves = Array.from({ length: 3 }, () => 'x'.repeat(PAGE_CHARS / 2));
  assert.equal(pageOf(halves, 0, (it) => it).end, 1);
  assert.equal(pageOf(['y'.repeat(PAGE_CHARS * 2)], 0, (it) => it).end, 1);
});

test('check_text runs the proof check on the text: counts, every finding numbered with its clause, and the end of the list', async () => {
  const { run, supabase } = tools();
  const text = await run('check_text', { text: DRAFT });
  assert.match(text, /^Proof check of the text given \(\d{3} characters, 8 paragraphs\): checked now, without a model; nothing was saved\.\n5 findings: blanks and placeholders 2; terms used but not defined 0; definitions never used 1; cross-references to nothing 1; numbers whose words and figures disagree 1; gaps in numbering 0\.\n\nFindings 1–5 of 5:\n/);
  assert.match(text, /  1\. \[placeholders, medium\] Clause 1\.2: 1\.2 "Concessionaire" means \[●\]\. — A blank still to be filled in\./);
  assert.match(text, /  2\. \[placeholders, medium\] Clause 2\.1: [^\n]*\[insert amount\][^\n]* — A bracketed field still to be filled in\./);
  assert.match(text, /  3\. \[unused_definitions, low\] Clause 1\.2: [^\n]*“Concessionaire” is defined but not used anywhere else/);
  assert.match(text, /  4\. \[broken_references, high\] Clause 4\.1: [^\n]*Refers to Clause 17\.3, but this document has no Clause 17\.3\./);
  assert.match(text, /  5\. \[number_words, high\] Clause 1\.1: [^\n]*The words say 30 but the figure says 31\./);
  assert.match(text, /\n\n\[End of the findings\.\]$/);
  assert.doesNotMatch(text, /Open in Hub/, 'nothing in the Hub to open: the text is not filed');
  assert.deepEqual(supabase.downloads, [], 'no file is read');
  // Past the end.
  assert.equal(await run('check_text', { text: DRAFT, from: 5 }), `${text.split('\n')[0]}\nThere are 5 findings; there is nothing at from: 5.`);
  // A clean draft: the counts line and nothing else.
  const clean = await run('check_text', { text: '1. Term\n\n1.1 This Agreement runs for five (5) years.' });
  assert.match(clean, /^Proof check of the text given \(\d+ characters, 2 paragraphs\): checked now, without a model; nothing was saved\.\n0 findings: blanks and placeholders 0; [^\n]*gaps in numbering 0\.$/);
  // Markdown is read as the worker reads a saved .md: "#" headings are headings, not clauses.
  const read = await readText('# Heading\n\n1.1 A clause.');
  assert.equal(read.format, 'md');
  assert.deepEqual(read.blocks[0], { text: '# Heading', heading: { depth: 1, entry: 'Heading' } });
  assert.equal(TEXT_FILE_NAME, 'draft.md');
  assert.deepEqual(read.blocks, (await readForCompare(new TextEncoder().encode('# Heading\n\n1.1 A clause.'), TEXT_FILE_NAME)).blocks);
});

test('a long check is paged: every page fits under the cap uncut, numbering runs on, the last page says so, and what was not kept is counted', async () => {
  const filler = 'and the Concessionaire shall in each case give the Authority not less than thirty (30) days written notice of the amount payable together with such supporting documents as the Authority may reasonably require for the purpose of verifying it';
  const long = Array.from({ length: 300 }, (_, i) => `${i + 1}. The Project Company shall pay [insert amount ${i + 1}] to the Authority on the Payment Date ${filler}.`).join('\n\n');
  assert.ok(long.length < MAX_TEXT_CHARS);
  const { run } = tools();
  const pages = [];
  let from = 0;
  for (;;) {
    const page = await run('check_text', { text: long, from });
    pages.push(page);
    assert.ok(page.length <= PAGE_CHARS + 1000 && page.length <= MAX_RESULT_CHARS, `page of ${page.length} chars`);
    assert.doesNotMatch(page, /\[Cut here:/);
    assert.match(page, /^Proof check of the text given \([\d,]+ characters, 300 paragraphs\)/);
    assert.match(page, /\n300 findings: blanks and placeholders 300;/);
    assert.match(page, /\nNot listed \(the check keeps at most 100 findings in a category\): 200 more under blanks and placeholders\.\n/);
    const next = /call check_text again with the same text and from: (\d+)\.\]$/.exec(page);
    if (!next) { assert.match(page, /\[End of the findings\.\]$/); break; }
    assert.match(page, new RegExp(`Findings ${from + 1}–${next[1]} of 100:`));
    from = Number(next[1]);
  }
  assert.ok(pages.length >= 2, `${pages.length} pages`);
  const numbers = pages.flatMap((p) => [...p.matchAll(/^  (\d+)\. \[placeholders/gm)].map((m) => Number(m[1])));
  assert.deepEqual(numbers, Array.from({ length: 100 }, (_, i) => i + 1));
});

test('check_text refuses bad input with one sentence before reading anything', async () => {
  const { run } = tools();
  await assert.rejects(run('check_text', {}), new RegExp(`^Error: ${EMPTY_TEXT.replace(/[.()]/g, '\\$&')}$`));
  await assert.rejects(run('check_text', { text: '   \n ' }), new RegExp(EMPTY_TEXT.slice(0, 30)));
  await assert.rejects(run('check_text', { text: 42 }), new RegExp(EMPTY_TEXT.slice(0, 30)));
  await assert.rejects(run('check_text', { text: 'word '.repeat(MAX_TEXT_CHARS / 5) + 'x' }), new RegExp(`^Error: ${TOO_LONG_TEXT.replace(/[.()]/g, '\\$&')}$`));
  assert.match(TOO_LONG_TEXT, /300,000 characters/);
  // Exactly the cap is read, in well under a second.
  const started = Date.now();
  assert.match(await run('check_text', { text: 'word '.repeat(MAX_TEXT_CHARS / 5) }), /^Proof check of the text given \(300,000 characters, 1 paragraph\)/);
  assert.ok(Date.now() - started < 5000, 'a long text of words is quick');
  // One unbroken run longer than MAX_WORD_CHARS (the check's time is quadratic in it) is refused, not run.
  await assert.rejects(run('check_text', { text: `1.1 The key is ${'x'.repeat(MAX_WORD_CHARS + 1)} for the Term.` }), new RegExp(`^Error: ${LONG_WORD.replace(/[.()]/g, '\\$&')}$`));
  assert.match(LONG_WORD, /5,000 characters/);
  assert.match(await run('check_text', { text: `1.1 The key is ${'x'.repeat(MAX_WORD_CHARS)} for the Term.` }), /^Proof check of the text given/, 'a run of exactly the limit is read');
  await assert.rejects(readText(''), new RegExp(EMPTY_TEXT.slice(0, 30)));
  assert.equal(typeof NO_WORDS, 'string');
});

test('check_text with a documentTypeId (or a style sheet by name) also checks the wording against the firm\'s style sheet, its findings after the proof check\'s', async () => {
  const T = '56565656-5656-4565-8565-565656565656';
  const { run } = tools({}, { tables: { document_types: [{ id: T, name: 'Escrow Agreement' }] } });
  const text = '1. Fees\n\n1.1 The Company shall pay the fee within 30 days and shall organize the accounts (the "Escrow Account").';
  const plain = await run('check_text', { text });
  assert.doesNotMatch(plain, /Wording:/, 'without a type or sheet, the proof check alone');
  const out = await run('check_text', { text, documentTypeId: T });
  assert.match(out, /\nWording: 3 points to look at against the firm's style sheet \(1 defined term, 1 number or amount, 1 spelling\); none stops the draft being filed\. \(Style sheet: "escrow" on top of the firm-wide rules, for Escrow Agreement\.\)/);
  assert.match(out, /\[wording: spelling, low\][^\n]*British spelling: “organise”, not “organize”\./);
  assert.match(out, /\[wording: numbers and money in words and figures, low\][^\n]*thirty \(30\) days/);
  const byName = await run('check_text', { text, styleSheet: 'core' });
  assert.match(byName, /Style sheet: the firm-wide rules\./);
  await assert.rejects(run('check_text', { text, styleSheet: 'nonsense' }), /There is no style sheet called "nonsense"/);
  await assert.rejects(run('check_text', { text, documentTypeId: 'not-a-uuid' }), /documentTypeId must be a document type id/);
});
