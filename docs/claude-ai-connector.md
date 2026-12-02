# The claude.ai connector ("AKLA Hub")

A lawyer can use the firm's material inside their own claude.ai. The Hub
runs a small MCP server with its own sign-in; claude.ai talks to it as a
custom connector. **It is read-only** (since 2 Dec 2026): it gives Claude
the firm's rules and style sheet, its drafting standards and packs, the
precedent library, the law library (Pakistani statutes) and each project's
documents, so that what Claude drafts or advises in the chat rests on how
the firm actually does it. Nothing in it saves, files, reviews or changes
anything in the Hub; Claude writes in the chat and the lawyer puts the result
where it belongs. Code: `chat-service/connector/`. Built 19 Oct 2026; the
saving, review, markup, upload and panel tools of 20 Oct – 1 Dec 2026 were
removed on 2 Dec 2026 (the owner's decision: the connector should feed
Claude, not link documents back to the Hub); their code is in git history
before that date and their documentation is kept under "History" below.

## For a lawyer: adding it

1. In claude.ai open **Customize > Connectors > Add custom connector**.
2. Name: `AKLA Hub`. URL: `https://aklachat.duckdns.org/mcp`. Add.
3. Click **Connect**. A sign-in page from the Hub opens: enter your Hub
   email and password, and the 6-digit code from your authenticator app if
   your account uses one. Then **Sign in and connect**.
4. Back in claude.ai, start a chat with the AKLA Hub connector turned on
   (the connectors button under the message box) and ask as you would ask
   the Hub's assistant: "what does section 199 of the Companies Act say
   about arm's length", "find our precedents on liquidated damages for
   delay", "list the M6 project's documents and summarise the latest
   concession agreement".

Only approved firm members can connect; an account awaiting approval is
refused at the sign-in page. The sign-in page says what the connector may
do: read. claude.ai runs read-only tools without asking. Your password stays on the Hub's server. The
connector stays connected for thirty days of use at a time; after that, or
after an administrator withdraws it, claude.ai asks you to sign in again.

## What it can do

Every answer carries the same `[Source n]` labels the Hub's assistant uses,
so Claude can cite what it relied on.

| Tool | What it does |
|---|---|
| `search_law_library` (query, act?) | Passages from the firm's law library: words and meaning, optionally within one Act; a query naming a section gets that section whole, first |
| `read_act_section` (act, section) | One section of an Act in full |
| `search_precedents` (query, document_type?) | Clause-level passages from the precedent library, at most three from one document |
| `list_projects` (includeClosed?) | The firm's projects with their ids, your starred projects first; open ones unless asked |
| `list_project_documents` (projectId) | A project's documents, every version with its id, the current one marked |
| `search_project_documents` (projectId, query) | Passages from a project's current documents |
| `read_document` (versionId, from?, chars?) | The plain text of one version, up to 20,000 characters a call, in slices; from the Hub's stored passages, or read from the file when it has none |
| `get_document_summary` (versionId) | The index card (what it is, parties, key dates, defined terms, outline, statutes mentioned), the proof check's counts and first findings, and what changed from the version before |
| `list_acts` () | Every law the firm's law library holds, by name, so the other law tools can be given the exact name |
| `get_act_outline` (act, from?) | The section numbers and headings of one Act in order, with its official link; in pages |
| `get_firm_rules` (task?, documentTypeId?) | The Hub's own rules for a draft, an answer or a review: search the precedents and the law library first, cite [Source n], quote a statute only from a passage in front of you, the house Markdown shape, a draft written in full; a draft also gets the firm's style sheet (the firm-wide one, or a kind of document's own with its documentTypeId) |
| `list_precedents` (documentType?, page?) | The precedent library by document type, each precedent with the path to give `read_precedent` |
| `find_precedent_clauses` (query, documentType?) | The Precedent tab's clause search: up to three excerpts from each precedent that matches; slower (up to about 12 seconds) and one search at a time |
| `read_precedent` (storagePath, from?, chars?) | A precedent's whole text, up to 20,000 characters a call, in slices |
| `get_project_overview` (projectId, from?) | A project on one page: client, sector, standing instructions, relevant laws, and each document's latest version with its index card and whether the Hub has read it |
| `list_document_types` (page?) | The firm's document types by category, 100 a page: which have a Word standard, which a drafting questionnaire (the type's own decisions, or the data file of its name), and which a style sheet and clause list of their own |
| `read_standard` (documentTypeId, from?, chars?) | A standard's text in slices, with the format rules the Hub drafts under |
| `get_clause_examples` (documentTypeId, heading, k?) | The firm's own versions of one clause from its precedents of a type, found by the clause's heading (then the headings the firm uses for the same clause, then a longer heading with the same words), up to five, each with its file and clause number and cut at 2,000 characters; no Voyage call. Needs migration 20261021090000_clause_bank.sql |
| `get_drafting_decisions` (documentTypeId, from?) | A type's drafting questionnaire as numbered decisions, with the options, the legal basis and when each is asked |
| `open_standard_for_filling` (documentTypeId, from?, paragraphs?) | The firm's Word standard opened for a fill: every paragraph with a blank numbered ¶n with its exact text, every heading and the paragraphs around each blank, the rest as gaps naming the ¶ numbers they hide (`paragraphs: "100-140"` reads any range, 200 at a time), the Hub's own fill instructions and operations protocol, and a templateHash the fill must echo; paged, the first page carrying the instructions; bracketed footnotes are said to be the firm's drafting notes, not slots; the standard is never changed |
| `list_skills` (from?) | The firm's own skills by name: what each is for, written in the Hub or uploaded as a Claude skill, whether it produces a document, who added it and when; in pages |
| `read_skill` (skillId, from?, chars?) | A skill's instructions (the SKILL.md body of an uploaded skill) in slices of up to 20,000 characters, with the files the skill carries named; its scripts and templates run only in the Hub |
| `check_text` (text, from?, documentTypeId?, styleSheet?) | The Hub's proof check on text Claude has written, before it is handed over: blanks, undefined and unused terms, broken cross-references, number/word mismatches, numbering gaps, by clause; with a documentTypeId (or a style sheet by name) also the wording check against the firm's style sheet, its findings after the proof check's; no model, nothing saved; up to 300,000 characters, in pages (the text is sent again with each page) |

