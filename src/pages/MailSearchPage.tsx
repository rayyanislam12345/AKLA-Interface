import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronDown, ChevronUp, Download, ExternalLink, Loader2, Lock, Mail, Paperclip, Search, Square } from "lucide-react";
import { useMyProfile } from "@/hooks/useProfiles";
import { downloadAttachment, fetchEmail, useMailSearch, type FoundEmail, type FullEmail, type MailPerson } from "@/hooks/useMailSearch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

// "Search Email": describe an email in plain words and the assistant looks
// through the firm's Outlook mailboxes for it, several searches by words,
// sender and dates, opening the likely emails, and lists the ones that fit,
// each with a line on why. An email can be read in full here and its
// attachments downloaded. Senior counsel, the founder and admins only; the
// server checks the same, and records every search and email opened.
export const MAIL_SEARCH_ROLES = ["admin", "founder", "senior_counsel"] as const;

const EXAMPLES = [
  "The latest email from ADB with their comments on the M6 concession agreement",
  "When did we send KPT the signed direct agreement",
  "What the client said about stamp duty last month",
];

const FIT: Record<FoundEmail["fit"], { label: string; variant: "default" | "secondary" | "outline" }> = {
  strong: { label: "Strong match", variant: "default" },
  possible: { label: "Possible", variant: "secondary" },
  unchecked: { label: "Not checked", variant: "outline" },
};

function sentAt(iso: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
const who = (p: MailPerson | null | undefined) => p?.name || p?.address || "Unknown";
const whoList = (list: MailPerson[], max = 3) => (list.length ? `${list.slice(0, max).map(who).join(", ")}${list.length > max ? ` and ${list.length - max} more` : ""}` : "");
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
const sizeOf = (bytes: number | null) => (bytes == null ? "" : bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

function EmailCard({ email, myAddress }: { email: FoundEmail; myAddress: string | null }) {
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState<FullEmail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fetching, setFetching] = useState<string | null>(null);
  // Outlook's own link opens only in the mailbox owner's Outlook.
  const own = myAddress ? email.mailboxes.find((m) => m.address === myAddress) : null;

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && !full && !loading) {
      setLoading(true);
      setError(null);
      try {
        setFull(await fetchEmail(email.mailbox, email.id));
      } catch (err) {
        setError(err instanceof Error ? err.message : "The email could not be opened.");
      } finally {
        setLoading(false);
      }
    }
  };

  const download = async (att: FullEmail["attachments"][number]) => {
    setFetching(att.id);
    setError(null);
    try {
      await downloadAttachment(email.mailbox, email.id, att);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The attachment could not be downloaded.");
    } finally {
      setFetching(null);
    }
  };

  return (
    <div className="rounded-lg border px-4 py-3" data-testid="mail-hit">
      <div className="flex flex-wrap items-start gap-2">
        <Mail className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <button type="button" onClick={toggle} className="min-w-0 flex-1 break-words text-left font-medium hover:underline">
          {email.subject}
        </button>
        <Badge variant={FIT[email.fit].variant}>{FIT[email.fit].label}</Badge>
      </div>
      <p className="mt-1 pl-6 text-xs text-muted-foreground">
        {who(email.from)}
        {email.to.length > 0 && <> to {whoList(email.to)}</>}
        {sentAt(email.date) && <> · {sentAt(email.date)}</>}
        {email.hasAttachments && (
          <span className="ml-1 inline-flex items-center gap-0.5 align-middle" title={email.attachmentNames?.join("\n") ?? "Has attachments"}>
            · <Paperclip className="h-3 w-3" />
            {email.attachmentNames?.length ? email.attachmentNames.length : ""}
          </span>
        )}
      </p>
      {email.why && <p className="mt-1.5 pl-6 text-sm leading-relaxed">{email.why}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 pl-6 text-xs text-muted-foreground">
        <span>In {email.mailboxes.map((m) => m.name).join(", ")}'s mailbox{email.mailboxes.length === 1 ? "" : "es"}</span>
        <span>{email.opened ? "Opened and read" : "Judged by its subject and opening lines"}</span>
        <button type="button" onClick={toggle} className="inline-flex items-center gap-1 text-primary hover:underline">
          {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />} {open ? "Hide" : "Read the email"}
        </button>
        {own && email.webLink && (
          <a href={email.webLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
            <ExternalLink className="h-3.5 w-3.5" /> Open in Outlook
          </a>
        )}
      </div>

      {open && (
        <div className="mt-3 ml-6 rounded-md border bg-muted/30 p-3 text-sm" data-testid="mail-full">
          {loading && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Opening the email…
            </p>
          )}
          {full && (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                <dt className="text-muted-foreground">From</dt>
                <dd className="break-words">{full.from?.name ? `${full.from.name} <${full.from.address}>` : full.from?.address}</dd>
                <dt className="text-muted-foreground">To</dt>
                <dd className="break-words">{whoList(full.to, 12) || "—"}</dd>
                {full.cc.length > 0 && (
                  <>
                    <dt className="text-muted-foreground">Cc</dt>
                    <dd className="break-words">{whoList(full.cc, 12)}</dd>
                  </>
                )}
                <dt className="text-muted-foreground">Sent</dt>
                <dd>{sentAt(full.date) ?? "—"}</dd>
              </dl>
              {full.attachments.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {full.attachments.map((att) => (
                    <Button key={att.id} type="button" size="sm" variant="outline" className="h-auto max-w-full py-1 text-xs" disabled={fetching === att.id} onClick={() => download(att)}>
                      {fetching === att.id ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-1.5 h-3.5 w-3.5" />}
                      <span className="truncate">{att.name}</span>
                      {att.size != null && <span className="ml-1.5 text-muted-foreground">{sizeOf(att.size)}</span>}
                    </Button>
                  ))}
                </div>
              )}
              <div className="mt-3 max-h-[28rem] overflow-auto whitespace-pre-wrap break-words border-t pt-3 leading-relaxed">{full.body || "(This email has no text.)"}</div>
            </>
          )}
          {error && <p className="text-destructive">{error}</p>}
        </div>
      )}
    </div>
  );
}

