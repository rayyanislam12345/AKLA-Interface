import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { LoadState } from "@/components/LoadState";
import { IntakeHealthStrip } from "@/components/IntakeHealthStrip";
import { TransactionsNav } from "@/components/DeliverableLine";
import { useTransactionRows, useTrayCount } from "@/hooks/useTransactions";
import { useArrivedTodayCount } from "@/hooks/useIntake";
import { RECENT_PROJECT_DAYS, daysSince, formatLongDate, formatShortDate, isGoneQuiet, isMovedToday, summariseProjects, type ProjectSummary } from "@/lib/transactions";
import type { TransactionRow } from "@/hooks/useTransactions";

function Box({ to, label, count, note }: { to: string; label: string; count: number; note: string }) {
  return (
    <Link to={to} className="rounded-lg border p-3 hover:bg-muted/40">
      <span className="block text-sm font-medium">{label}</span>
      <span className="block text-2xl font-semibold tabular-nums">{count}</span>
      <span className="block text-xs text-muted-foreground">{note}</span>
    </Link>
  );
}

function ProjectLine({ p }: { p: ProjectSummary<TransactionRow> }) {
  const to = p.matterId ? `/transactions/p/${p.matterId}` : "/transactions/all";
  const when = !p.lastUpdateAt ? "no update yet" : isMovedToday({ latest_update_at: p.lastUpdateAt }) ? "today" : formatShortDate(p.lastUpdateAt);
  return (
    <li>
      <Link to={to} className="flex items-baseline justify-between gap-3 rounded-md px-3 py-2 hover:bg-muted/40">
        <span className="min-w-0">
          <span className="block truncate text-sm">{p.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {[`${p.rows.length} ${p.rows.length === 1 ? "deliverable" : "deliverables"}`, p.withBoss ? `${p.withBoss} with Boss` : ""].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{when}</span>
      </Link>
    </li>
  );
}

/**
 * The 30-second read: what is waiting on Boss, what needs a person, what has gone quiet, and which
 * projects moved. No deliverables are listed here; a box or a project line opens the list behind it.
 */
export default function TransactionsOverviewPage() {
  const { data: rows, isLoading, error, refetch } = useTransactionRows();
  const { data: trayCount = 0 } = useTrayCount();
  const { data: arrivedToday = 0 } = useArrivedTodayCount();
  const [showQuiet, setShowQuiet] = useState(false);

  const open = useMemo(() => (rows ?? []).filter((r) => r.status !== "Closed"), [rows]);
  const withBoss = open.filter((r) => r.status === "With Boss");
  const quiet = open.filter((r) => isGoneQuiet(r));
  const projects = useMemo(() => summariseProjects(open), [open]);
  const recent = projects.filter((p) => p.lastUpdateAt && daysSince(p.lastUpdateAt) < RECENT_PROJECT_DAYS);
  const dormant = projects.filter((p) => !recent.includes(p));
  const oldestBoss = withBoss.map((r) => r.latest_update_at).filter(Boolean).sort()[0];

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Transactions</h1>
          <p className="text-sm text-muted-foreground">{formatLongDate(new Date())}</p>
        </div>
        <TransactionsNav current="overview" />
      </div>
      <IntakeHealthStrip />
      <LoadState isLoading={isLoading} error={error} onRetry={() => refetch()} what="the deliverables">
        <div className="grid gap-3 sm:grid-cols-3">
          <Box to="/transactions/all?with=boss" label="With Boss" count={withBoss.length} note={oldestBoss ? `oldest since ${formatShortDate(oldestBoss)}` : "nothing waiting"} />
          <Box to="/transactions/tray" label="Needs a look" count={trayCount} note={trayCount ? "the Hub could not place these" : "nothing to answer"} />
          <Box to="/transactions/all?quiet=1" label="Gone quiet" count={quiet.length} note="ours, no update for 30+ days" />
        </div>
        <p className="text-sm text-muted-foreground">
          {arrivedToday > 0 ? `Today the Hub filed or added ${arrivedToday} things on its own. ` : "Nothing has arrived on its own yet today. "}
          <Link to="/transactions/arrived" className="underline underline-offset-2 hover:text-foreground">
            See what it did
          </Link>
        </p>
        <section>
          <h2 className="px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Projects with something new</h2>
          {recent.length ? <ul>{recent.map((p) => <ProjectLine key={p.key} p={p} />)}</ul> : <p className="px-3 py-2 text-sm text-muted-foreground">No project has had an update in two weeks.</p>}
          {dormant.length > 0 && (
            <>
              <button type="button" onClick={() => setShowQuiet((v) => !v)} aria-expanded={showQuiet} className="mt-1 px-3 text-sm text-muted-foreground underline-offset-2 hover:underline">
                {showQuiet ? "Hide" : "Show"} {dormant.length} {dormant.length === 1 ? "project" : "projects"} with nothing new in two weeks
              </button>
              {showQuiet && <ul className="mt-1">{dormant.map((p) => <ProjectLine key={p.key} p={p} />)}</ul>}
            </>
          )}
        </section>
      </LoadState>
    </div>
  );
}
