import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

interface HealthRow {
  checked_at: string;
  ok: boolean;
  problems: unknown;
}

/** The check runs every hour; if the newest one is older than this, the check itself has stopped. */
const SILENT_AFTER_MS = 3 * 60 * 60 * 1000;

/** What to show for the newest check: nothing when all is well, else the plain sentences. Pure, for tests. */
export function healthLines(row: HealthRow | null | undefined, now: number): string[] {
  if (!row) return [];
  const age = now - new Date(row.checked_at).getTime();
  if (Number.isFinite(age) && age > SILENT_AFTER_MS) {
    const hours = Math.floor(age / 3_600_000);
    return [`The Hub's own check has not run for ${hours} hours, so nothing below is being watched. Tell the admin.`];
  }
  if (row.ok) return [];
  return Array.isArray(row.problems) ? row.problems.filter((p): p is string => typeof p === "string" && p.trim() !== "") : [];
}

/**
 * A quiet strip above the Transactions pages when a part of the automatic intake has stopped:
 * a phone that lost its WhatsApp link, a job that has not run, agendas that did not arrive.
 * Nothing is drawn when all is well, or before the first check exists.
 */
export function IntakeHealthStrip() {
  const { data } = useQuery({
    queryKey: ["intake-health"],
    queryFn: async () => {
      // intake_health is newer than the generated types
      type Loose = { from: (t: string) => { select: (c: string) => { order: (c: string, o: { ascending: boolean }) => { limit: (n: number) => Promise<{ data: unknown[] | null; error: unknown }> } } } };
      const { data, error } = await (supabase as unknown as Loose)
        .from("intake_health")
        .select("checked_at, ok, problems")
        .order("checked_at", { ascending: false })
        .limit(1);
      if (error) return null; // before its migration, or no access: say nothing
      return ((data ?? [])[0] ?? null) as HealthRow | null;
    },
    refetchInterval: 10 * 60 * 1000,
  });
  const lines = healthLines(data, Date.now());
  if (!lines.length) return null;
  return (
    <div role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
      <p className="flex items-center gap-2 font-medium">
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
        {lines.length === 1 ? "Something has stopped feeding this page" : `${lines.length} things have stopped feeding this page`}
      </p>
      <ul className="mt-1 list-disc space-y-0.5 pl-9">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}