export default function MailSearchPage() {
  const { data: me, isLoading } = useMyProfile();
  const allowed = !!me?.role && (MAIL_SEARCH_ROLES as readonly string[]).includes(me.role);
  const [params, setParams] = useSearchParams();
  const query = allowed ? params.get("q") ?? "" : "";
  const [input, setInput] = useState(query);
  const search = useMailSearch();
  const { run } = search;

  useEffect(() => {
    setInput(query);
    void run(query);
  }, [query, run]);

  const submit = () => {
    const next = input.trim();
    if (next.length < 3) return;
    if (next === query) return void run(next, { again: true });
    const p = new URLSearchParams(params);
    p.set("q", next);
    setParams(p);
  };

  const header = (
    <div className="flex items-center gap-3">
      <Mail className="h-5 w-5 text-primary" />
      <div>
        <h1 className="text-2xl font-semibold">Search Email</h1>
        <p className="text-muted-foreground">Describe an email and the assistant finds it in the firm's Outlook mailboxes.</p>
      </div>
    </div>
  );

  if (isLoading) return <div className="mx-auto max-w-5xl space-y-6">{header}</div>;
  if (!allowed) {
    return (
      <div className="mx-auto max-w-5xl space-y-6">
        {header}
        <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="mail-search-locked">
          <Lock className="h-4 w-4" /> Email search is open to senior counsel, the founder and admins only.
        </p>
      </div>
    );
  }

  const result = search.result;
  const latestStep = search.steps[search.steps.length - 1];

  return (
    <div className="mx-auto max-w-5xl space-y-5" data-testid="mail-search">
      {header}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="relative min-w-[16rem] flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Describe the email you are looking for" className="pl-8" maxLength={600} data-testid="mail-search-input" />
        </div>
        {search.running ? (
          <Button type="button" variant="outline" onClick={search.stop}>
            <Square className="mr-1.5 h-3.5 w-3.5" /> Stop
          </Button>
        ) : (
          <Button type="submit" disabled={input.trim().length < 3}>Search</Button>
        )}
      </form>

      {!query && !search.running && (
        <div className="space-y-3 text-sm text-muted-foreground">
          <p>
            Describe the email the way you would to a colleague: who sent it, roughly when, what it was about. The assistant searches every
            firm mailbox, reads the likely emails and lists the ones that fit, with a line on why. You can read each email here and download
            its attachments. Every search and every email opened is recorded.
          </p>
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((example) => (
              <button key={example} type="button" onClick={() => setInput(example)} className="rounded-full border px-3 py-1 text-xs hover:bg-accent/50">
                {example}
              </button>
            ))}
          </div>
        </div>
      )}

      {search.running && (
        <div className="space-y-1.5 text-sm text-muted-foreground" data-testid="mail-search-progress">
          <p className="flex items-center gap-2 text-foreground">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            <span className="min-w-0 truncate">{latestStep ? `${latestStep}…` : "Starting the search…"}</span>
          </p>
          {search.steps.length > 1 && (
            <ul className="space-y-0.5 pl-6 text-xs">
              {search.steps.slice(-5, -1).map((step, i) => (
                <li key={`${i}-${step}`} className="truncate">{step}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {search.error && !search.running && <p className="text-sm text-destructive" data-testid="mail-search-error">{search.error}</p>}

      {result && !search.running && (
        <>
          <p className="text-sm text-muted-foreground">
            {result.results.length ? `${plural(result.results.length, "email")} found` : "No email fits that description."}
            {" · "}
            {plural(result.searches.length, "search", "searches")} across {plural(result.mailboxes, "mailbox", "mailboxes")}, {plural(result.seen, "email")} looked at, {result.opened.toLocaleString("en-GB")} opened
          </p>
          {result.unreadable.length > 0 && <p className="text-xs text-muted-foreground">Could not search: {result.unreadable.join(", ")}.</p>}
          {result.note && <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">{result.note}</p>}
          <div className="space-y-3">
            {result.results.map((email) => (
              <EmailCard key={`${email.mailbox}:${email.id}`} email={email} myAddress={me?.email?.toLowerCase() ?? null} />
            ))}
          </div>
          {!result.results.length && result.searches.length > 0 && <p className="text-xs text-muted-foreground">Searched for: {result.searches.join(" · ")}</p>}
        </>
      )}
    </div>
  );
}
