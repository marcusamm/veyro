#!/usr/bin/env bash
set -euo pipefail

body=$(mktemp)
trap 'rm -f "$body"' EXIT

log() {
  printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"
}

check_session() {
  local url=$1 expected_status=$2 expected_error=$3
  local response status seconds media code
  if response=$(curl --disable --silent --show-error --connect-timeout 5 --max-time 12 \
      --max-filesize 16384 --user-agent 'veyro-mail-updater/1' --header 'Accept: application/json' \
      --output "$body" --write-out '%{http_code} %{time_total} %{content_type}' "$url"); then
    read -r status seconds media <<< "$response"
  else
    code=$?
    log "$url kunne ikke hentes (curl $code)."
    return 1
  fi

  log "$url svarede HTTP $status på ${seconds}s (forventet $expected_status)."
  [[ "$status" == "$expected_status" ]] || return 1
  if [[ "${media%%;*}" != application/json ]] || ! jq -se --arg message "$expected_error" \
      'length == 1 and (.[0] | type == "object" and .error == $message)' "$body" >/dev/null 2>&1; then
    log 'Svaret manglede den forventede JSON-fejl for en forespørgsel uden login.'
    return 1
  fi
}

for attempt in 1 2 3; do
  log "Kontrol af login, forsøg $attempt af 3."
  if check_session 'https://mail.veyro.dk/api/session' 401 'Log ind for at fortsætte.'; then
    exit 0
  fi
  if [[ "$attempt" != 3 ]]; then sleep 10; fi
done

# Uden Workerens nøgle skal den direkte rute nå API'et og returnere dets afvisning.
if check_session 'https://post.veyro.dk/webmail-api/api/session' 403 'Adgang afvist.'; then
  log 'Mailserveren svarede direkte. Undersøg forbindelsen fra webmailens Worker til API’et.'
else
  log 'Den direkte kontrol af mailserveren fejlede også. Sammenhold tidspunktet med VPS- og gæsteloggen.'
fi
exit 1
