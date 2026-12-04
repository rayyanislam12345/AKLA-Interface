# Centre Control log

One dated entry per check by the Centre Control chat: what was found, what is
waiting on Rayyan, and what was handed out. Newest entry first. The checks and
how to run them are in the "How each check is done" section at the end.

## 5 December 2026 (first daily check)

Run from the laptop between 01:00 and 02:30 PKT (20:00 to 21:30 UTC, 4 Dec).
There is no earlier entry, so "since the last check" means since 1 December.

### Waiting on Rayyan

1. Run `intake-service/deploy/deploy.sh`. The intake on the server is the code
   of 30 November; four fixes of 1 December are on GitHub but not running.
2. Say yes or no to applying two database migrations that the repository has
   and the live database does not: `20261023090000_my_claude_connection.sql`
   and (still uncommitted) `20260919113000_concept_note_document_type.sql`.
3. Decide who finishes the meeting-upload change (three files, uncommitted
   since 26 November and 1 December).
4. Give the WhatsApp Filer and the Email Bot a home on GitHub. Both run on the
   server; neither folder on the laptop has a GitHub copy.
5. Reconnect GitHub to Vercel (Vercel dashboard, Settings, Git) so a push
   deploys the site. Open since 12 October.
6. Run the sign-in test: `PW=… node tests/browser-smoke.mjs`. This chat may not
   hold the password, so sign-in was not checked.
7. Sign the Supabase connector in again; it refused every call. The check used
   the command-line login instead.

### Broken or at risk

- **Server intake is behind GitHub.** Six files under `/opt/intake-service`
  match commits of 11 and 30 November, not main. Missing on the server:
  amendments stay on the document's row (f82ff5eb), AK billable hours read as
  their own figure (4610720c), one-line WhatsApp messages read in context
  (85fa33c5), PTQ escrow lines go to the PTQ project (c8dbc0da). No file was
  edited by hand on the server: each copy equals an older commit exactly.
- **The law monitor says "ok" while 23 of its 41 watched pages cannot be
  read.** The three National Assembly lists have failed 39 nights running and
  thirteen Pakistan Code pages (Companies Act, Contract Act, PPRA and others)
  29 nights, all with a certificate error at the download relay. Runs are
  recorded `ok`; nothing has been added to the library since 1 December. On
  3 December 19 AI calls failed for lack of credit and that run was also
  recorded `ok`. Six older rows for the same Acts (plain http addresses) are
  still switched on and have not been checked since 23 October.
- **Use with Claude page:** the site asks the database for
  `my_claude_connection`, which does not exist there (three "not found"
  answers in 24 hours). The page hides the fault, so nobody is told whether
  their Claude is connected.
- **Server memory:** the kernel killed the first WhatsApp reader's browser at
  18:28 UTC on 4 December for lack of memory; it restarted and relinked in
  two minutes, and an OCR worker died at the same moment. Four browser-based
  services hold about 3.4 GB of the 5.5 GB. First such kill in 14 days.
- **Main Anthropic key:** out of credit from 3 December until at least 04:54
  UTC on 4 December (65 switches to the backup). A request at 08:44 UTC went
  through with no switch, so the main key appears to work again; this is read
  from the logs, no test call was made. Before the backup existed (3 Dec,
  about 02:30 to 06:50 UTC) the email watch withheld 4 emails, the Filer sent
  2 documents to review, the intake failed 15 mail reads and one file-finder
  request failed. Whether those were retried was not checked.
- **Uncommitted work older than a day:** `src/hooks/useMeetingRelay.ts`,
  `src/pages/RecordMeetingPage.tsx` (1 Dec), `transcription-relay/server.js`
  (26 Nov): letting the recorder accept phone voice memos. Not live.
  Untracked and older still: `scripts/adb_timesheet/zorlu_invoice.py`,
  `scripts/law_library/uae_add.py` and its manifest, the concept-note
  migration, `docs/chat-audit-2026-09-16.md`, `scripts/chat-audit-repros.mjs`,
  `transcription-relay/tail-live.sh`. Left alone.
- **Not on GitHub at all:** `~/AKLA - Agenda Extractor` (the WhatsApp Filer;
  a local repository with 3 commits and no remote) and `~/AKLA - Email Bot`
  (no repository of its own). Also on the server and in no repository: an old
  test folder `/opt/chat-service/c2-eval`.
- **Connector clause search:** stopped at its 12-second limit three times in
  48 hours, once because another search was running.
- **Search index:** 3 project files failed to index after 3 tries (two on
  30 November) and are not searchable; the message says "will be tried again
  automatically" but the job is final.
- **Database notices:** no errors. Warnings: 9 functions that a signed-out
  caller can run with owner rights (`is_supervisor`,
  `snapshot_document_template`, `refresh_document_search`,
  `index_precedent_passages` and five trigger functions), 20 the same for any
  signed-in user, 3 functions without a fixed search path, leaked-password
  protection off. Performance: 152 policies that re-evaluate the user per row,
  120 overlapping policies, 81 foreign keys without an index.

### Checked and found in order

