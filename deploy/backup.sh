#!/usr/bin/env bash
# Dumps the database and the uploaded files into deploy/backups/, keeping 7 days.
# Copy that folder off the server: a backup on the same disk is not enough.
set -euo pipefail

cd "$(dirname "$0")/.."
compose=(docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml)
stamp=$(date +%Y%m%d-%H%M)

umask 077
mkdir -p deploy/backups
"${compose[@]}" exec -T postgres pg_dump -U remitx -Fc remitx > "deploy/backups/db-${stamp}.dump"
"${compose[@]}" exec -T api tar -C /app -czf - uploads > "deploy/backups/uploads-${stamp}.tar.gz"
find deploy/backups -type f -mtime +7 -delete
echo "Backup ${stamp} written to deploy/backups/"
