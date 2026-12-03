# WhatsApp file finder

A WhatsApp number that firm members message to get a file from the SharePoint Data Room. They describe the file in plain words. The number runs the same search as the Hub's **Search SharePoint** page, replies with what it found and why, and sends the files themselves as WhatsApp documents.

It is kept apart from the firm's other WhatsApp links on the server (the Filer's readers and the email watch's bridge). It has its own folder (`/opt/sharepoint-whatsapp`), its own WhatsApp session, its own port (127.0.0.1:3792) and its own systemd unit (`sharepoint-whatsapp`). It shares only the chat service's search code (`../chat-service/sharepointGraph.js` and `sharepointSearch.js`) and reads the SharePoint app's keys and the AI key from the files those services already use. It reads SharePoint and writes nothing there.

## What a person sees

- **Someone on the list** writes "our comments on the KPT direct agreement". The number replies "Looking through the Data Room…", then sends the list of files found, each with its folder and a line on why it fits. The strong matches (up to three) follow as documents.
- **Picking from the list:** "2", "send 1 and 3" or "all" sends those files from their last list (up to 12, the whole list). The list is remembered for two hours.
- **Files that cannot go as documents:** a file over 20 MB, or one that fails to download, is sent as its SharePoint link instead.
- **Messages it handles specially:** "hi" or "help" gets the instructions. "Thanks" and "ok" get no reply. A picture or other attachment gets "type the file you are looking for".
- **Voice notes:** a request can be spoken, in English, Urdu or a mix. The recording is sent to Deepgram (the meeting recorder's transcription service, its key read from `/opt/transcription-relay/.env`), a request with Urdu in it is put into English by the AI model, and the bot replies "I heard: …" before searching so the person sees what was understood. A voice note is only ever a search or a pick from the last list, never an owner's command. Notes over 2 minutes are declined. A stranger's voice note is not fetched. `VOICE_KEYTERMS` (comma separated) adds names to listen for.
- **Anyone not on the list** gets no reply at all, so a stranger learns nothing.

## Emails

A request that says it is for an email ("the email where KPT sent its comments", "what Usama emailed ADB in March", "correspondence with Zorlu on fees") is searched for in the firm's Outlook mailboxes instead of SharePoint. It is the same search as the Hub's **Search Email** page, over the same mailboxes: the Hub's @akla.com.pk accounts plus `MAIL_EXTRA_MAILBOXES` (akla@ and billings@), read from the chat service's settings.

- The reply lists every email found (up to 12): its subject, who sent it and when, the names of the documents attached to it, and a line on why it fits. Nothing is sent yet.
- **Picking:** "2", "1 and 3" or "all" sends each picked email (up to five at once). It arrives as a message with the sender, recipients, date and the email's own text. Earlier emails quoted below it in the thread are left out, except when the email is a forward or a one-line "FYI". Each attachment follows as a document.
- An attachment over 20 MB, or one that fails, is not sent. The reply says so and names whose Outlook holds it.
- **Who may ask:** email reaches every firm mailbox, so being on the list is not enough. Owners always may. An owner lets someone on the list in to it with `email on 0300 1234567`, and stops them with `email off 0300 1234567`. `list` shows who can. Anyone else who asks for an email is told it is not open to them.
- **Record:** every email search, every email sent and every attachment sent is one row in the Hub's `mail_lookup_log`, beside the page's own lookups. These rows carry `channel` = `whatsapp` and the sender's `phone`. They are also written to `state/requests.jsonl`.

## Who may ask

Owners are set on the server in `/opt/sharepoint-whatsapp/.env` as `OWNER_NUMBERS=03001234567,03007654321`. They manage everyone else by messaging the number:

- `add 0300 1234567 Areen Khan`
- `remove 0300 1234567`
- `email on 0300 1234567` / `email off 0300 1234567`: let someone on the list search the firm's email, or stop it
- `list`: who is on the list (and who can search email), and who messaged without being on it

The list is kept in `state/people.json`.

## Limits

These are set in `bot.js`, `LIMITS`:

- 30 requests per person per day.
- One search at a time per person, and two at once across everyone.
- A message older than ten minutes is not answered, so a restart does not reply to a backlog.
- If the WhatsApp link hangs while starting, or stays disconnected, the service restarts itself (`watchdog.js`): after 3 minutes the first time, then 6, 12, 24 and 30 minutes if restarts are not helping, and back to 3 once it has linked. A link waiting for its QR to be scanned is left alone. The log says `watchdog: ... restarting the service`.

## Record

Every request, every file sent and every list change is one line in `state/requests.jsonl`: who asked, what they asked, what was found, what was sent, what went as a link and what failed.

## Deploying and linking

1. `./deploy.sh` installs or updates the service. A first install does not start it; `START=1 ./deploy.sh` starts it and turns it on at boot.
2. Put the owners' numbers in `/opt/sharepoint-whatsapp/.env`.
3. Start the service. Open the QR, then scan it from the bot phone: WhatsApp → Settings → Linked devices → Link a device. The QR can be opened two ways:
   - Copy `state/qr.png` from the server.
   - Run `ssh -L 3792:127.0.0.1:3792 …` and open http://127.0.0.1:3792/qr.png.
4. To link with a typed code instead of a QR, set `BOT_PHONE=` to the bot's own number. The code then appears in the log (`journalctl -u sharepoint-whatsapp`) and in `/health`.
5. `curl http://127.0.0.1:3792/health` shows `"state":"ready"` and the linked number once it is in.

The link is a WhatsApp Web session, as the Filer's are, not WhatsApp's official business service. Use a SIM kept for this alone: a linked number that behaves like a bot can be blocked by WhatsApp, and a personal number would mix the bot's replies into that person's chats.

## Tests

`npm run test:ai` from the project root runs `tests/bot.test.js` (no phone, no SharePoint, no Outlook, no AI).
