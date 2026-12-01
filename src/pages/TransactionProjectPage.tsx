import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadState } from "@/components/LoadState";
import { DeliverableLine } from "@/components/DeliverableLine";
import { NewTransactionRowDialog } from "@/components/NewTransactionRowDialog";
import { useOpenTray, useTransactionRows } from "@/hooks/useTransactions";
import { daysSince, readTrayItem } from "@/lib/transactions";

/**
 * One project's deliverables on one calm page: what was updated this week, the rest folded into one line.
 * The step between the Overview and a deliverable, and where the project's own page links to.
 */
export default function TransactionProjectPage() {
  const { matterId } = useParams<{ matterId: string }>();
  const { data: rows, isLoading, error, refetch } = useTransactionRows();
  const { data: tray } = useOpenTray();
  const [earlier, setEarlier] = useState(false);
  const [newOpen, setNewOpen] = useState(false);

  const mine = useMemo(
    () => (rows ?? []).filter((r) => r.matter_id === matterId && r.status !== "Closed").sort((a, b) => (b.latest_update_at ?? "").localeCompare(a.latest_update_at ?? "")),
    [rows, matterId],
  );
  const recent = mine.filter((r) => r.latest_update_at && daysSince(r.latest_update_at) < 7);
  const older = mine.filter((r) => !recent.includes(r));
  const questions = (tray ?? []).filter((t) => readTrayItem(t).matterId === matterId).length;
  const first = mine[0];

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <Link to="/transactions" className="text-sm text-muted-foreground underline-offset-2 hover:underline">
        ‹ Overview
      </Link>
      <LoadState isLoading={isLoading} error={error} onRetry={() => refetch()} what="this project's deliverables">
        <header className="space-y-1">
          <h1 className="text-xl font-semibold">{first?.project || "Project"}</h1>
          <p className="text-sm text-muted-foreground">
            {[first?.client, `${mine.length} ${mine.length === 1 ? "deliverable" : "deliverables"}`].filter(Boolean).join(" · ")}
          </p>
          <p className="flex flex-wrap gap-x-5 gap-y-1 pt-1 text-sm">
            {questions > 0 && (
              <Link to={`/transactions/tray?project=${matterId}`} className="underline underline-offset-2">
                Needs a look · {questions}
              </Link>
            )}
            <Link to={`/transactions/arrived?project=${matterId}`} className="text-muted-foreground underline underline-offset-2 hover:text-foreground">
              What the Hub did here
            </Link>
            <Link to={`/matters/${matterId}`} className="text-muted-foreground underline underline-offset-2 hover:text-foreground">
              Project files
            </Link>
          </p>
        </header>

        {mine.length === 0 ? (
          <p className="text-sm text-muted-foreground">No open deliverables on this project.</p>
        ) : (
          <>
            <section>
              <h2 className="px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Updated this week · {recent.length}</h2>
              {recent.length ? <ul>{recent.map((r) => <DeliverableLine key={r.id} row={r} />)}</ul> : <p className="px-3 py-2 text-sm text-muted-foreground">Nothing new this week.</p>}
            </section>
            {older.length > 0 && (
              <section>
                <button type="button" onClick={() => setEarlier((v) => !v)} aria-expanded={earlier} className="px-3 text-sm text-muted-foreground underline-offset-2 hover:underline">
                  {earlier ? "Hide" : "Show"} earlier · {older.length} {older.length === 1 ? "deliverable" : "deliverables"}
                </button>
                {earlier && <ul className="mt-1">{older.map((r) => <DeliverableLine key={r.id} row={r} />)}</ul>}
              </section>
            )}
          </>
        )}
        <Button size="sm" variant="outline" onClick={() => setNewOpen(true)}>
          <Plus className="mr-1.5 h-4 w-4" />
          New deliverable
        </Button>
      </LoadState>
      <NewTransactionRowDialog open={newOpen} onOpenChange={setNewOpen} />
    </div>
  );
}
