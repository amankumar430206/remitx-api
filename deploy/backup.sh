#!/usr/bin/env bash
# Dumps the database and the uploaded files into deploy/backups/, keeping 7 days.
# If deploy/backup.env sets BACKUP_UPLOAD_URL, both files are also copied off the server.
set -euo pipefail

cd "$(dirname "$0")/.."
compose=(docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml)
stamp=$(date +%Y%m%d-%H%M%S)
dir=deploy/backups
db="${dir}/db-${stamp}.dump"
files="${dir}/uploads-${stamp}.tar.gz"

umask 077
mkdir -p "$dir"
trap 'rm -f "$db.partial" "$files.partial"' EXIT

# Written under a temporary name, so a failed run never looks like a good backup
"${compose[@]}" exec -T postgres pg_dump -U remitx -Fc remitx > "$db.partial"
"${compose[@]}" exec -T postgres pg_restore --list < "$db.partial" > /dev/null
mv "$db.partial" "$db"

"${compose[@]}" run --rm --no-deps -T api tar -C /app -czf - uploads > "$files.partial"
gzip -t "$files.partial"
mv "$files.partial" "$files"

find "$dir" -type f \( -name 'db-*.dump' -o -name 'uploads-*.tar.gz' \) -mtime +7 -delete
echo "Backup ${stamp} written to ${dir}/"

BACKUP_UPLOAD_URL=""
if [ -f deploy/backup.env ]; then
  # shellcheck disable=SC1091
  . deploy/backup.env
fi

if [ -z "$BACKUP_UPLOAD_URL" ]; then
  echo "WARNING: BACKUP_UPLOAD_URL is not set, so this backup exists only on this server." >&2
  exit 0
fi

# An Object Storage pre-authenticated request URL ending in /o/
for f in "$db" "$files"; do
  curl --fail --silent --show-error --retry 3 -T "$f" "${BACKUP_UPLOAD_URL%/}/$(basename "$f")"
done
echo "Backup ${stamp} copied off the server"
