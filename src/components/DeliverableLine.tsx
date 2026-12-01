import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { lastUpdateWords } from "@/lib/transactions";
import type { TransactionRow } from "@/hooks/useTransactions";

/** The three text links every Transactions page carries, so the pages read as one place. */
export function TransactionsNav({ current }: { current: "overview" | "mine" | "all" }) {
  const link = (to: string, label: string, on: boolean) => (
    <Link to={to} aria-current={on ? "page" : undefined} className={cn("underline-offset-4 hover:underline", on ? "font-medium text-foreground" : "text-muted-foreground")}>
      {label}
    </Link>
  );
  return (
    <nav className="flex items-center gap-4 text-sm">
      {link("/transactions", "Overview", current === "overview")}
      {link("/transactions/mine", "My work", current === "mine")}
      {link("/transactions/all", "All deliverables", current === "all")}
    </nav>
  );
}

/**
 * One deliverable as two quiet lines: its name; beneath it who has it (and the project, on lists that mix
 * projects). The status is said only when it is not "In Progress". The whole line opens the deliverable.
 */
export function DeliverableLine({ row, showProject = false }: { row: TransactionRow; showProject?: boolean }) {
  const holder = row.currently_with && row.currently_with !== "-" ? row.currently_with : "";
  const status = row.status !== "In Progress" ? row.status : "";
  const when = lastUpdateWords(row);
  const under = [showProject ? row.project : "", holder || "no one named yet", status && status !== `With ${holder}` ? status : ""].filter(Boolean).join(" · ");
  return (
    <li>
      <Link to={`/transactions/d/${row.id}`} className="flex items-baseline justify-between gap-3 rounded-md px-3 py-2 hover:bg-muted/40">
        <span className="min-w-0">
          <span className="block truncate text-sm">{row.deliverable}</span>
          <span className="block truncate text-xs text-muted-foreground">{under}</span>
        </span>
        <span className={cn("shrink-0 text-xs tabular-nums", when.quiet ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground")}>{when.text}</span>
      </Link>
    </li>
  );
}