Answers carry ids (projectId, versionId) for the next call and no
addresses back to the Hub: the lawyer works in the chat. The first eight tools live in
`chat-service/connector/tools.js`; the rest are modules under
`chat-service/connector/tools/` (its README gives the shape), loaded when
the connector starts, and `MODULE_TOOL_NAMES` in tools.js lists them for
the tests.

`find_precedent_clauses` runs the Precedent tab's search, which embeds the
question and the candidate paragraphs with Voyage (the firm's account is on
the free tier, three calls a minute). Voyage takes 64 paragraphs a request,
so the connector caps the pool at 64 (the Hub's own tab embeds up to 320,
six requests): a connector search is two Voyage calls, the question and
the pool. It also runs one at a time and tells a second caller to try again
in a moment; it rewrites the question with synonyms only when
`ANTHROPIC_API_KEY` is in the connector's environment.

It uses the assistant's own search (`chat-service/libraryTools.js`,
`retrieve.js`), so what it finds is what the Hub's chat would find.

## What it cannot do

It does not save, file, upload, review, mark up or change anything in the
Hub, and it does not open anything beside the chat: Claude writes in the
chat, as a Word file when the lawyer wants one, and the lawyer puts it where
it belongs. It does not see the Hub's chats or chat files. Also:

- It never changes anything: there is no saving, deleting or replacing
  tool at all.
- It does not see the Hub's **chats or chat files** (`ai-chat-files`),
  timesheets, clients' contact details or anything outside projects,
  documents, precedents, the firm's skills and the law library. A skill's
  scripts and templates run only in the Hub: `read_skill` gives the
  instructions, not a way to run them.
