#!/usr/bin/env bash
# Schedules backup.sh every night at 01:00 for the current user. Safe to run again.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
marker="# remitx-backup"
job="0 1 * * * cd '${root}' && mkdir -p deploy/backups && bash deploy/backup.sh >> deploy/backups/backup.log 2>&1 ${marker}"

{ crontab -l 2>/dev/null | grep -vF "$marker" || true; echo "$job"; } | crontab -
echo "Nightly backup scheduled. Log: ${root}/deploy/backups/backup.log"
