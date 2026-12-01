import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { LoadState } from "@/components/LoadState";
import { DeliverableLine, TransactionsNav } from "@/components/DeliverableLine";
import { useActor, useMyTimeSuggestions, useOpenTray, useTransactionRows } from "@/hooks/useTransactions";
import { myWork, readTrayItem, teamNames } from "@/lib/transactions";

/** How many of the "with someone else" list show before the rest are folded. */
const OTHERS_SHOWN = 3;

/**
 * A person's own page: what is with them now, what else they are on, their hours to confirm and the open
 * questions on their projects. With another name picked it is the who-is-on-what view for that person.
 */
export default function TransactionsMinePage() {
  const actor = useActor();
  const { data: rows, isLoading, error, refetch } = useTransactionRows();
  const { data: tray } = useOpenTray();
  const { data: hours } = useMyTimeSuggestions(actor.id ?? undefined);
  const [params, setParams] = useSearchParams();
  const [allOthers, setAllOthers] = useState(false);

  const person = params.get("person") || actor.name || "";
  const isMe = !params.get("person");
  const { withMe, withOthers } = useMemo(() => myWork(rows ?? [], person), [rows, person]);
  const names = useMemo(() => teamNames(rows ?? []), [rows]);
  const projectIds = useMemo(() => new Set([...withMe, ...withOthers].map((r) => r.matter_id).filter(Boolean)), [withMe, withOthers]);
  const questions = (tray ?? []).filter((t) => projectIds.has(readTrayItem(t).matterId)).length;
  const hourLines = hours ?? [];
  const hourTotal = hourLines.reduce((sum, h) => sum + Number(h.hours ?? 0), 0);
  const shownOthers = allOthers ? withOthers : withOthers.slice(0, OTHERS_SHOWN);

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{isMe ? "My work" : `${person}'s work`}</h1>
          <p className="text-sm text-muted-foreground">{isMe ? person : "As the sheet has it"}</p>
        </div>
        <TransactionsNav current="mine" />
      </div>
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        Show
        <select
          id="mine-person"
          className="rounded-md border bg-background px-2 py-1 text-sm text-foreground"
          value={isMe ? "" : person}
          onChange={(e) => setParams(e.target.value ? { person: e.target.value } : {})}
        >
          <option value="">my own work</option>
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>

      <LoadState isLoading={isLoading} error={error} onRetry={() => refetch()} what="the deliverables">
        {(isMe && hourLines.length > 0) || questions > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {isMe && hourLines.length > 0 && (
              <Link to="/timesheet" className="rounded-lg border p-3 hover:bg-muted/40">
                <span className="block text-sm font-medium">Hours to confirm</span>
                <span className="block text-2xl font-semibold tabular-nums">{hourLines.length} {hourLines.length === 1 ? "line" : "lines"}</span>
                <span className="block text-xs text-muted-foreground">{hourTotal.toFixed(1)} hours, taken from your agendas</span>
              </Link>
            )}
            {questions > 0 && (
              <Link to="/transactions/tray" className="rounded-lg border p-3 hover:bg-muted/40">
                <span className="block text-sm font-medium">{isMe ? "Questions on my projects" : "Questions on their projects"}</span>
                <span className="block text-2xl font-semibold tabular-nums">{questions}</span>
                <span className="block text-xs text-muted-foreground">the Hub could not place these</span>
              </Link>
            )}
          </div>
        ) : null}

        <section>
          <h2 className="px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">{isMe ? "With me now" : "With them now"} · {withMe.length}</h2>
          {withMe.length ? <ul>{withMe.map((r) => <DeliverableLine key={r.id} row={r} showProject />)}</ul> : <p className="px-3 py-2 text-sm text-muted-foreground">{isMe ? "Nothing is with you right now." : "Nothing is with them right now."}</p>}
        </section>
        <section>
          <h2 className="px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">With someone else · {withOthers.length}</h2>
          {withOthers.length ? <ul>{shownOthers.map((r) => <DeliverableLine key={r.id} row={r} showProject />)}</ul> : <p className="px-3 py-2 text-sm text-muted-foreground">Nothing else names {isMe ? "you" : "them"} on its team.</p>}
          {withOthers.length > OTHERS_SHOWN && (
            <button type="button" onClick={() => setAllOthers((v) => !v)} aria-expanded={allOthers} className="mt-1 px-3 text-sm text-muted-foreground underline-offset-2 hover:underline">
              {allOthers ? "Show fewer" : `Show ${withOthers.length - OTHERS_SHOWN} more`}
            </button>
          )}
        </section>
      </LoadState>
    </div>
  );
}
