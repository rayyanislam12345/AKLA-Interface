import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, ChevronDown, ChevronRight } from "lucide-react";
import { LoadState } from "@/components/LoadState";
import { ArrivedList } from "@/components/ArrivedList";
import { useIntakeActions } from "@/hooks/useIntake";
import { digestArrivals } from "@/lib/intake";
import { formatLongDate } from "@/lib/transactions";

const SINCE_DAYS = 7;
/** A project's line opens to its items; one day's projects beyond this are folded. */
const PROJECTS_SHOWN = 6;

/**
 * Everything the Hub filed, added or answered without a person. A day reads as one line per project
 * with counts; a line opens to the items themselves, each with Open and Undo.
 */
export default function ArrivedPage() {
  const [params] = useSearchParams();
  // ?project=<id>: one project's arrivals, however old.
  const projectId = params.get("project") || undefined;
  const { data: actions, isLoading, error, refetch } = useIntakeActions(projectId ? { matterId: projectId, limit: 600 } : { sinceDays: SINCE_DAYS, limit: 1000 });
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [allProjects, setAllProjects] = useState<Set<string>>(new Set());
  const [openDays, setOpenDays] = useState<Set<string> | null>(null);

  const days = useMemo(() => digestArrivals(actions ?? []), [actions]);
  const projectName = projectId ? actions?.find((a) => a.projectName)?.projectName ?? "" : "";
  // The newest day is open; earlier days are a heading with a total until clicked.
  const dayOpen = (key: string, index: number) => (openDays ? openDays.has(key) : index === 0);
  const toggle = (set: Set<string>, key: string) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
      <div>
        <Link to={projectId ? `/transactions/p/${projectId}` : "/transactions"} className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" />
          {projectId ? projectName || "Back to the project" : "Overview"}
        </Link>
        <h1 className="text-2xl font-semibold">What the Hub did</h1>
        <p className="text-muted-foreground">
          {projectId ? `Everything filed or added without a person for ${projectName || "this project"}.` : `Everything filed or added without a person in the last ${SINCE_DAYS} days.`} Undo takes any of it back.
          {projectId && (
            <>
              {" "}
              <Link to="/transactions/arrived" className="underline underline-offset-2 hover:text-foreground">
                Show every project
              </Link>
            </>
          )}
        </p>
      </div>

      <LoadState isLoading={isLoading} error={error} onRetry={() => refetch()} what="what the Hub did" isEmpty={!days.length} empty="Nothing has arrived yet.">
        <div className="space-y-4">
          {days.map((day, index) => {
            const isOpen = dayOpen(day.key, index);
            const showAll = allProjects.has(day.key) || day.projects.length <= PROJECTS_SHOWN + 1;
            const projects = showAll ? day.projects : day.projects.slice(0, PROJECTS_SHOWN);
            return (
              <section key={day.key}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenDays(toggle(openDays ?? new Set(days.slice(0, 1).map((d) => d.key)), day.key))}
                  className="flex w-full items-center gap-2 border-b pb-1 text-left"
                >
                  {isOpen ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
                  <h2 className="text-sm font-semibold">{formatLongDate(day.at)}</h2>
                  <span className="text-xs text-muted-foreground">· {day.total}</span>
                </button>
                {isOpen && (
                  <ul className="mt-1">
                    {projects.map((p) => {
                      const key = `${day.key}|${p.key}`;
                      const shown = open.has(key);
                      return (
                        <li key={key}>
                          <button type="button" aria-expanded={shown} onClick={() => setOpen(toggle(open, key))} className="flex w-full items-baseline justify-between gap-3 rounded-md px-3 py-2 text-left hover:bg-muted/40">
                            <span className="min-w-0 truncate text-sm">{p.name}</span>
                            <span className="shrink-0 text-xs text-muted-foreground">{p.words}</span>
                          </button>
                          {shown && (
                            <div className="mb-2 ml-3 border-l pl-2">
                              <ArrivedList actions={p.actions} compact />
                            </div>
                          )}
                        </li>
                      );
                    })}
                    {!showAll && (
                      <li>
                        <button type="button" className="px-3 py-1 text-sm text-muted-foreground underline-offset-2 hover:underline" onClick={() => setAllProjects(toggle(allProjects, day.key))}>
                          {day.projects.length - PROJECTS_SHOWN} more projects
                        </button>
                      </li>
                    )}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      </LoadState>
    </div>
  );
}
