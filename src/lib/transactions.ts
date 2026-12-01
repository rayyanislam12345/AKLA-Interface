// The Transactions Hub's pure helpers: the sheet's status words, the date
// stamps in the sheet's own format, what counts as stale or moved today, the
// plain-words line a Hub edit leaves in the row's comments, and the two
// groupings of the page. No imports, so tests/transactions.test.js runs them
// in node exactly as the browser does.

export const TRANSACTION_STATUSES = [
  "Not Started",
  "In Progress",
  "With Boss",
  "With Client",
  "With Counterparty",
  "With Client And AKLA",
  "On Hold",
  "Closed",
] as const;
export type TransactionStatus = (typeof TRANSACTION_STATUSES)[number];

export const UPDATE_SOURCES = ["load", "hub", "excel", "agenda", "email", "whatsapp"] as const;
export type UpdateSource = (typeof UPDATE_SOURCES)[number];

// A line the Hub wrote from somewhere other than a person typing here.
export const AUTO_SOURCES: readonly string[] = ["agenda", "excel", "email", "whatsapp"];

export const DEFAULT_STALE_AFTER_DAYS = 10;

export interface TransactionRowLike {
  id: string;
  sort_order: number;
  client: string;
  project: string;
  deliverable: string;
  team: string[] | null;
  currently_with: string | null;
  status: string;
  latest_update: string | null;
  latest_update_at: string | null;
  created_at?: string;
}

/** Closed is done; On Hold is parked. Neither is waiting on anyone. */
export function isOpenStatus(status: string | null | undefined): boolean {
  return status !== "Closed" && status !== "On Hold";
}

// The firm works on Karachi time whatever the browser says, so "today" and
// the stamps on the sheet come from that zone.
const ZONE = "Asia/Karachi";

interface ZonedParts {
  year: string;
  month: string; // "10"
  day: string; // "28"
  hour: string;
  minute: string;
}

