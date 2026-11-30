import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadState } from "@/components/LoadState";
import { TransactionRowSheet } from "@/components/TransactionRowSheet";
import { supabase } from "@/integrations/supabase/client";
import { useTransactionRows, useTransactionUpdates, type TransactionUpdate } from "@/hooks/useTransactions";
import { useUndoIntakeAction } from "@/hooks/useIntake";
import { cn } from "@/lib/utils";
import {
  formatLongDate,
  formatShortDate,
  groupByWeek,
  idleDays,
  isMovedToday,
  sourceMark,
  sourceMix,
  splitDayDeliverable,
  zonedTime,
  type WeekGroup,
} from "@/lib/transactions";

/** A day shows this many lines at rest; the rest are behind "N more". */
const DAY_LINES = 4;

interface FiledDocument {
  id: string;
  title: string | null;
  filed_name: string | null;
  doc_status: string | null;
  version_number: number | null;
  matter_id: string | null;
  matter_document_id: string | null;
  document_version_id: string | null;
  sender: string | null;
  source: string | null;
  sent_at: string | null;
}

/** The documents the Hub filed for this deliverable, newest first, one line per document (its latest version). */
function useDeliverableDocuments(rowId: string | undefined) {
  return useQuery({
    queryKey: ["deliverable-documents", rowId],
    enabled: !!rowId,
    queryFn: async (): Promise<FiledDocument[]> => {
      const { data, error } = await supabase
        .from("intake_documents")
        .select("id, title, filed_name, doc_status, version_number, matter_id, matter_document_id, document_version_id, sender, source, sent_at")
        .eq("row_id", rowId!)
        .eq("outcome", "filed")
        .order("sent_at", { ascending: false });
      if (error) throw error;
      const latest = new Map<string, FiledDocument>();
      for (const d of (data ?? []) as FiledDocument[]) {
        const key = d.matter_document_id ?? d.id;
        if (!latest.has(key)) latest.set(key, d);
      }
      return [...latest.values()];
    },
  });
}

/** Which of this deliverable's lines the Hub added on its own, and the entry to undo each by. */
function useLineActions(rowId: string | undefined) {
  return useQuery({
    queryKey: ["deliverable-line-actions", rowId],
    enabled: !!rowId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("intake_actions")
        .select("id, kind, update_id, undone_at")
        .eq("row_id", rowId!)
        .not("update_id", "is", null);
      if (error) throw error;
      return new Map((data ?? []).filter((a) => !a.undone_at).map((a) => [a.update_id as string, { id: a.id, kind: a.kind }]));
    },
  });
}

function SourceMark({ source }: { source: string }) {
  const { mark, words } = sourceMark(source);
  return (
    <span title={words} className="mr-2 inline-block shrink-0 rounded border px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
      {mark}
    </span>
  );
}

function Line({ update, action }: { update: TransactionUpdate; action?: { id: string; kind: string } }) {
  const [open, setOpen] = useState(false);
  const undo = useUndoIntakeAction();
  const { short, rest } = update.source === "agenda" ? splitDayDeliverable(update.body) : { short: update.body ?? "", rest: "" };
  const who = update.author?.trim();
  return (
    <li className="py-1">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-baseline text-left">
        <SourceMark source={update.source} />
        <span className="mr-2 shrink-0 text-xs tabular-nums text-muted-foreground">{zonedTime(update.at)}</span>
        <span className={cn("min-w-0 flex-1 text-sm", !open && "truncate")}>
          {who && <span className="text-muted-foreground">{who}: </span>}
          {short}
        </span>
      </button>
      {open && (
        <div className="ml-6 mt-1 space-y-1 text-sm">
          {rest && <p className="max-w-prose whitespace-pre-wrap break-words text-muted-foreground">{rest}</p>}
          <p className="text-xs text-muted-foreground">
            {[who ? `From ${who}` : "", sourceMark(update.source).words, `${formatShortDate(update.at)}, ${zonedTime(update.at)}`].filter(Boolean).join(" · ")}
            {action && (
              <>
                {" · "}
                <button
                  type="button"
                  className="underline underline-offset-2 hover:text-foreground"
                  disabled={undo.isPending}
                  title="Takes this update off the deliverable."
                  onClick={() => undo.mutate(action)}
                >
                  Undo
                </button>
              </>
            )}
          </p>
        </div>
      )}
    </li>
  );
}

