import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export interface MailPerson {
  name: string | null;
  address: string | null;
}

export interface FoundEmail {
  /** The mailbox it is read from; mailboxes lists every one it is in. */
  mailbox: string;
  mailboxes: { address: string; name: string }[];
  id: string;
  subject: string;
  from: MailPerson;
  to: MailPerson[];
  date: string | null;
  preview: string;
  hasAttachments: boolean;
  attachmentNames: string[] | null;
  webLink: string | null;
  /** One sentence from the assistant on why this email answers the request. */
  why: string;
  fit: "strong" | "possible" | "unchecked";
  /** The assistant opened the email and read it, rather than judging by its preview. */
  opened: boolean;
}

export interface MailSearchResult {
  query: string;
  results: FoundEmail[];
  note: string | null;
  searches: string[];
  seen: number;
  opened: number;
  mailboxes: number;
  unreadable: string[];
  complete: boolean;
}

export interface FullEmail {
  id: string;
  mailbox: string;
  mailboxName: string;
  subject: string;
  from: MailPerson;
  to: MailPerson[];
  cc: MailPerson[];
  date: string | null;
  body: string;
  webLink: string | null;
  attachments: { id: string; name: string; size: number | null; contentType: string | null; kind: "file" | "email" }[];
}

interface SearchState {
  query: string;
  running: boolean;
  steps: string[];
  result: MailSearchResult | null;
  error: string | null;
}

const IDLE: SearchState = { query: "", running: false, steps: [], result: null, error: null };
const finished = new Map<string, MailSearchResult>();

const apiBase = () => (import.meta.env.VITE_CHAT_API_URL as string | undefined)?.replace(/\/$/, "");

async function authHeaders() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("You are signed out. Sign in and try again.");
  return { Authorization: `Bearer ${session.access_token}`, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" };
}

async function post(path: string, body: unknown) {
  const base = apiBase();
  if (!base) throw new Error("Email search isn't available right now. Ask an administrator to check the AI service.");
  const resp = await fetch(`${base}${path}`, { method: "POST", headers: await authHeaders(), body: JSON.stringify(body) });
  if (!resp.ok) {
    const said = await resp.json().catch(() => ({}));
    throw new Error(resp.status === 404 && !said.error ? "Email search is not switched on yet." : said.error ?? `The request failed (${resp.status}).`);
  }
  return resp;
}

/** One email whole, for reading on the page. */
export async function fetchEmail(mailbox: string, id: string): Promise<FullEmail> {
  return (await post("/mail/message", { mailbox, id })).json();
}

/** Downloads one attachment to the lawyer's computer. */
export async function downloadAttachment(mailbox: string, messageId: string, attachment: { id: string; name: string; kind: "file" | "email" }) {
  const blob = await (await post("/mail/attachment", { mailbox, messageId, attachmentId: attachment.id })).blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = attachment.kind === "email" && !/\.eml$/i.test(attachment.name) ? `${attachment.name}.eml` : attachment.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * "Search Email": the chat server's assistant looks through the firm's
 * Outlook mailboxes for the email described. The answer streams: a step as
 * each search or email read starts, then the result.
 */
export function useMailSearch() {
  const [state, setState] = useState<SearchState>(IDLE);
  const abortRef = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setState((s) => (s.running ? { ...s, running: false, error: "Search stopped." } : s));
  }, []);

  const run = useCallback(async (rawQuery: string, { again = false }: { again?: boolean } = {}) => {
    const query = rawQuery.trim();
    abortRef.current?.abort();
    abortRef.current = null;
    if (!query) return setState(IDLE);
    const kept = again ? undefined : finished.get(query);
    if (kept) return setState({ query, running: false, steps: [], result: kept, error: null });

    const abort = new AbortController();
    abortRef.current = abort;
    setState({ query, running: true, steps: [], result: null, error: null });
    const fail = (error: string) => {
      if (abortRef.current === abort) setState((s) => ({ ...s, running: false, error }));
    };
    try {
      const base = apiBase();
      if (!base) return fail("Email search isn't available right now. Ask an administrator to check the AI service.");
      const resp = await fetch(`${base}/mail/search`, { method: "POST", headers: await authHeaders(), body: JSON.stringify({ query }), signal: abort.signal });
      if (!resp.ok || !resp.body) {
        const body = await resp.json().catch(() => ({}));
        if (resp.status === 404) return fail("Email search is not switched on yet.");
        return fail(body.error ?? `The search failed (${resp.status}).`);
      }

      let done = false;
      const handle = (event: string, data: unknown) => {
        if (abortRef.current !== abort) return;
        const said = (data ?? {}) as { text?: unknown; error?: unknown };
        if (event === "step" && said.text) setState((s) => ({ ...s, steps: [...s.steps, String(said.text)] }));
        else if (event === "result") {
          done = true;
          const result = data as MailSearchResult;
          finished.set(query, result);
          setState((s) => ({ ...s, running: false, result }));
        } else if (event === "error") {
          done = true;
          setState((s) => ({ ...s, running: false, error: typeof said.error === "string" ? said.error : "The search could not be finished." }));
        }
      };
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { value, done: ended } = await reader.read();
        if (ended) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const part of parts) {
          let event = "message";
          let dataLine = "";
          for (const line of part.split("\n")) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
          }
          if (dataLine) handle(event, JSON.parse(dataLine));
        }
      }
      if (!done) fail("The connection ended before the search finished. Search again.");
    } catch (err) {
      if (abort.signal.aborted) return;
      fail(err instanceof Error && err.message !== "Failed to fetch" && err.message !== "Load failed" ? err.message : "The search could not reach the server. Check your connection and search again.");
    }
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  return { ...state, run, stop };
}