function zonedParts(at: Date): ZonedParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute") };
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function toDate(at: Date | string): Date | null {
  const d = at instanceof Date ? at : new Date(at);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** YYYY-MM-DD on Karachi's calendar. */
export function karachiDateKey(at: Date | string): string {
  const d = toDate(at);
  if (!d) return "";
  const p = zonedParts(d);
  return `${p.year}-${p.month}-${p.day}`;
}

/** "09:14", the Karachi clock time of a stamp. */
export function zonedTime(at: Date | string): string {
  const d = toDate(at);
  if (!d) return "";
  const p = zonedParts(d);
  return `${p.hour}:${p.minute}`;
}

/** "Oct 28", for the table. */
export function formatShortDate(at: Date | string): string {
  const d = toDate(at);
  if (!d) return "";
  const p = zonedParts(d);
  return `${MONTHS_SHORT[Number(p.month) - 1]} ${Number(p.day)}`;
}

/** "October 28, 2026", for headers and the history. */
export function formatLongDate(at: Date | string): string {
  const d = toDate(at);
  if (!d) return "";
  const p = zonedParts(d);
  return `${MONTHS_LONG[Number(p.month) - 1]} ${Number(p.day)}, ${p.year}`;
}

function bracket(at: Date, author: string | null | undefined): string {
  const p = zonedParts(at);
  const time = `${p.hour}:${p.minute}`;
  return author ? `[${time} · ${author}]` : `[${time}]`;
}

/** "Oct 28 [09:14 · Usama]", the sheet's own stamp, short for the table. */
export function formatUpdateStamp(at: Date | string, author?: string | null): string {
  const d = toDate(at);
  if (!d) return "";
  return `${formatShortDate(d)} ${bracket(d, author)}`;
}

/** "October 28, 2026 [09:14 · Usama]", for the full history. */
export function formatUpdateStampLong(at: Date | string, author?: string | null): string {
  const d = toDate(at);
  if (!d) return "";
  return `${formatLongDate(d)} ${bracket(d, author)}`;
}

/** Whole Karachi calendar days from `since` to `now`; 0 on the same day. */
export function daysSince(since: Date | string, now: Date = new Date()): number {
  const a = karachiDateKey(since);
  const b = karachiDateKey(now);
  if (!a || !b) return 0;
  const toUtc = (key: string) => {
    const [y, m, d] = key.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}

export function isMovedToday(row: Pick<TransactionRowLike, "latest_update_at">, now: Date = new Date()): boolean {
  return !!row.latest_update_at && karachiDateKey(row.latest_update_at) === karachiDateKey(now);
}

/** Days a row has sat without a line; a row never updated counts from its creation. */
export function idleDays(row: Pick<TransactionRowLike, "latest_update_at" | "created_at">, now: Date = new Date()): number {
  const since = row.latest_update_at ?? row.created_at;
  return since ? daysSince(since, now) : 0;
}

/** Open (not Closed, not On Hold) and quiet for longer than the firm allows. */
export function isStale(
  row: Pick<TransactionRowLike, "status" | "latest_update_at" | "created_at">,
  staleAfterDays: number = DEFAULT_STALE_AFTER_DAYS,
  now: Date = new Date(),
): boolean {
  return isOpenStatus(row.status) && idleDays(row, now) > staleAfterDays;
}

export const FIELD_LABELS: Record<string, string> = {
  status: "Status",
  currently_with: "Currently with",
  team: "Team",
  deliverable: "Deliverable",
  client: "Client",
  project: "Project",
};

function asText(value: unknown): string {
  if (Array.isArray(value)) return value.map(String).filter(Boolean).join(", ");
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

/**
 * One plain-words line for a field edit, as a person would have typed it in
 * the sheet's comments cell: "Status: With Boss → With Client",
 * "Currently with: Boss" (nothing before), "Team: cleared".
 */
export function changeLine(field: string, before: unknown, after: unknown): string {
  const label = FIELD_LABELS[field] ?? field;
  const was = asText(before);
  const now = asText(after);
  if (!now) return `${label}: cleared`;
  if (!was) return `${label}: ${now}`;
  return `${label}: ${was} → ${now}`;
}

/** The lines for every field that changed, joined for a single update line; "" when nothing did. */
export function changeLines(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  fields: string[] = Object.keys(FIELD_LABELS),
): string {
  return fields
    .filter((f) => f in after && asText(before[f]) !== asText(after[f]))
    .map((f) => changeLine(f, before[f], after[f]))
    .join("; ");
}

export interface RowGroup<R> {
  key: string;
  heading: string;
  rows: R[];
}

/** Client · Project groups in the sheet's order (first row's sort_order decides). */
export function groupByProject<R extends TransactionRowLike>(rows: R[]): RowGroup<R>[] {
  const groups = new Map<string, RowGroup<R>>();
  for (const row of [...rows].sort((a, b) => a.sort_order - b.sort_order)) {
    const key = `${row.client.trim().toLowerCase()}|${row.project.trim().toLowerCase()}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, heading: `${row.client} · ${row.project}`, rows: [] };
      groups.set(key, g);
    }
    g.rows.push(row);
  }
  return [...groups.values()];
}

export const UNASSIGNED = "Unassigned";

/** One group per team member, a row under each of its members; Unassigned last. */
export function groupByPerson<R extends TransactionRowLike>(rows: R[]): RowGroup<R>[] {
  const groups = new Map<string, RowGroup<R>>();
  const add = (name: string, row: R) => {
    let g = groups.get(name);
    if (!g) {
      g = { key: name, heading: name, rows: [] };
      groups.set(name, g);
    }
    g.rows.push(row);
  };
  for (const row of [...rows].sort((a, b) => a.sort_order - b.sort_order)) {
    const names = (row.team ?? []).map((n) => n.trim()).filter(Boolean);
    if (!names.length) add(UNASSIGNED, row);
    for (const n of new Set(names)) add(n, row);
  }
  return [...groups.values()].sort((a, b) => {
    if (a.key === UNASSIGNED) return 1;
    if (b.key === UNASSIGNED) return -1;
    return a.heading.localeCompare(b.heading);
  });
}

/** Case-insensitive match over everything a person might remember of a row. */
export function rowMatches(row: TransactionRowLike, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [row.client, row.project, row.deliverable, (row.team ?? []).join(", "), row.currently_with, row.latest_update]
    .filter(Boolean)
    .some((field) => field!.toLowerCase().includes(q));
}

/** Reads the first present text under any of `keys` from a loose JSON object. */
export function pickText(obj: unknown, ...keys: string[]): string {
  if (!obj || typeof obj !== "object") return "";
  const o = obj as Record<string, unknown>;
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number") return String(v);
  }
  return "";
}

/** A team cell from JSON: an array of names, or one comma-separated string. */
export function pickTeam(obj: unknown, ...keys: string[]): string[] {
  if (!obj || typeof obj !== "object") return [];
  const o = obj as Record<string, unknown>;
  for (const k of keys) {
    const v = o[k];
    if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
    if (typeof v === "string" && v.trim()) return v.split(/[,;/]/).map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

/**
 * What a tray item holds, read once and defensively: the intake writes the
 * parsed block, the sheet's two cell values or the unreadable file under
 * whichever keys it has, and a missing key must never blank the page.
 */
export interface TrayItemView {
  /** Why Claude left this to a person (the Needs a look helper, or the agenda sorting), and when it looked. */
  claudeNote: string;
  claudeLookedAt: string;
  person: string;
  personId: string | null;
  transaction: string;
  deliverable: string;
  scope: string;
  file: string;
  date: string;
  field: string;
  sheetValue: string;
  hubValue: string;
  beforeValue: string;
  rowId: string;
  hours: string;
  error: string;
  guessRowId: string;
  guessNewRow: { client: string; project: string; deliverable: string; team: string[] } | null;
  confidence: string;
  // Documents, proposed projects and emails.
  /** A document's standard title, as the Filer worded it. */
  title: string;
  /** A proposed project's name, as it was seen. */
  name: string;
  code: string;
  /** The WhatsApp group, or the mailbox for an email. */
  chat: string;
  via: string;
  webUrl: string;
  /** What an email asks for; `scope` holds its gist. */
  ask: string;
  proposedStatus: string;
  /** The project the item already belongs to, when it has one. */
  matterId: string;
  /** The project an undone filing was taken off. */
  wasMatterId: string;
  /** What a line added from an email is marked with: the message's key, else its id. */
  messageRef: string;
  /** How many times a proposed project's name has been seen. */
  count: number;
  /** Where it was seen, newest first. */
  seen: { where: string; person: string; date: string }[];
  /** False when the agenda named a transaction the Hub did not know; null when the item does not say. */
  transactionKnown: boolean | null;
  guessMatterId: string;
  guessDocumentId: string;
  guessDocumentTitle: string;
  guessRowDeliverable: string;
  guessNewProject: { name: string; client: string; code: string } | null;
  /** Existing projects the proposed one may be. */
  near: { matterId: string; name: string }[];
}

function pickObject(obj: unknown, key: string): Record<string, unknown> | null {
  if (!obj || typeof obj !== "object") return null;
  const v = (obj as Record<string, unknown>)[key];
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function pickList(obj: unknown, key: string): unknown[] {
  if (!obj || typeof obj !== "object") return [];
  const v = (obj as Record<string, unknown>)[key];
  return Array.isArray(v) ? v : [];
}

export function readTrayItem(item: { payload: unknown; guess?: unknown; kind?: string | null }): TrayItemView {
  const p = item.payload;
  const g = item.guess;
  const newRow = g && typeof g === "object" && (g as Record<string, unknown>).new_row;
  const personId = pickText(p, "person_id", "author_id");
  const newProject = pickObject(g, "new_project");
  const seen = pickList(p, "seen")
    .map((s) => ({ where: pickText(s, "where", "file", "subject"), person: pickText(s, "person"), date: pickText(s, "date") }))
    .filter((s) => s.where || s.person || s.date)
    .sort((a, b) => b.date.localeCompare(a.date));
  const known = p && typeof p === "object" ? (p as Record<string, unknown>).transaction_known : undefined;
  const count = Number(pickText(p, "count"));
  // A proposed project's `name` is the project, not a person: whoever mentioned it last is.
  const proposal = item.kind === "new_project";
  return {
    person: proposal ? seen[0]?.person ?? "" : pickText(p, "person", "person_name", "author", "name"),
    personId: personId || null,
    transaction: pickText(p, "transaction", "project", "matter"),
    deliverable: pickText(p, "deliverable", "complete_deliverable", "title"),
    scope: pickText(p, "scope", "scope_of_task", "text", "body", "narrative"),
    file: pickText(p, "file", "file_name", "agenda_file", "source_ref", "source"),
    date: pickText(p, "date", "agenda_date", "work_date", "at"),
    field: pickText(p, "field", "column"),
    sheetValue: pickText(p, "sheet", "sheet_value", "excel", "excel_value"),
    hubValue: pickText(p, "hub", "hub_value"),
    beforeValue: pickText(p, "before", "before_value", "previous", "snapshot"),
    rowId: pickText(p, "row_id") || pickText(g, "row_id"),
    hours: pickText(p, "hours"),
    error: pickText(p, "error", "reason", "message"),
    guessRowId: pickText(g, "row_id"),
    guessNewRow: newRow
      ? {
          client: pickText(newRow, "client"),
          project: pickText(newRow, "project", "transaction"),
          deliverable: pickText(newRow, "deliverable"),
          team: pickTeam(newRow, "team"),
        }
      : null,
    confidence: pickText(g, "confidence"),
    title: pickText(p, "title"),
    name: pickText(p, "name"),
    code: pickText(p, "code"),
    chat: pickText(p, "chat"),
    via: pickText(p, "via"),
    webUrl: pickText(p, "web_url"),
    ask: pickText(p, "ask"),
    proposedStatus: pickText(p, "status"),
    matterId: pickText(p, "matter_id"),
    wasMatterId: pickText(p, "was_matter_id"),
    messageRef: pickText(p, "message_key", "message_id"),
    count: Number.isFinite(count) && count > 0 ? count : seen.length,
    seen,
    transactionKnown: typeof known === "boolean" ? known : null,
    guessMatterId: pickText(g, "matter_id"),
    guessDocumentId: pickText(g, "document_id"),
    guessDocumentTitle: pickText(g, "document_title"),
    guessRowDeliverable: pickText(g, "row_deliverable"),
    guessNewProject: newProject
      ? { name: pickText(newProject, "name"), client: pickText(newProject, "client"), code: pickText(newProject, "code") }
      : null,
    near: pickList(g, "near")
      .map((n) => ({ matterId: pickText(n, "matter_id"), name: pickText(n, "name") }))
      .filter((n) => n.matterId),
    claudeNote: pickText(pickObject(p, "helper"), "why") || pickText(pickObject(p, "ai"), "why"),
    claudeLookedAt: pickText(pickObject(p, "helper"), "looked_at"),
  };
}

// ---- the timeline and the compact table

export interface ChangePart {
  field: string;
  label: string;
  was: string;
  now: string;
}

const LABEL_TO_FIELD = Object.fromEntries(Object.entries(FIELD_LABELS).map(([f, l]) => [l.toLowerCase(), f]));

/**
 * The parts of a line changeLines() wrote ("Status: With Boss → With Client;
 * Currently with: Umer"), or null when the line is a note a person typed.
 * Every piece must start with a field label, so a note that happens to
 * mention "Status:" mid-sentence stays a note.
 */
export function parseChangeLine(body: string | null | undefined): ChangePart[] | null {
  if (!body) return null;
  const pieces = body.split(/;\s+/).map((p) => p.trim()).filter(Boolean);
  if (!pieces.length) return null;
  const parts: ChangePart[] = [];
  for (const piece of pieces) {
    const m = piece.match(/^([A-Za-z ]+?):\s(.*)$/);
    if (!m) return null;
    const field = LABEL_TO_FIELD[m[1].trim().toLowerCase()];
    if (!field) return null;
    const rest = m[2].trim();
    if (rest === "cleared") parts.push({ field, label: m[1].trim(), was: "", now: "" });
    else {
      const arrow = rest.indexOf(" → ");
      if (arrow === -1) parts.push({ field, label: m[1].trim(), was: "", now: rest });
      else parts.push({ field, label: m[1].trim(), was: rest.slice(0, arrow), now: rest.slice(arrow + 3) });
    }
  }
  return parts;
}

export interface DayGroup<U> {
  key: string;
  label: string;
  items: U[];
}

/** Updates bucketed by Karachi day, in the order given (newest first from the query). */
export function groupByDay<U extends { at: string }>(updates: U[]): DayGroup<U>[] {
  const groups: DayGroup<U>[] = [];
  for (const u of updates) {
    const key = karachiDateKey(u.at);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(u);
    else groups.push({ key, label: formatLongDate(u.at), items: [u] });
  }
  return groups;
}

/**
 * One entry for a line written on several rows at once (the same words, by
 * the same person, in the same minute), with the rows it was written on; a
 * project's timeline then reads once what the sheet repeats per deliverable.
 */
export function mergeSameLines<U extends { at: string; author: string | null; body: string; source: string }>(
  items: U[],
  rowName: (item: U) => string,
): { item: U; rows: string[] }[] {
  const out: { item: U; rows: string[] }[] = [];
  const seen = new Map<string, { item: U; rows: string[] }>();
  for (const item of items) {
    const key = [karachiDateKey(item.at), zonedTime(item.at), item.author ?? "", item.source, item.body.trim()].join("\u0001");
    const name = rowName(item);
    const hit = seen.get(key);
    if (hit) {
      if (name && !hit.rows.includes(name)) hit.rows.push(name);
      continue;
    }
    const entry = { item, rows: name ? [name] : [] };
    seen.set(key, entry);
    out.push(entry);
  }
  return out;
}

// ---- the deliverable page: a timeline that stays readable at 150+ updates (audit, 30 Nov 2026)

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The Monday of the week a Karachi date key ("2026-11-30") falls in, as a date key. */
export function weekStartKey(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  const back = (day.getUTCDay() + 6) % 7; // Monday = 0
  day.setUTCDate(day.getUTCDate() - back);
  return day.toISOString().slice(0, 10);
}

/** "23 to 29 Nov", or "30 Nov to 6 Dec" across a month end. */
export function weekLabel(startKey: string): string {
  const [y, m, d] = startKey.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, d));
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  const sameMonth = start.getUTCMonth() === end.getUTCMonth();
  const left = sameMonth ? `${start.getUTCDate()}` : `${start.getUTCDate()} ${MONTHS[start.getUTCMonth()]}`;
  return `${left} to ${end.getUTCDate()} ${MONTHS[end.getUTCMonth()]}`;
}

const SOURCE_WORDS: Record<string, [string, string]> = {
  email: ["email", "emails"],
  agenda: ["from an agenda", "from agendas"],
  whatsapp: ["WhatsApp", "WhatsApp"],
  hub: ["typed", "typed"],
  excel: ["from the sheet", "from the sheet"],
};

/** "58 emails, 3 from agendas, 1 WhatsApp": what a folded week holds, largest first. */
export function sourceMix(updates: { source: string }[]): string {
  const counts = new Map<string, number>();
  for (const u of updates) counts.set(u.source, (counts.get(u.source) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([source, n]) => `${n} ${(SOURCE_WORDS[source] ?? [source, source])[n === 1 ? 0 : 1]}`)
    .join(", ");
}

export interface WeekGroup<U> {
  key: string;
  label: string;
  updates: U[];
  days: DayGroup<U>[];
}

/**
 * A row's updates as weeks, newest first, each week's days inside it. Lines brought over from
 * the old Excel ("load") are returned apart, so the page can fold them into one line at the bottom.
 */
export function groupByWeek<U extends { at: string; source: string }>(updates: U[]): { weeks: WeekGroup<U>[]; oldSheet: U[] } {
  const live = updates.filter((u) => u.source !== "load");
  const byWeek = new Map<string, U[]>();
  for (const u of live) {
    const key = weekStartKey(karachiDateKey(u.at));
    const hit = byWeek.get(key);
    if (hit) hit.push(u);
    else byWeek.set(key, [u]);
  }
  const weeks = [...byWeek.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([key, list]) => ({ key, label: weekLabel(key), updates: list, days: groupByDay(list) }));
  return { weeks, oldSheet: updates.filter((u) => u.source === "load") };
}

const DAY_DELIVERABLE = / ?Day deliverable: ?/i;

/**
 * An agenda line at rest: its "Day deliverable" when it has one (the short, new part), with the long
 * scope sentence kept for the click. A line that is only "Day deliverable: X" reads as X.
 */
export function splitDayDeliverable(body: string | null | undefined): { short: string; rest: string } {
  const text = (body ?? "").trim();
  const at = text.search(DAY_DELIVERABLE);
  if (at === -1) return { short: text, rest: "" };
  const day = text.slice(at).replace(DAY_DELIVERABLE, "").trim();
  const scope = text.slice(0, at).trim();
  return day ? { short: day, rest: scope } : { short: scope, rest: "" };
}

/** The small mark beside a timeline line, and the words behind it. */
export function sourceMark(source: string | null | undefined): { mark: string; words: string } {
  switch (source) {
    case "email":
      return { mark: "email", words: "by email" };
    case "whatsapp":
      return { mark: "WhatsApp", words: "by WhatsApp" };
    case "agenda":
      return { mark: "agenda", words: "from a daily agenda" };
    case "excel":
    case "load":
      return { mark: "sheet", words: "from the old sheet" };
    default:
      return { mark: "typed", words: "typed in the Hub" };
  }
}

// ---- the Overview and the project page (redesign, 30 Nov 2026)

/** Days without an update after which a deliverable held by the firm counts as gone quiet. */
export const QUIET_DAYS = 30;
/** A project with no update for this long is folded away on the Overview. */
export const RECENT_PROJECT_DAYS = 14;

/** Held by the firm itself: not with the client, the other side, on hold or closed. */
export function isWithFirm(status: string | null | undefined): boolean {
  return status === "In Progress" || status === "With Boss" || status === "Not Started" || status === "With Client And AKLA";
}

export function isGoneQuiet(row: Pick<TransactionRowLike, "status" | "latest_update_at" | "created_at">, now: Date = new Date()): boolean {
  return isWithFirm(row.status) && idleDays(row, now) >= QUIET_DAYS;
}

export interface ProjectSummary<R> {
  key: string;
  /** The Hub project, when the rows have one. */
  matterId: string | null;
  name: string;
  client: string;
  rows: R[];
  withBoss: number;
  lastUpdateAt: string | null;
}

/** One entry per project, most recently updated first. Closed deliverables are left out. */
export function summariseProjects<R extends TransactionRowLike & { matter_id?: string | null }>(rows: R[]): ProjectSummary<R>[] {
  const byKey = new Map<string, ProjectSummary<R>>();
  for (const r of rows) {
    if (r.status === "Closed") continue;
    const key = r.matter_id || `${r.client}|${r.project}`;
    let hit = byKey.get(key);
    if (!hit) {
      hit = { key, matterId: r.matter_id ?? null, name: r.project || r.client || "No project", client: r.client || "", rows: [], withBoss: 0, lastUpdateAt: null };
      byKey.set(key, hit);
    }
    hit.rows.push(r);
    if (r.status === "With Boss") hit.withBoss += 1;
    if (r.latest_update_at && (!hit.lastUpdateAt || r.latest_update_at > hit.lastUpdateAt)) hit.lastUpdateAt = r.latest_update_at;
  }
  return [...byKey.values()].sort((a, b) => (b.lastUpdateAt ?? "").localeCompare(a.lastUpdateAt ?? ""));
}

/** "today", "26 Nov", or "quiet 42 days" for a deliverable the firm holds that has gone quiet. */
export function lastUpdateWords(row: Pick<TransactionRowLike, "status" | "latest_update_at" | "created_at">, now: Date = new Date()): { text: string; quiet: boolean } {
  if (isGoneQuiet(row, now)) return { text: `quiet ${idleDays(row, now)} days`, quiet: true };
  if (!row.latest_update_at) return { text: "no update yet", quiet: false };
  return { text: isMovedToday(row, now) ? "today" : formatShortDate(row.latest_update_at), quiet: false };
}

// ---- Needs a look, by project (redesign, 1 Dec 2026)

export const TRAY_NEW_PROJECTS = "new-projects";
export const TRAY_NO_PROJECT = "no-project";

export interface TrayProjectGroup<T> {
  kind: string;
  heading: string;
  items: T[];
}

/**
 * Open questions grouped by the project they are about, so whoever knows a project clears its
 * questions in one sitting: projects the Hub does not have first, then the projects with the most
 * waiting, then what names no project. `nameOf` gives a project's name from its id.
 */
export function groupTrayByProject<T extends { kind: string; payload: unknown; guess?: unknown }>(
  items: T[],
  nameOf: (matterId: string) => string | undefined,
): TrayProjectGroup<T>[] {
  const groups = new Map<string, TrayProjectGroup<T>>();
  const put = (kind: string, heading: string, item: T) => {
    const hit = groups.get(kind);
    if (hit) hit.items.push(item);
    else groups.set(kind, { kind, heading, items: [item] });
  };
  for (const item of items) {
    if (item.kind === "new_project") {
      put(TRAY_NEW_PROJECTS, "Projects the Hub doesn't have", item);
      continue;
    }
    const v = readTrayItem(item);
    const matterId = v.matterId || v.guessMatterId || v.wasMatterId;
    const name = matterId ? nameOf(matterId) : undefined;
    if (matterId && name) put(matterId, name, item);
    else put(TRAY_NO_PROJECT, v.transaction ? `${v.transaction} (no Hub project yet)` : "No project named", item);
  }
  const rank = (g: TrayProjectGroup<T>) => (g.kind === TRAY_NEW_PROJECTS ? 0 : g.kind === TRAY_NO_PROJECT ? 2 : 1);
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || b.items.length - a.items.length || a.heading.localeCompare(b.heading));
}

// ---- My work (redesign, 1 Dec 2026)

const sameWords = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Whether free text such as "Usama", "Usama Siddiqui" or "Usama / Boss" names this person. */
export function namesPerson(text: string | null | undefined, fullName: string): boolean {
  const person = fullName.trim().toLowerCase();
  if (!text || !person) return false;
  const first = person.split(/\s+/)[0];
  return text
    .toLowerCase()
    .split(/[,;/&]|\band\b/)
    .map((part) => part.trim())
    .some((part) => part === person || part === first || (part.startsWith(first + " ") && person.startsWith(part)));
}

/**
 * A person's open deliverables in two lists: those the sheet says are with them now, and those they are
 * on the team of but someone else holds. Newest update first in each.
 */
export function myWork<R extends TransactionRowLike>(rows: R[], fullName: string): { withMe: R[]; withOthers: R[] } {
  const open = rows.filter((r) => r.status !== "Closed");
  const byUpdate = (a: R, b: R) => (b.latest_update_at ?? "").localeCompare(a.latest_update_at ?? "");
  const withMe = open.filter((r) => namesPerson(r.currently_with, fullName)).sort(byUpdate);
  const mine = new Set(withMe);
  const withOthers = open.filter((r) => !mine.has(r) && (r.team ?? []).some((t) => sameWords(t ?? "", fullName) || namesPerson(t, fullName))).sort(byUpdate);
  return { withMe, withOthers };
}

/** Everyone named on a team, for the "someone else" list. */
export function teamNames(rows: TransactionRowLike[]): string[] {
  return [...new Set(rows.flatMap((r) => (r.team ?? []).map((t) => (t ?? "").trim()).filter(Boolean)))].sort((a, b) => a.localeCompare(b));
}