- Each tool call is on its own: source numbers start at 1 in every result
  (the Hub's chat keeps one numbering for a whole conversation).
- Case law is not included (the Hub's rule).
- Nothing is logged in the Hub about what a lawyer asked in claude.ai; the
  connector's journal records which tool was called by whom and how long it
  took, not the question.

## How it works

```
claude.ai ──https──> Caddy (aklachat.duckdns.org)
                        ├─ /mcp, /oauth/*, /.well-known/oauth-* ──> hub-connector  127.0.0.1:8095
                        └─ everything else                       ──> chat-service   127.0.0.1:8092
```

**Transport.** MCP over Streamable HTTP at `POST /mcp`, stateless: every
request gets its own MCP server, so a restart loses nothing and no session
table is needed. `GET /mcp` answers 405.

**Sign-in and tokens (OAuth 2.1).** The connector is its own authorization
server. claude.ai reads `/.well-known/oauth-authorization-server` and
`/.well-known/oauth-protected-resource`, registers itself at
`POST /oauth/register` (dynamic client registration; public client, PKCE
S256 required), sends the lawyer to `GET /oauth/authorize`, and exchanges
the code at `POST /oauth/token`. The authorize page is a server-rendered
form (`connector/pages.js`): email, password, authenticator code, and a line
naming the address the lawyer will be sent back to. The server signs the
lawyer in against Supabase Auth with the publishable key exactly as the site
does (`signInWithPassword`, then the TOTP challenge when the account's next
assurance level is aal2), checks `is_firm_member` (profiles with
`status = 'approved'`), drops that throwaway Supabase session with a *local*
sign-out (the lawyer's own Hub sessions on their laptop and phone are never
touched), and issues its own tokens:

- access token `akh_t_…`, one hour; refresh token `akh_r_…`, thirty days,
  rotated on every use in one conditional update. A rotated refresh token
  presented again within 60 seconds (a lost response, two conversations
  refreshing together) gets a fresh pair in the same sign-in; presented
  later, it counts as leaked and the whole sign-in is revoked at once.
  Authorization code `akh_a_…`, five minutes, single use.
- A client may only register redirect addresses on `claude.ai` or
  `claude.com` (and their subdomains; `CONNECTOR_REDIRECT_HOSTS` to change),
  so the firm's sign-in page cannot be pointed at an outsider's address.
  `http://localhost` is accepted only with `CONNECTOR_ALLOW_LOOPBACK=1` on a
  dev box. One scope is granted, `hub:read` (search and read); the 401
  challenge and the discovery documents name it alone. `hub:write`, which
  used to let a tool save into projects, is still recognised so a token or
  client registered with it keeps working, but it grants nothing now.
- Only SHA-256 hashes are stored, in `connector_clients`,
  `connector_auth_codes` and `connector_tokens`
  (`supabase/migrations/20261019150000_connector_tokens.sql`, service role
  only). No Supabase JWT is ever sent to claude.ai.
- The sign-in form is rate-limited: five failures per email *and address*,
  twenty per address, in fifteen minutes (an outsider posting wrong
  passwords for a partner's email locks out only their own address);
  registrations thirty an hour per address. Every refusal is logged with
  the email and address.
- On every `/mcp` call the bearer token is checked (cached a minute) and
  the firm membership asked afresh (one `is_firm_member` call, as the site
  pays on every query); every refresh asks too and ends the sign-in when the
  answer is no. An approval withdrawn on the Team page cuts the connector
  off on the next request.

**Data scoping.** Tools run with the service role and apply the Hub's rule
for a firm member: every approved member sees every project, document,
precedent and Act, as the site does. `list_projects` hides closed projects
unless `includeClosed` is true. Results are text, at most 30,000 characters.

## Administrators

Withdraw one person's access (they will be asked to sign in again; an
access token already in the minute's cache keeps working for up to a
minute, every refresh is refused at once):

```sql
update public.connector_tokens set revoked_at = now()
 where revoked_at is null
   and user_id = (select id from auth.users where email = 'name@akla.com.pk');
```

Withdraw everyone (after a suspected leak, or to force a fresh sign-in):

```sql
update public.connector_tokens set revoked_at = now() where revoked_at is null;
```

Removing a person's approval on the Team page (profiles.status) also stops
the connector on their next request, with no SQL.

See who is connected (`rotated_at` marks a refresh token already replaced
by its successor):

```sql
select u.email, t.kind, t.created_at, t.last_used_at, t.expires_at
  from public.connector_tokens t join auth.users u on u.id = t.user_id
 where t.revoked_at is null and t.rotated_at is null and t.expires_at > now()
 order by t.created_at desc;
```

Prune old rows (codes a day past expiry, tokens a week past): `select public.connector_prune();`

What the connector saved while it could (until 1 Dec 2026) is in
`public.connector_actions`; nothing writes to it now.

**Rotating.** The connector has no signing key to rotate: tokens are random
and stored hashed. To rotate the Supabase keys, change them in
`/opt/chat-service/.env` and `sudo systemctl restart hub-connector` (and
chat-service, index-worker). To make every lawyer sign in afresh, run the
"withdraw everyone" line. To start again completely (new client ids too):
`delete from public.connector_clients;` (cascades to codes and tokens);
each lawyer then removes and re-adds the connector in claude.ai.

**Settings** (`hub-connector.service`): `CONNECTOR_PORT` (8095),
`CONNECTOR_ISSUER` (`https://aklachat.duckdns.org`; the issuer in the
discovery documents and the resource claude.ai asks for),
`CONNECTOR_REDIRECT_HOSTS` (comma-separated; default `claude.ai,claude.com`),
and `CONNECTOR_ALLOW_LOOPBACK` (never on the VM). The rest comes from
`/opt/chat-service/.env`. (`CONNECTOR_HUB_URL` and `CONNECTOR_APPS` belonged
to the removed tools and are ignored now.)

**Logs:** `sudo journalctl -u hub-connector -f`. One line per sign-in,
registration and tool call (tool, user id, length, milliseconds), and a
line for every refusal with its reason.

## Deploying (manual, in this order)

1. **Migrations.** Apply `supabase/migrations/20261019150000_connector_tokens.sql`
   to the project (SQL editor or the management API). Safe to run twice.
   Until it is applied, the connector starts but every registration and
   sign-in fails with "Could not save…" in its journal. Then
   `supabase/migrations/20261020100000_search_project_content_as.sql`,
   which gives `search_everything` its search as the signed-in lawyer (the
   site's own `search_project_content` becomes a wrapper around it; also
   safe to run twice). Until it is applied `search_everything` answers with
   a sentence naming the migration and every other tool works. Confirm with
   `select has_function_privilege('service_role', 'public.search_project_content_as(uuid,text,uuid,text,boolean,integer,integer)', 'execute');`
   The later connector migrations (connector_writes, connector_change_rows)
   served the removed tools; they are harmless where applied and not needed.

2. **Code.** From the repo, `chat-service/deploy.sh`. It copies
   `connector/*.js` and `connector/tools/*.js` to
   `/opt/chat-service/connector/` (with `firmRules.js`,
   `documentInsight.js` and `versionChanges.js` at the service root), installs
   `hub-connector.service` (install + restorecon, as for the index worker),
   runs `npm install` (which adds `@modelcontextprotocol/sdk` and `zod`), and
   restarts chat-service, index-worker and hub-connector. The last lines
   print both health checks and a NOTE if Caddy is not routing yet.
3. **Caddy.** Replace the `aklachat.duckdns.org` block in
   `/etc/caddy/Caddyfile` on the VM with the one in `chat-service/Caddyfile`
   (the `@connector` matcher sends `/mcp`, `/oauth/*` and the two
   `.well-known` paths to 8095; everything else stays on 8092). Then:
   One command does this, with a backup and a validate: `bash chat-service/caddy-connector.sh`.
   Otherwise, by hand:
   `sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy`.
4. **Check.** `curl -s https://aklachat.duckdns.org/.well-known/oauth-authorization-server`
   should return the JSON with `"issuer":"https://aklachat.duckdns.org"`;
   `curl -s -X POST https://aklachat.duckdns.org/mcp` should return 401 with a
   `WWW-Authenticate` header. Then add the connector in claude.ai (steps
   above) with your own account and run one search.

Rolling back: `sudo systemctl disable --now hub-connector`, restore the
Caddy block, reload Caddy. The tables can stay.

## What cannot be known until it runs on the VM

- Which exact OAuth steps claude.ai's connector client takes in October
  2026 (whether it registers once per user or once per workspace, whether
  it sends `resource`, which redirect URI it registers). The server follows
  the published specification (RFC 8414, 9728, 7591, PKCE S256, refresh
  rotation) and accepts both public and confidential clients, so it should
  not matter; the journal shows what arrived if it does. One thing to watch:
  the redirect URI claude.ai registers must be on `claude.ai` or
  `claude.com`. If the journal shows a registration refused with
  `invalid_redirect_uri` naming another host, add that host to
  `CONNECTOR_REDIRECT_HOSTS` in `hub-connector.service` and restart.
- The 401 challenge names `/.well-known/oauth-protected-resource/mcp`
  (the RFC 9728 path-inserted form for a resource at `/mcp`); the root
  document is served too for a client that looks there first.
- Whether claude.ai's edge reaches the VM quickly enough for a search: the
  Hub's search returns within 12 seconds (its deadline); a document read
  from the file can take longer for a scanned PDF. If claude.ai times out,
  lower the chunk asked for or wait for the index worker to read the file.
- The SDK (`@modelcontextprotocol/sdk` 1.32.1, `engines >= 18`) was run
  here on Node 26; the VM has Node 20.20. The grep for Node 22-only
  builtins is clean in our code; the SDK's own `dist` was checked for the
  same names and uses none. The first start on the box is the proof.
## History: the writing tools (20 Oct – 1 Dec 2026)

Everything below describes tools and pages that were **removed on 2 Dec
2026** and no longer exist on the connector: saving and uploading into
projects, filling the Word standard on the server, tracked-change markup,
the server-side review, housekeeping, the side pane and the "Open in Hub"
addresses, and the MCP Apps changes panel. It is kept because the code is in
git history and the design decisions are recorded here.

### Saving from claude.ai

The sign-in page says what the connector may do: read, and save into
projects. The tools marked "saves" in the table below are the ones that
change anything: two file what Claude wrote (`save_note_to_project` as a
Markdown file, `save_draft_to_project` as a Word file in the house format),
one fills the firm's own Word standard and files the result
(`fill_standard_to_project`, see "Drafting from the firm's standard"
below), and six are small housekeeping (a project's standing instructions,
a version's label, a document's title or status, an empty document record,
a re-read of a version). What to expect:

- **It asks first.** claude.ai asks you ("Allow once / Always allow")
  before each of these runs. In claude.ai's Research mode tools run
  without asking, so under the connector's **Tool permissions** set the
  saving tools to **Needs approval**.
- **Nothing is deleted or overwritten.** A save is always a *new* version
  number under your name, labelled "saved from claude.ai" with the date
  (you can give your own label); if a colleague saved a newer version in
  the meantime, yours is refused with "A newer version exists" rather than
  buried. There is no delete tool. The housekeeping tools replace one
  field (a label, the instructions) and say what the old value was.
- **Every save is recorded.** Who, which tool, which project, document and
  version, when, and whether it went through; never the text itself.
  Administrators can see the record.
- **Caps.** 30 saves an hour and 200 a day per person; the 31st in an hour
  is refused with one sentence. Only saves that went through count: a
  refused or failed attempt is on the record but does not use up the
  allowance. The Hub itself has no such limit.
- A version saved from claude.ai is your own filing: it is not marked as
  AI-generated, the Hub's search finds it like any other, and saving is
  filing, not legal approval.
- A connection made before saving existed is read-only until you remove
  the connector and add it again.
- **Drafting goes through the Hub** (the owner's decision, 22 October
  2026): every firm document Claude drafts in claude.ai is filed in a
  project, never left only as a file in the chat:
  `fill_standard_to_project` when the type has a standard or pack,
  otherwise `save_draft_to_project`, and `upload_file_to_project` for a
  file Claude built in its code sandbox (with a skill). The firm skills
  that make documents (legal-summary, akla-dd-format, akla-findings-pack,
  akla-presentation) say the same in their "Filing" section.

### Files from the chat into a project

Attach a Word draft (or a PDF, a spreadsheet, a deck, an image, a text
file) to a claude.ai chat and ask Claude to file it, mark it up or review
it. Claude calls `upload_file_to_project`, which gives it a one-time upload
address on the connector (`https://aklachat.duckdns.org/mcp/upload/…`) and
the `curl` line to send the file from its code sandbox. If the sandbox
cannot reach the network, Claude gives you the address instead: open it,
drop the file on the page (it works on a phone too), and the page says
when it is filed. Either way the file becomes a new document, or the next
version of the one Claude named, under your name, labelled "Uploaded from
claude.ai" with the date; `get_upload` then gives Claude the version's id
and "Open in Hub" address so it can go straight on.

- The address is yours alone, for that project, document and file name;
  it works once, for half an hour. No sign-in on the page: the address is
  the key (the owner's decision, 22 October 2026). A file of another kind
  than the name says is refused and the address stays usable.
- Up to 50 MB (Supabase Storage's limit). Word, PDF, Excel, PowerPoint,
  images and text; anything else is refused. Images and old .doc/.ppt
  files are stored but not read for search, as on the Hub.
- A small file (up to 1 MB) can also be sent inside the tool call itself
  (`contentBase64`), filed at once.
- Uploads count toward the same caps and are recorded like every other
  save. A connector restart (every deploy) voids an address not yet used;
  a file that already arrived is still found by `get_upload`.

### Drafting from the firm's standard

Where the firm has a Word standard for a document type (a concession
agreement, say), ask for the document from the facts you have: "Draft a
concession agreement for the Hyderabad bypass from these facts". Claude
opens the standard itself (`open_standard_for_filling`: the same file the
Hub drafts from, its blanks numbered, with the Hub's own fill instructions),
asks you the firm's drafting questions for that type one at a time (the
listing tells Claude to ask before any fill), reads any part of the
standard the listing left out when a change belongs there, and then, once
you say which project and title to file under and claude.ai has asked you
to allow it, fills the real standard and files the result as version 1 of
a new document in the project (`fill_standard_to_project`). One fill runs
on the Hub at a time; a second is told to try again in a minute.
Open it in Word: your facts are in the right slots, every value you did not
give is still `[●]`, each open point is an "AKLA Comments" note in the
margin, and the numbering, styles, headers and contents page are as the
firm set them. The reply names any slot it could not fill and why. The
standard in the library is never changed; if an administrator replaced it
between the opening and the fill, the fill is refused and Claude opens it
again. The filed version is your own filing, labelled "Drafted from the
firm's standard in claude.ai" with the date.

Before it saves, the fill is checked against the standard's own format
(the same check the Hub runs, `formatFingerprint.js checkFormat`): styles,
numbering, page set-up, headers and footers (a blank such as the RFP's
project name in its running header, and any header line the fill targets,
may be filled), the formats in use, each paragraph's font and size, and no
typed clause numbers. A match adds "Format matches
the firm's standard (<file name>)." to the reply. A fill that differs is
not saved, is recorded as refused, and the reply lists what differs; ask
again without the change that caused it (a typed "1.1" is the usual one).

#### The firm's packs (letters, memos, opinions and other wave-1 kinds)

Twelve kinds of document now have a firm pack as their Word standard
(`scripts/drafting-packs/README.md`): letter / notice, research memo,
legal opinion, client proposal, meeting minutes, certificate / consent /
NOC (shell packs: the firm's fixed parts and one example of each kind of
paragraph; the body is written fresh) and board resolution, amendment,
escrow, IE, IA and framework agreements (form packs: the firm's settled
text with blanks). `list_document_types` and `read_standard` say which
types have one. For those, `open_standard_for_filling` adds the pack's
paragraph kinds ("KINDS YOU CAN WRITE: …"), the instructions for its mode
and, for a shell, which blank paragraph is a fixed part to fill and which
an example to remove; a shell is listed whole. `fill_standard_to_project`
then also takes `write` (paragraphs of a named kind, in the firm's own
look), `repeat_block`, `add_row` and `remove_block`, passes the pack's
kinds to the engine, and runs the same format check: "draft a letter to
the PD on …" comes back as the firm's letter with the Ref, Dated, To and
Subject filled, the body written in the letter's own paragraph and (a)
formats, and the examples gone. A clause the firm's precedents do not
have carries the AKLA comment "New clause — not in the firm's precedents:
<why>". `save_draft_to_project` no longer saves a document of a pack type
(the type named, the existing document's type, a title such as "Letter to
…" or a letter's Ref / Subject / salutation lines): it answers with one
sentence pointing to `open_standard_for_filling` and
`fill_standard_to_project`, and saves nothing. Notes and other kinds save
as before.

#### How the firm writes, and the parts it always has

Every kind of document with a pack (and the Concession Agreement and the
RFP) has a style sheet, a clause list and drafting decisions
(`chat-service/draftChecks.js`, the same words the Hub's own fill turn
uses). `open_standard_for_filling` gives all three on its first page: how
the firm writes (defined terms bold in brackets without quotation marks,
"thirty (30) days", "October 19, 2026", "Section 2.1 (The Appointment)",
British -ise spelling, no government or province named), the clause list
in the firm's order (each part always, optional or turned on by a
decision) and the decisions in a few lines. `get_clause_examples` gives the
firm's own versions of a clause by its heading. `get_firm_rules` with
`task: "draft"` carries the firm-wide style sheet, and with a
`documentTypeId` that kind's own. `check_text` with a `documentTypeId`
checks wording against the style sheet as well as the proof check.

When a fill or a mark-up is filed, three things happen in the same pass:
a heading not on the clause list gets the AKLA comment "New clause — not
in the firm's precedents: …" if Claude did not give it one; each wording
point in what Claude wrote (never the standard's own words) becomes an
AKLA comment, at most 20 a call, with a line in the reply; and the clause
list is checked. A part the firm always has that is missing refuses the
filing, exactly as format drift does, naming its id: a shell pack's draft
(a letter, a memo) must have every such part; a form, or a mark-up, must
only not take one out. Once the lawyer confirms the part may be left out,
Claude sends the same changes again with `confirmedOmissions` (the ids the
refusal named) on `fill_standard_to_project` or `apply_tracked_changes`.
Wording points and new clauses never stop a filing.

### Marking up a document

Open the client's draft in the Hub drawer beside the chat and highlight
the clause: the drawer puts the words and the version's id ("versionId:
…") into the chat. Without a highlight, "Copy for Claude" gives Claude the
version and you name the clause. Then say what you want in plain words: "cap liability at fees
paid", "comment on this that the indemnity is one-sided". Claude finds the
paragraphs you highlighted (`show_document_paragraphs`; spacing, curly
quotes and clause numbers do not matter, and a passage over several
paragraphs is found whole), tells you what it will change, and once
claude.ai has asked you to allow it, writes the changes into your own Word
file (`apply_tracked_changes`): each change a tracked change by "AKLA AI",
each remark a margin comment by "AKLA Comments", nothing accepted, the
styles, numbering, tables and headers as they were. The result is filed as
the next version of the same document, labelled "Marked up in claude.ai"
with the date; the version you highlighted is unchanged. The reply ends
with an "Open in Hub" link: open it in the drawer, and the new version's
Changes list shows each change with its before and after, for you to
accept or reject one by one (or open the file in Word and decide there).
If a colleague filed a newer version, or a change was decided in the Hub,
between the reading and the mark-up, nothing is saved and Claude reads the
document again. Ask for more changes on the marked-up version and the ones
still waiting travel with it to the next version. When everything is
decided, ask for a clean copy (`make_clean_copy`): a further version with
AKLA AI's changes as you decided them (a rejected one stays out), other
people's tracked changes and the margin comments left for you. It is
refused while a change is still waiting, unless you say to accept them all
as they stand.

### Seeing the document beside the chat

The companion (`hub-companion/`) is a small Chrome extension that watches
a claude.ai chat for the connector's "Open in Hub" links and shows that
page of the Hub in the browser's side panel, so the document, project or
chat sits beside the conversation instead of in another tab. It puts an
"open beside" button next to each link, opens the newest one on its own,
and has a toolbar button for pasting a link by hand. The panel is the real
Hub page, signed in once inside the panel: version compare, Checks and
What changed, accept and reject, drop a file in, download a copy.

**Embed mode.** The panel opens a page with `?embed=1` on any `/ai` route
(`/ai/d/<versionId>`, `/ai/p/<matterId>`, `/ai/c/<threadId>`). In that
mode the workspace has no sidebar: a one-line header names the place and
offers "Open in the Hub", which opens the same page in a new tab without
the mode. The choice is kept in `sessionStorage` (`hub-embed`), so links
inside the workspace keep it; `?embed=0` switches it off. Links to the
site's own pages ("Open on Project Hub", "open project") open the ordinary
Hub in a new tab, because those pages are not built for a 360px panel. The
sign-in page works inside the panel and comes back to the embedded page
afterwards (`/auth?next=<route>&embed=1`, written by `ProtectedRoute`).
Being inside a frame is only a hint; the query parameter is the switch.
Code: `src/lib/embedMode.ts`, `src/ai/layout/AiLayout.tsx`.

**Framing.** Only the Hub itself and the companion may frame the Hub.
`vercel.json` sends `Content-Security-Policy: frame-ancestors 'self'
chrome-extension://djjhabnppnfpboomokbikdjdoimgogdp` on every path (next to
the catch-all rewrite). That id is fixed by the `key` field in
`hub-companion/manifest.json`, so every unpacked install and every machine
gets the same one; nothing else can show the Hub's sign-in page inside a
frame of its own. If the Chrome Web Store ever assigns a different id (the
`scripts/package.sh --no-key` route), the header must name that id too, or
the panel shows Chrome's grey "refused to connect" page instead of the Hub
(the companion's README describes the symptom). Check after a deploy with
`curl -I https://akla-interface.vercel.app/ai` that the header is there.
(`vercel.json` is JSON, so this note lives here and not in the file.)
Chrome partitions a framed site's storage by the framing site, so the
panel's sign-in is separate from the lawyer's own Hub tab: once in the
panel, once in the tab, each kept until it expires. If the browser blocks
that storage altogether (third-party cookies off), the Hub keeps the
session in memory for as long as the panel page lives and asks for the
password again next time (`src/integrations/supabase/client.ts`).

**The document inside the claude.ai page (built 20 Oct 2026).** By default
the companion shows the Hub in a drawer inside the claude.ai tab
(`hub-companion/pane.js`), on the right, resizable, pushing the chat over
or sliding over it; Chrome's side panel remains as a setting. Each
conversation remembers its last Hub page. The Hub is framed with
`?embed=1&host=companion`: it drops its own header and posts its address
and name to the companion (`postToCompanion` in `src/lib/embedMode.ts`,
to the companion's fixed origin only), and takes the chat's colour theme
from `aiTheme` or a `companion:theme` message. Because the drawer's frame
sits under claude.ai, `vercel.json` names `https://claude.ai` in
`frame-ancestors` beside the extension's id. The drawer keeps its own Hub
sign-in (the browser partitions it under claude.ai), so a lawyer signs in
once in the drawer and once in Chrome's side panel if they use both.

### Trial: changes panel inside Claude's replies

A one-day trial of **MCP Apps** (interactive panels Claude draws under a
tool's reply), to find out whether the Claude desktop app, claude.ai and
the mobile apps show a custom connector's panel. The desktop app runs no
browser extension, so this is the only way the companion's experience
could reach it. Off unless `CONNECTOR_APPS=on`; with it off the connector
is exactly as before (same tools, nothing new declared).

What the trial adds (`chat-service/connector/apps.js`,
`connector/tools/changesPanel.js`, `connector/tools/documentPanel.js`, the
pages in `connector/changesPanelHtml.js` and `connector/documentPanelHtml.js`):

| Tool | Panel |
|---|---|
| `list_changes` (versionId) | The version's tracked changes (clause, before → after as a word diff, reason, state) with **Accept** / **Reject** on each, **Accept all** / **Reject all** (asks for a second click), **Open in Hub**, **Full screen** |
| `decide_changes` (versionId, decisions [{ id, decision: accept or reject }]) — saves | What the panel's buttons call through Claude; also callable by Claude on the lawyer's word. The Hub's own Changes-list decision (the version's file is never rewritten), recorded and capped like every save; a document that changed meanwhile is refused in one sentence |
| `apply_tracked_changes` (unchanged) | The same changes panel for the version it just filed |
| `open_document_panel` (versionId) | The document's text to read (full screen if wanted); select a passage, or tap a paragraph's number, and **Ask Claude about the selected text** puts the same quoted passage the Chrome companion builds into the chat |

Every reply keeps its full text, so where no panel shows nothing is lost.
The document panel draws the text itself rather than framing the Hub's
page: Claude does not allow a frame inside a panel (see the findings in
the trial's report). A sign-in without saving sees the changes panel
without buttons.

**Switching it on** (on the VM, after deploying the code):

1. Add `CONNECTOR_APPS=on` to `/opt/chat-service/.env` (or uncomment
   `Environment=CONNECTOR_APPS=on` in `hub-connector.service`, then
   `sudo systemctl daemon-reload`).
2. `sudo systemctl restart hub-connector`, then
   `sudo journalctl -u hub-connector -n 3 --no-pager -o cat` should end
   with `MCP Apps trial ON (changes panel)`.
3. In claude.ai, **remove and re-add** the AKLA Hub connector (Settings →
   Connectors). Claude keeps a connector's tool list, so without this the
   new tools and their panel links are not seen. The connector's page should
   then count some tools as interactive.

**Switching it off:** remove the line (or set `CONNECTOR_APPS=off`),
restart, and remove and re-add the connector. Nothing in the database
depends on it; decisions already made stay made.

**What to try**, in a new chat with the connector on, on each surface
(Claude desktop app first, then claude.ai in a browser, then the iOS or
Android app; mobile shows a connector only after it was added on web or
desktop):

- "List the changes on versionId `<a marked-up version>`" (any version
  `apply_tracked_changes` filed; the Hub's Changes tab shows which have
  them). Success: under the reply, a bordered AKLA card with the change
  cards and buttons, in the chat's light or dark theme. Press **Accept** on
  one: Claude may ask "Allow once / Always allow" first (it is a saving
  tool); then the card turns Accepted and the counts move. Check the Hub's
  Changes tab shows the same decision. Try **Open in Hub** and **Full
  screen**.
- "Mark up clause 3 of `<a Word version>` to cap liability at fees paid"
  (the usual mark-up): the panel should appear under the filing reply.
- "Open `<a document>` in a panel": select two lines, press **Ask Claude
  about the selected text**. Note whether the quoted passage lands in the
  message box for you to finish (expected) or is sent at once.

**Record for each surface:** whether the panel appeared at all (or only the
text), whether the buttons worked, whether Claude asked permission before
each decision, whether Full screen and Open in Hub worked, and whether the
passage reached the message box. If a panel is blank, the desktop app's
Help → Troubleshooting → Enable Developer Mode, then Cmd+Option+I, shows
the panel's frame and its console. A panel that never appears on any
surface while the text does is the known open problem with custom
connectors' panels (anthropics/claude-ai-mcp issue 61), not a fault here;
an organisation setting (`disableNonessentialServices` on Claude Desktop)
or a network block on `*.claudemcpcontent.com` also hides every panel.

#### How the writes worked

**Writes** (`connector/projectWrites.js`). Every saving tool is marked for
claude.ai as not read-only *and* destructive (`WRITE` in `app.js`), so
claude.ai asks before every call ("destructive always prompts" is the only
documented rule; whether a merely not-read-only tool prompts is checked
live on the first save, after which the new-version-only saves may be
relaxed). Each one: re-checks the sign-in afresh (the token row by its
hash, not the minute's cache), counts the person's writes in
`connector_actions` (the rows with outcome `saved` or `done`, plus the
writes this process has begun and not yet recorded, so several calls in
one claude.ai turn cannot slip past the cap together: 30 in the last hour,
200 in the last day; the 31st is refused with one sentence; the counts
survive a restart because they live in the table), uploads the file to
the `matter-documents` bucket under the site's own path shape, calls
`save_document_version_as` as the lawyer
(migration `20261020120000_connector_writes.sql`: the site's
`save_document_version` with the user id as a parameter; the site's
function is now a wrapper around it), takes the upload back if the
function refuses, and writes one `connector_actions` row (who, tool,
project, document, version, label, outcome, when; never the text). The
version is the lawyer's own filing: `uploaded_by` is them,
`is_ai_generated` is false so the Hub's meaning search finds it, and the
label says "saved from claude.ai". Indexing is queued by the database
trigger on `document_versions`, as for a save on the site. Any firm member
may save into any project (there is no per-project membership on the Hub);
the record is the control.

**Housekeeping writes** (`connector/tools/housekeeping.js`). The six small
writes (instructions, label, title, status, an empty record, a re-read)
pass the same gate (`checkCaps`: the sign-in afresh, then the caps) and
leave the same `connector_actions` row, but write what the site's own page
writes rather than a version: `matter_context` upserted on `matter_id` with
`updated_by`, `document_versions.label`, `matter_documents.title` or
`.status` (the `document_status` enum; never `document_type_id`), a
`matter_documents` row with `created_by`, or the `enqueue_index_job`
function. A refusal before the statement (not found, same value, too long)
is recorded as `refused`, a database error as `failed`. None needs the
connector-writes migration beyond the `connector_actions` table.

