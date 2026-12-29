#!/usr/bin/env bash
# Replaces the database (and optionally the uploads) with a backup.
# Usage: bash deploy/restore.sh <db-*.dump> [uploads-*.tar.gz] [--yes]
set -euo pipefail

usage="usage: bash deploy/restore.sh <db.dump> [uploads.tar.gz] [--yes]"
dump="" files="" yes=""
for arg in "$@"; do
  case "$arg" in
    --yes) yes=1 ;;
    *.dump) dump=$(realpath "$arg") ;;
    *.tar.gz) files=$(realpath "$arg") ;;
    *) echo "$usage" >&2; exit 1 ;;
  esac
done
[ -n "$dump" ] && [ -f "$dump" ] || { echo "$usage" >&2; exit 1; }
[ -z "$files" ] || gzip -t "$files"

cd "$(dirname "$0")/.."
compose=(docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml)

"${compose[@]}" up -d --wait postgres
# Stop here if the file is not a readable dump, before anything is dropped
"${compose[@]}" exec -T postgres pg_restore --list < "$dump" > /dev/null

if [ -z "$yes" ]; then
  read -rp "This REPLACES the current database. Type 'restore' to continue: " answer
  [ "$answer" = "restore" ] || { echo "Cancelled"; exit 1; }
fi

"${compose[@]}" stop api
"${compose[@]}" exec -T postgres dropdb -U remitx --force remitx
"${compose[@]}" exec -T postgres createdb -U remitx remitx
"${compose[@]}" exec -T postgres pg_restore -U remitx -d remitx --no-owner --exit-on-error < "$dump"

if [ -n "$files" ]; then
  "${compose[@]}" run --rm --no-deps -T api tar -C /app -xzf - < "$files"
fi

"${compose[@]}" up -d --wait
echo "Restore complete"
