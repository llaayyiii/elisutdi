#!/usr/bin/env bash
# Redeploys the ELISE stack on the demo server (systemd --user elise.service, see docs/ci-cd.md).
#
#   ~/elise/repo/infra/deploy/deploy.sh [ref]     deploy a commit, tag or branch (default origin/main)
#   ~/elise/repo/infra/deploy/deploy.sh --rollback  deploy the commit in ~/elise/previous.sha again
#
# The new version is installed and built in a separate git worktree (~/elise/staging) while the running stack keeps
# serving from ~/elise/repo. Only then is the service stopped, ~/elise/repo checked out at the same commit, the
# prebuilt portal (.next) and verifier moved in, and the service started again. Downtime is the restart, not the build.
#
# Why a second worktree: `next build` empties apps/web/.next, which the running `next start` reads from, and
# ~/elise/repo itself cannot be swapped for a fresh directory because it holds state that is not in git (the Besu
# network keys and genesis in infra/besu/network, which the Besu containers bind-mount by absolute path, and the
# soldeer dependencies). A .next built elsewhere only differs in the absolute project path written to
# required-server-files.*; that path is rewritten when the build is moved in.
#
# Exit codes: 0 deployed and ready; 1 failed before the live stack was touched (nothing to roll back);
# 2 usage; 3 the live stack was changed but did not become ready (run --rollback).
set -euo pipefail

ELISE="$HOME/elise"
REPO="$ELISE/repo"
STAGE="$ELISE/staging"
WEB="apps/web"
VERIFIER_DIST="infra/local/dist/verifier"
UNIT="elise.service"
READY_TIMEOUT_SEC=1200
POLL_SEC=10
HEALTH_URLS=(
  "${ELISE_HEALTH_PORTAL:-http://127.0.0.1:4720/masuk}"
  "${ELISE_HEALTH_VERIFIER:-http://127.0.0.1:4700/}"
  "${ELISE_HEALTH_VERIFY_API:-http://127.0.0.1:4727/health}"
)

export PATH="$ELISE/node/bin:$HOME/.foundry/bin:$PATH" COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
# systemctl --user from a non-login ssh session (CI over Tailscale SSH) needs the user manager's runtime dir
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
pnpm() { corepack pnpm@10 "$@"; }
log() { printf '[deploy %s] %s\n' "$(date '+%H:%M:%S')" "$*"; }
die() {
  log "error: $*"
  exit 1
}

TOUCHED=0
# shellcheck disable=SC2329 # the EXIT trap in main
on_exit() {
  local rc=$?
  if [ "$rc" -ne 0 ] && [ "$TOUCHED" -eq 1 ]; then
    log "the live stack was changed and is not ready; roll back with: $REPO/infra/deploy/deploy.sh --rollback"
    exit 3
  fi
}

# Marker written into every .next this script builds, so a rollback can reuse the previous build instead of rebuilding.
build_sha() { cat "$1/ELISE_SHA" 2>/dev/null || true; }

# The launcher's ready line for this start (journal entries since $1, an epoch), case-insensitive. Captured first and
# grepped afterwards: `journalctl | grep -q` under pipefail fails when grep exits early and journalctl gets SIGPIPE.
ready_line_seen() {
  local out
  out="$(journalctl --user -u "$UNIT" --since "@$1" --no-pager -o cat 2>/dev/null || true)"
  grep -Eiq '^[[:space:]]*ELISE (is ready|siap)' <<<"$out"
}

health_ok() {
  local url code
  for url in "${HEALTH_URLS[@]}"; do
    code="$(curl -s -o /dev/null --max-time 5 -w '%{http_code}' "$url" || true)"
    [ "$code" = 200 ] || return 1
  done
}

