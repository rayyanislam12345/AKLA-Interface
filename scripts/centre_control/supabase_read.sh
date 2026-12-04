#!/bin/bash
# Read-only database access for the Centre Control daily check, for when the
# Supabase connector's login has lapsed. Runs on the laptop only: it uses the
# Supabase command-line login kept in the macOS keychain, and never prints it.
#
#   supabase_read.sh "select ..."        one SQL statement, sent as read-only
#   supabase_read.sh -g advisors/security   a GET on the management API
#     (also advisors/performance, and analytics/endpoints/logs?sql=... where
#     every log sits in one table `logs` with a `source` column)
#
# Exits 2 when there is no login in the keychain (run `supabase login`).
PROJECT_REF=mhdufgphzalrzhzplbzf
MANAGEMENT_API="https://api.supabase.com/v1/projects/$PROJECT_REF"
REQUEST_TIMEOUT_SECONDS=90
RAW=$(security find-generic-password -s 'Supabase CLI' -w 2>/dev/null) || { echo "no Supabase CLI login in the keychain"; exit 2; }
# The command-line tool stores the token base64-encoded behind a fixed prefix.
TOKEN=$(printf '%s' "${RAW#go-keyring-base64:}" | base64 -d 2>/dev/null); [ -z "$TOKEN" ] && TOKEN="$RAW"
if [ "$1" = "-g" ]; then
  curl -sS -m "$REQUEST_TIMEOUT_SECONDS" -H "Authorization: Bearer $TOKEN" "$MANAGEMENT_API/$2"
else
  BODY=$(python3 -c 'import json,sys; print(json.dumps({"query": sys.argv[1], "read_only": True}))' "$1")
  curl -sS -m "$REQUEST_TIMEOUT_SECONDS" -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$BODY" "$MANAGEMENT_API/database/query"
fi