- Laptop and GitHub main are the same commit (29fb8682); nothing unpushed. No
  key or file over 5 MB in the tracked files.
- Site: the live deployment was made 7 seconds after the last commit, loads
  (200), and does not carry the uncommitted meeting change. No commit since
  has touched the site's files.
- Server: every service of ours is running, none failed. chat-service (117
  files), sharepoint-whatsapp, transcription-relay, ocr-service and
  law-monitor match GitHub, except `chat-service/scripts/eval/run.mjs`
  (differs, a test tool) and law-monitor's `supabase_io.py`, which is the
  23 October copy. Disk 70% used.
- Jobs in the last 48 hours: agendas 2 runs, chats 2, documents 270, mail 63,
  tray 45, Filer backup 2; none failed. 62 actions filed (28 row updates, 12
  versions, 12 notes, 8 tray answers, 2 new rows), none undone. Intake AI
  spend $4.31 this month against a $25 cap. Tray: 45 open, oldest 30 Nov.
- File finder: 24 requests so far, all from one associate. The first real
  voice note (4 Dec) was heard correctly and answered in 16 seconds.
- Search Email: 29 searches in 7 days, last on 4 December.
- Typecheck, build and the 622 AI tests pass (run on the working tree, so
  with the uncommitted meeting change in it).
- Database logs, 24 hours: no database errors; two kinds of failed request
  (the missing function above, and one clause-search timeout).

### Code quality, commits of 2 and 3 December

Read by a separate agent; the items below were then confirmed in the code.

- 29fb8682 `sharepoint-whatsapp/bot.js:478`: a voice note shorter than three
  characters is refused before picks are read, so a spoken "2" gets "I could
  not make out that voice note", against the commit's own description.
  `voice.js:32` types the model `"nova-3"` and language `"hi"` into the call;
  `"hi"` looks like a mistake and is deliberate, and the line does not say so.
- f9416342 `chat-service/install-anthropic-fallback.sh`: not copied by
  `deploy.sh`, and no README or `docs/oracle-vm.md` mentions the backup key
  or the install step. `anthropic_fallback.py:140` swallows every failure
  without a log line, so a service that lost the fallback looks like one that
  has it.
- 4b6d176f: `ANTHROPIC_API_KEY_BACKUP` is in no document;
  `sharepoint-whatsapp/deploy.sh:19` does not check for the new file it needs.
- e5927fb1 `scripts/precedent_backlog/supabase_io.py:226`: retries were
  removed in a function the law monitor also uses, so the monitor loses them
  at its next deploy; the commit speaks only of the precedent backlog.
  `add_files.py:53`: the last part of a long document can repeat text already
  sent, and a failure midway (140-144) leaves the earlier parts in the
  library.
- f5004050: half-edited comments left behind
  (`connector/tools/fillStandard.js:10-12`, `connector/app.js:126-127`,
  `connector/projectWrites.js:1-5`), and it stopped the Hub's chat from
  starting until ffeaf57b six minutes later.
- ae19d31d meets the standard.

### Could not check from here

- Signing in to the site (needs the password; item 6 above).
- Whether the main Anthropic key works, by a call of its own.
- The Supabase connector's own checks (login lapsed; item 7).
- The certificate fault's cause: it is on the relay droplet, which this chat
  has no login for.
- The WhatsApp Filer and Email Bot code against a repository (there is none).
- Edge function logs: none appeared in the log store in 24 hours.

### Ideas

1. A nightly health line that fails loudly: the law monitor (and each job)
   records `failed`, and rings the admin bell, when more than a set share of
   its sources or AI calls fail. Built in a day; proven when the next
   certificate or credit failure shows on the dashboard the same morning.
2. The file finder remembers the last request: "only Zorlu Solar, not
   Enerji" narrows the previous list instead of starting again (it found 0),
   and "Thanks bro!" is not run as a search. Two days; proven by replaying the
   4 December conversation.
3. One command that deploys every service whose server copy differs from
   main, and prints the differences first. One day; proven when this check
   reports no differences the day after a commit.

### Handed out

Nothing yet.

## How each check is done

- Code and GitHub: `git fetch`, `git status`, `git rev-list --left-right
  --count main...origin/main`.
- Server against GitHub: checksum every code file under `/opt/<service>` over
  ssh and compare with `git show HEAD:<path>`; a differing file is then
  compared with its older commits to tell "behind" from "edited by hand".
- Site: `vercel ls akla-interface --prod`, `vercel inspect <url>`, then fetch
  the live bundle and search it for a sentence from any uncommitted change.
- Server: `systemctl` state and restart counts, `journalctl` for 48 hours per
  service. Port 8094 (case law) is never touched.
- Database: `scripts/centre_control/supabase_read.sh` (read-only) for the
  notices, the logs and the job tables (`law_monitor_runs`, `law_watch_pages`,
  `intake_runs`, `intake_usage`, `intake_tray`, `document_index_jobs`,
  `mail_lookup_log`).
- Anthropic account: search the server's logs for "out of credit".
- Tests: `npm run typecheck`, `npm run build`, `npm run test:ai`.