function Week({ week, startOpen, actions }: { week: WeekGroup<TransactionUpdate>; startOpen: boolean; actions: Map<string, { id: string; kind: string }> }) {
  const [open, setOpen] = useState(startOpen);
  const [allDays, setAllDays] = useState<Set<string>>(new Set());
  return (
    <div className="border-b last:border-b-0">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center gap-2 py-2 text-left text-sm hover:bg-muted/40">
        {open ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
        <span className="font-medium">{week.label}</span>
        <span className="text-muted-foreground">
          · {week.updates.length} {week.updates.length === 1 ? "update" : "updates"}
        </span>
        {!open && <span className="ml-auto hidden truncate pl-3 text-xs text-muted-foreground sm:block">{sourceMix(week.updates)}</span>}
      </button>
      {open && (
        <div className="space-y-2 pb-3 pl-6">
          {week.days.map((day) => {
            const showAll = allDays.has(day.key) || day.items.length <= DAY_LINES + 1;
            const shown = showAll ? day.items : day.items.slice(0, DAY_LINES);
            return (
              <div key={day.key}>
                <p className="text-xs font-medium text-muted-foreground">{formatLongDate(day.items[0].at)}</p>
                <ul>
                  {shown.map((u) => (
                    <Line key={u.id} update={u} action={actions.get(u.id)} />
                  ))}
                </ul>
                {!showAll && (
                  <button type="button" className="ml-6 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setAllDays((s) => new Set(s).add(day.key))}>
                    {day.items.length - DAY_LINES} more
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * One deliverable on its own page: where it stands, the documents filed for it, and its history a week
 * to a line, so a deliverable with 150 updates still reads in one screen. Each update opens on a click.
 */
export default function TransactionDeliverablePage() {
  const { rowId } = useParams<{ rowId: string }>();
  const rows = useTransactionRows();
  const row = useMemo(() => (rows.data ?? []).find((r) => r.id === rowId) ?? null, [rows.data, rowId]);
  const updates = useTransactionUpdates(rowId);
  const documents = useDeliverableDocuments(rowId);
  const lineActions = useLineActions(rowId);
  const [changing, setChanging] = useState(false);
  const [oldOpen, setOldOpen] = useState(false);

  const { weeks, oldSheet } = useMemo(() => groupByWeek(updates.data ?? []), [updates.data]);
  const newest = (updates.data ?? [])[0];
  const actions = lineActions.data ?? new Map<string, { id: string; kind: string }>();

  const holder = row?.currently_with && row.currently_with !== "-" ? row.currently_with : "";
  const status = row && row.status !== "In Progress" ? row.status : "";
  const moved = row ? (isMovedToday(row) ? "updated today" : row.latest_update_at ? `last update ${formatShortDate(row.latest_update_at)}` : "no update yet") : "";
  const quiet = row ? idleDays(row) : 0;
  const team = (row?.team ?? []).filter(Boolean);
  const total = (updates.data ?? []).length;

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <Link to={row?.matter_id ? `/transactions/p/${row.matter_id}` : "/transactions"} className="text-sm text-muted-foreground underline-offset-2 hover:underline">
        ‹ {row?.matter_id ? row.project || "Project" : "Overview"}
      </Link>
      <LoadState isLoading={rows.isLoading} error={rows.error} onRetry={() => rows.refetch()} what="this deliverable">
        {!row ? (
          <p className="text-sm text-muted-foreground">This deliverable is no longer on the list. It may have been closed or merged into another.</p>
        ) : (
          <>
            <header className="space-y-1">
              <h1 className="break-words text-xl font-semibold leading-snug">{row.deliverable}</h1>
              <p className="text-sm text-muted-foreground">
                {[row.project, row.client].filter(Boolean).join(" · ")}
              </p>
              <p className="text-sm">
                {[holder ? `With ${holder}` : "No one named yet", status, quiet >= 14 ? `quiet ${quiet} days` : moved].filter(Boolean).join(" · ")}
              </p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
                {team.length > 0 && <span className="text-xs text-muted-foreground">Team: {team.join(", ")}</span>}
                <Button size="sm" variant="outline" className="h-7" onClick={() => setChanging(true)}>
                  Add update or change
                </Button>
              </div>
            </header>

            <section className="rounded-lg border p-3">
              <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Where it stands</h2>
              {newest ? (
                <>
                  <p className="mt-1 max-w-prose whitespace-pre-wrap break-words text-sm leading-relaxed">{newest.body}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    <SourceMark source={newest.source} />
                    {[newest.author, `${formatShortDate(newest.at)}, ${zonedTime(newest.at)}`].filter(Boolean).join(" · ")}
                  </p>
                </>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">No update yet.</p>
              )}
            </section>

            {(documents.data ?? []).length > 0 && (
              <section className="rounded-lg border p-3">
                <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Documents · {(documents.data ?? []).length}</h2>
                <ul className="mt-1 divide-y">
                  {(documents.data ?? []).map((d) => (
                    <li key={d.id} className="py-1.5 text-sm">
                      {d.matter_id && d.matter_document_id ? (
                        <Link to={`/matters/${d.matter_id}?document=${d.matter_document_id}${d.document_version_id ? `#version-${d.document_version_id}` : ""}`} className="font-medium underline-offset-2 hover:underline">
                          {d.title || d.filed_name || "A document"}
                        </Link>
                      ) : (
                        <span className="font-medium">{d.title || d.filed_name || "A document"}</span>
                      )}
                      <span className="text-muted-foreground">
                        {[d.doc_status, d.version_number ? `version ${d.version_number}` : ""].filter(Boolean).map((t) => ` · ${t}`).join("")}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {[d.sent_at ? `filed ${formatShortDate(d.sent_at)}` : "", d.sender ? `from ${d.sender}` : "", sourceMark(d.source).words].filter(Boolean).join(", ")}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {row.matter_id && (
              <p className="text-xs text-muted-foreground">
                <Link to={`/matters/${row.matter_id}`} className="underline underline-offset-2 hover:text-foreground">
                  All documents filed on this project
                </Link>
              </p>
            )}

            <section>
              <h2 className="text-sm font-medium">
                Timeline <span className="font-normal text-muted-foreground">· {total} {total === 1 ? "update" : "updates"}</span>
              </h2>
              <LoadState isLoading={updates.isLoading} error={updates.error} onRetry={() => updates.refetch()} what="the timeline">
                <div className="mt-1">
                  {weeks.map((week, i) => (
                    <Week key={week.key} week={week} startOpen={i === 0} actions={actions} />
                  ))}
                  {oldSheet.length > 0 && (
                    <div>
                      <button type="button" onClick={() => setOldOpen((v) => !v)} aria-expanded={oldOpen} className="flex w-full items-center gap-2 py-2 text-left text-sm hover:bg-muted/40">
                        {oldOpen ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
                        <span className="font-medium">From the old sheet</span>
                        <span className="text-muted-foreground">· {oldSheet.length}</span>
                      </button>
                      {oldOpen && (
                        <ul className="space-y-2 pb-3 pl-6">
                          {oldSheet.map((u) => (
                            <li key={u.id} className="text-sm">
                              <span className="text-xs text-muted-foreground">{[formatShortDate(u.at), u.author].filter(Boolean).join(" · ")}</span>
                              <p className="max-w-prose whitespace-pre-wrap break-words">{u.body}</p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                  {total === 0 && !updates.isLoading && <p className="py-2 text-sm text-muted-foreground">Nothing has been recorded on this deliverable yet.</p>}
                </div>
              </LoadState>
            </section>
          </>
        )}
      </LoadState>
      <TransactionRowSheet row={changing ? row : null} onClose={() => setChanging(false)} />
    </div>
  );
}