wait_ready() {
  local since="$1" waited=0 healthy=0
  log "waiting for the stack (a fresh contract deploy tells the demo story first, ~5 min; cap $((READY_TIMEOUT_SEC / 60)) min)"
  while [ "$waited" -lt "$READY_TIMEOUT_SEC" ]; do
    if ready_line_seen "$since"; then
      log "ready: the launcher printed its ready line"
      return 0
    fi
    if health_ok; then
      healthy=$((healthy + 1))
      if [ "$healthy" -ge 2 ]; then
        log "ready: health checks passed twice in a row (${HEALTH_URLS[*]})"
        return 0
      fi
    else
      healthy=0
    fi
    if ! systemctl --user is-active --quiet "$UNIT"; then
      log "$UNIT is not running; see: journalctl --user -u $UNIT -n 80"
      return 1
    fi
    sleep "$POLL_SEC"
    waited=$((waited + POLL_SEC))
  done
  log "not ready after $((READY_TIMEOUT_SEC / 60)) min; see: journalctl --user -u $UNIT -n 80 and ~/elise-data/logs/"
  return 1
}

# ~/elise/run.sh preloads ~/elise/public-shim.mjs (public origins + the read-only /rpc proxy). It should be a symlink to
# the repo copy so it follows every deploy; a standalone file keeps its old /rpc rules. Only a note: the layout is the
# server's to change (docs/deployments/public-proxy.md), and a stack without the shim still runs.
check_public_shim() {
  local link="$ELISE/public-shim.mjs" want="$REPO/infra/deploy/public-shim.mjs"
  [ -e "$link" ] && [ -e "$want" ] || return 0
  if [ "$(readlink -f "$link")" != "$(readlink -f "$want")" ]; then
    log "note: $link is not a symlink to $want, so /rpc keeps its old rules; see docs/deployments/public-proxy.md"
  fi
}

