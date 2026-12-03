#!/usr/bin/env bash
# Switches the backup Anthropic key on for the firm's other services on the
# server, without changing their code. Run it on the server (deploy.sh puts
# anthropicFallback.js, anthropicFallbackInstall.js and anthropic_fallback.py
# in /opt/chat-service first). Safe to run again.
#
#  - Python services (law monitor, email watch, intake, WhatsApp filer): a
#    one-line .pth file in each one's Python environment loads
#    /opt/chat-service/anthropic_fallback.py when Python starts.
#  - Node services that are not part of the chat service (case law, meeting
#    recorder): a systemd drop-in makes Node load anthropicFallbackInstall.js.
#
# The key itself stays in one place, /opt/chat-service/.env
# (ANTHROPIC_API_KEY_BACKUP); every service here runs as the same account
# and reads it from there. A service is restarted only with RESTART=1.
set -euo pipefail
SRC=/opt/chat-service
PTH='import sys, importlib.util as _u; _s = _u.spec_from_file_location("anthropic_fallback", "/opt/chat-service/anthropic_fallback.py"); _m = _u.module_from_spec(_s); sys.modules["anthropic_fallback"] = _m; _s.loader.exec_module(_m)'

for f in anthropicFallback.js anthropicFallbackInstall.js anthropic_fallback.py; do
  test -f "$SRC/$f" || { echo "$SRC/$f is missing: deploy chat-service first"; exit 1; }
done
grep -q '^ANTHROPIC_API_KEY_BACKUP=' "$SRC/.env" || { echo "No ANTHROPIC_API_KEY_BACKUP in $SRC/.env"; exit 1; }

for venv in /opt/law-monitor/.venv /opt/emailbot/.venv /opt/intake-service/venv /opt/whatsapp-filer/.venv; do
  [ -x "$venv/bin/python" ] || { echo "skipped $venv (not there)"; continue; }
  site=$("$venv/bin/python" -c 'import site; print(site.getsitepackages()[0])')
  printf '%s\n' "$PTH" > "$site/anthropic_fallback.pth"
  "$venv/bin/python" -c 'import sys; m = sys.modules.get("anthropic_fallback"); assert m and m.backup_key(), "not loaded"' && echo "python ok: $venv"
done

for unit in caselaw-service transcription-relay; do
  [ -f "/etc/systemd/system/$unit.service" ] || { echo "skipped $unit (no such service)"; continue; }
  sudo mkdir -p "/etc/systemd/system/$unit.service.d"
  printf '[Service]\nEnvironment="NODE_OPTIONS=--import=%s/anthropicFallbackInstall.js"\n' "$SRC" | sudo tee "/etc/systemd/system/$unit.service.d/anthropic-fallback.conf" >/dev/null
  sudo restorecon -R "/etc/systemd/system/$unit.service.d" 2>/dev/null || true
  echo "node ok: $unit"
done
sudo systemctl daemon-reload

if [ "${RESTART:-0}" = "1" ]; then
  for unit in ${UNITS:-caselaw-service transcription-relay emailbot emailbot-web emailbot@ali-all emailbot@usama}; do
    sudo systemctl restart "$unit" && sleep 2 && echo "$unit: $(systemctl is-active "$unit")"
  done
else
  echo "Not restarted. Long-running services pick this up at their next restart (RESTART=1 does it now)."
fi
