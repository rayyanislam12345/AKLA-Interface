#!/usr/bin/env bash
# Puts the WhatsApp file finder on the Oracle VM, in a folder of its own
# (/opt/sharepoint-whatsapp). It touches nothing of the Filer, the email
# bridge or the chat service; it only imports the chat service's search
# modules (../chat-service/sharepointGraph.js, sharepointSearch.js,
# mailGraph.js, mailSearch.js) so its answers match the Hub's pages.
#
# The service is installed but left as it was: a first install does not
# start it (START=1 does), a running one is restarted with the new files.
# Linking the WhatsApp number is a separate, one-time step (see README.md).
set -euo pipefail
cd "$(dirname "$0")"

HOST="${CHAT_HOST:-opc@140.245.26.184}"
KEY="${CHAT_KEY:-$HOME/.ssh/oracle-ocr.key}"
DEST=/opt/sharepoint-whatsapp
UNIT=sharepoint-whatsapp.service

ssh -i "$KEY" "$HOST" "test -f /opt/chat-service/sharepointSearch.js && test -f /opt/chat-service/mailSearch.js" || { echo "The chat service on the server has no SharePoint or email search yet; deploy chat-service first."; exit 1; }

echo "Copying the service files…"
ssh -i "$KEY" "$HOST" "rm -rf /tmp/spwa && mkdir -p /tmp/spwa"
scp -q -i "$KEY" server.js bot.js people.js watchdog.js voice.js package.json env.example "$UNIT" "$HOST:/tmp/spwa/"
ssh -i "$KEY" "$HOST" "sudo mkdir -p $DEST/state && sudo mv /tmp/spwa/server.js /tmp/spwa/bot.js /tmp/spwa/people.js /tmp/spwa/watchdog.js /tmp/spwa/voice.js /tmp/spwa/package.json $DEST/ && sudo chown -R opc:opc $DEST && chmod 700 $DEST/state && (test -f $DEST/.env || install -m 600 /tmp/spwa/env.example $DEST/.env) && sudo install -m 644 -o root -g root /tmp/spwa/$UNIT /etc/systemd/system/$UNIT && sudo restorecon /etc/systemd/system/$UNIT && sudo systemctl daemon-reload && rm -rf /tmp/spwa && echo '  files and unit in place'"

echo "Checking dependencies…"
ssh -i "$KEY" "$HOST" "cd $DEST && PUPPETEER_SKIP_DOWNLOAD=1 PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=1 npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 && echo '  dependencies ok'"

if [ "${START:-0}" = "1" ]; then
  ssh -i "$KEY" "$HOST" "sudo systemctl enable --now $UNIT >/dev/null 2>&1; sudo systemctl restart $UNIT && sleep 3 && systemctl is-active $UNIT"
elif ssh -i "$KEY" "$HOST" "systemctl is-active --quiet $UNIT"; then
  echo "Restarting the running service…"
  ssh -i "$KEY" "$HOST" "sudo systemctl restart $UNIT && sleep 3 && systemctl is-active $UNIT"
else
  echo "Installed, not started (START=1 ./deploy.sh starts it)."
fi
