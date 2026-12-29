#!/usr/bin/env bash
# Pulls both repos, backs up, rebuilds and restarts. Goes back to the previous
# images if the new ones do not become healthy.
# Usage: bash deploy/redeploy.sh [--yes] [--no-pull]
set -euo pipefail

# Everything is inside main, so pulling a new version of this file cannot
# change the run that is in progress
main() {
  local yes="" pull=1 arg repo
  for arg in "$@"; do
    case "$arg" in
      --yes) yes=1 ;;
      --no-pull) pull="" ;;
      *) echo "usage: bash deploy/redeploy.sh [--yes] [--no-pull]" >&2; exit 1 ;;
    esac
  done

  cd "$(dirname "$0")/.."
  local compose=(docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml)
  local repos=(. ../remitx-web)

  if [ -n "$pull" ]; then
    # Check both repos completely before changing either
    for repo in "${repos[@]}"; do
      git -C "$repo" diff --quiet HEAD || { echo "$repo has local changes. Stopping." >&2; exit 1; }
      git -C "$repo" fetch origin main
      git -C "$repo" merge-base --is-ancestor HEAD origin/main || {
        echo "$repo: origin/main is not a fast-forward (rewritten history?). Stopping." >&2; exit 1; }
      # The malware found in these repos hid code after a very long run of spaces
      if git -C "$repo" diff HEAD origin/main | grep -E '^\+.*[[:blank:]]{200,}' > /dev/null; then
        echo "$repo: an incoming line hides text behind a long run of spaces. Stopping." >&2; exit 1
      fi
      echo "== $repo: incoming commits"
      git -C "$repo" log --oneline HEAD..origin/main
    done

    if [ -z "$yes" ]; then
      read -rp "Deploy these? [y/N] " answer
      [ "$answer" = "y" ] || { echo "Cancelled"; exit 1; }
    fi
  fi

  if [ -n "$("${compose[@]}" ps -q postgres)" ]; then
    bash deploy/backup.sh
  fi

  for image in remitx-api remitx-web; do
    if docker image inspect "$image:latest" > /dev/null 2>&1; then
      docker image tag "$image:latest" "$image:previous"
    fi
  done

  if [ -n "$pull" ]; then
    for repo in "${repos[@]}"; do git -C "$repo" merge --ff-only origin/main; done
  fi

  # The running containers keep serving while the new images build
  "${compose[@]}" build

  if "${compose[@]}" up -d --wait && "${compose[@]}" up -d --wait --force-recreate web && healthy; then
    docker image prune -f > /dev/null
    echo "Deployed"
    return 0
  fi

  echo "The new version is not healthy. Going back to the previous images." >&2
  "${compose[@]}" logs --tail 40 migrate api >&2
  for image in remitx-api remitx-web; do
    docker image tag "$image:previous" "$image:latest"
  done
  "${compose[@]}" up -d --no-build --force-recreate --wait api web
  echo "Previous images are running. Database migrations are NOT undone:" >&2
  echo "if the old code fails against the new schema, use deploy/restore.sh." >&2
  return 1
}

healthy() {
  local address="${HTTP_BIND:-127.0.0.1:8080}"
  curl --fail --silent --retry 10 --retry-delay 2 --retry-all-errors "http://${address}/health" > /dev/null
}

main "$@"
exit