# Installs and builds $1 in the staging worktree: portal into $REPO/$WEB/.next.new, verifier into $REPO/$VERIFIER_DIST.new.
build_in_staging() {
  local sha="$1" stage_next="$STAGE/$WEB/.next" new_next="$REPO/$WEB/.next.new" entry f
  if [ ! -e "$STAGE/.git" ]; then
    rm -rf "$STAGE"
    git -C "$REPO" worktree prune
    git -C "$REPO" worktree add --quiet --detach "$STAGE" "$sha"
  fi
  git -C "$STAGE" checkout --quiet --force --detach "$sha"
  git -C "$STAGE" clean -fdq # untracked only; node_modules and .next/cache are ignored and kept

  log "staging: install"
  (cd "$STAGE" && pnpm install --frozen-lockfile)
  log "staging: build portal"
  rm -rf "$new_next"
  find "$stage_next" -mindepth 1 -maxdepth 1 ! -name cache -exec rm -rf {} + 2>/dev/null || true
  (cd "$STAGE" && pnpm build:web)
  [ -f "$stage_next/BUILD_ID" ] || die "portal build produced no BUILD_ID"
  log "staging: build verifier"
  rm -rf "$REPO/$VERIFIER_DIST.new"
  (cd "$STAGE/apps/verifier" && node node_modules/vite/bin/vite.js build --outDir "$REPO/$VERIFIER_DIST.new" --emptyOutDir --logLevel warn)

  # move the build out (same filesystem: renames), leaving .next/cache in staging for the next incremental build
  mkdir -p "$new_next"
  for entry in "$stage_next"/* "$stage_next"/.[!.]*; do
    [ -e "$entry" ] || continue
    [ "$(basename "$entry")" = cache ] && continue
    mv "$entry" "$new_next/"
  done
  # the project path in the build becomes the live one, as if it had been built in $REPO
  # (required-server-files.json/.js hold "$STAGE" and "$STAGE/apps/web")
  while IFS= read -r f; do
    sed -i -E "s#${STAGE}([/\"'])#${REPO}\\1#g" "$f"
  done < <(grep -rlF "$STAGE" "$new_next" || true)
  printf '%s\n' "$sha" >"$new_next/ELISE_SHA"
}

main() {
  local ref="origin/main" rollback=0
  case "${1:-}" in
    -h | --help)
      sed -n '2,20p' "$0"
      exit 0
      ;;
    --rollback) rollback=1 ;;
    "") ;;
    -*)
      echo "unknown option $1" >&2
      exit 2
      ;;
    *) ref="$1" ;;
  esac

  # one deploy at a time; keep going if the ssh session that started it drops, and keep a log
  exec 9>"$ELISE/deploy.lock"
  flock -n 9 || die "another deploy is running"
  trap '' HUP
  exec > >(tee -p -a "$ELISE/deploy.log") 2>&1
  trap on_exit EXIT

  cd "$REPO"
  git fetch --quiet --prune origin

  local cur sha
  cur="$(cat "$ELISE/deployed.sha" 2>/dev/null || git rev-parse HEAD)"
  if [ "$rollback" -eq 1 ]; then
    sha="$(cat "$ELISE/previous.sha" 2>/dev/null)" || die "no $ELISE/previous.sha to roll back to"
    log "rollback to $sha (current: $cur)"
  else
    sha="$(git rev-parse --verify --quiet "$ref^{commit}" || git rev-parse --verify --quiet "origin/$ref^{commit}")" ||
      die "unknown ref $ref"
  fi
  log "deploying $(git log --oneline -1 "$sha") (current: $(git log --oneline -1 "$cur" 2>/dev/null || echo "$cur"))"

  # a build of this commit already on disk (the live one, or the one kept from the previous deploy) is reused
  local next_src=""
  if [ "$(build_sha "$WEB/.next")" = "$sha" ]; then
    next_src="live"
    log "the live portal build is already $sha"
  elif [ "$(build_sha "$WEB/.next.prev")" = "$sha" ]; then
    next_src="$WEB/.next.prev"
    log "reusing the kept portal build of $sha"
  else
    build_in_staging "$sha"
    next_src="$WEB/.next.new"
  fi

  # ---- downtime starts here ----
  TOUCHED=1
  if [ "$sha" != "$cur" ]; then printf '%s\n' "$cur" >"$ELISE/previous.sha"; fi
  printf '%s\n' "$sha" >"$ELISE/deployed.sha"
  log "stopping $UNIT"
  systemctl --user stop "$UNIT" || true

  git checkout --quiet -- contracts/remappings.txt 2>/dev/null || true
  git checkout --quiet --force --detach "$sha"
  pnpm install --frozen-lockfile
  (cd contracts && forge soldeer install >/dev/null && git checkout --quiet -- remappings.txt)

  if [ "$next_src" != live ]; then
    rm -rf "$WEB/.next.old"
    if [ -d "$WEB/.next" ]; then mv "$WEB/.next" "$WEB/.next.old"; fi
    mv "$next_src" "$WEB/.next"
    rm -rf "$WEB/.next.prev"
    if [ -d "$WEB/.next.old" ]; then mv "$WEB/.next.old" "$WEB/.next.prev"; fi
  fi
  if [ -d "$VERIFIER_DIST.new" ]; then
    rm -rf "$VERIFIER_DIST"
    mv "$VERIFIER_DIST.new" "$VERIFIER_DIST"
    # the launcher rebuilds the verifier when a source is newer than this stamp (ms); the checkout above is older
    printf '%s000\n' "$(($(date +%s) + 1))" >"$VERIFIER_DIST/.sources-mtime"
  fi

  local since
  since="$(($(date +%s) - 2))"
  check_public_shim
  log "starting $UNIT"
  systemctl --user start "$UNIT"
  wait_ready "$since"
  TOUCHED=0
  log "deployed $sha; previous: $(cat "$ELISE/previous.sha" 2>/dev/null || echo none)"
}

# on one line: bash has read it whole before main checks out a new version of this file
main "$@"; exit "$?"
