#!/usr/bin/env bash
# Abhikaro VPS deploy — installed at /root/deploy.sh (keep it OUTSIDE the repo so a pulled commit
# can never change the deploy script itself).
#
#   bash /root/deploy.sh            fetch origin/main → safety checks → fast-forward → build → restart
#   bash /root/deploy.sh --check    fetch + safety checks only (changes nothing)
#   ALLOW_CONFIG_CHANGES=1 bash /root/deploy.sh   after you reviewed package.json / *.config.js / index.html changes
#   ALLOW_LONG_LINES=1 bash /root/deploy.sh       after you reviewed a flagged very long line
#
# Guarantees: uploaded images are never deleted/overwritten, history is never rewound,
# suspicious code (force-push, hidden long lines, init/config.bat droppers) is refused.
set -euo pipefail

APP=${APP:-/var/www/Abhikaro} # env overrides exist only for the sandbox self-test
BRANCH=main
UPLOADS=$APP/backend/public/uploads
WEB=${WEB:-/home/abhikaro-foods/htdocs/foods.abhikaro.in}
SNAP=${BACKUPS:-/root/deploy-backups}/$(date +%Y%m%d-%H%M%S)
CHECK_ONLY=0; [ "${1:-}" = "--check" ] && CHECK_ONLY=1

exec > >(tee -a "${LOG:-/var/log/abhikaro-deploy.log}") 2>&1
die() { echo "❌ DEPLOY STOPPED: $*"; exit 1; }
echo "===== $(date) deploy start (check-only=$CHECK_ONLY)"
cd "$APP"

git fetch --quiet origin "$BRANCH"
OLD=$(git rev-parse HEAD)
NEW=$(git rev-parse "origin/$BRANCH")
[ "$OLD" = "$NEW" ] && { echo "✅ Already up to date ($OLD)"; exit 0; }

# 1. History may only move forward. A force-pushed / replaced commit is never deployed.
git merge-base --is-ancestor "$OLD" "$NEW" ||
  die "origin/$BRANCH ($NEW) is not a fast-forward of the server commit ($OLD) — history was rewritten (force-push). Check GitHub before deploying."

CHANGED=$(git diff --name-only "$OLD" "$NEW")

# 2. Malware markers: dropper files, and hidden/obfuscated code (very long lines) in changed source.
if grep -E -x '(.*/)?init|(.*/)?config\.bat|(.*/)?\.npmrc' <<< "$CHANGED"; then
  die "suspicious files in incoming commits (listed above)"
fi
while IFS= read -r f; do
  case "$f" in ''|backend/public/uploads/*|*package-lock.json|*.png|*.jpg|*.jpeg|*.webp|*.gif|*.ico|*.svg|*.mp3|*.mp4|*.woff|*.woff2|*.ttf) continue ;; esac
  git cat-file -e "$NEW:$f" 2>/dev/null || continue # deleted
  len=$(git show "$NEW:$f" | awk '{ if (length($0) > m) m = length($0) } END { print m + 0 }')
  [ "$len" -gt 1500 ] && [ "${ALLOW_LONG_LINES:-0}" != 1 ] &&
    die "$f has a $len-character line — hidden/obfuscated code? Review: git diff $OLD $NEW -- $f   then: ALLOW_LONG_LINES=1 bash /root/deploy.sh"
done <<< "$CHANGED"

# 3. Files that execute on every build/start (or in every visitor's browser) must be reviewed by a human.
RISKY=$(grep -E '(^|/)package\.json$|\.config\.(c|m)?js$|^frontend/index\.html$' <<< "$CHANGED" || true)
if [ -n "$RISKY" ] && [ "${ALLOW_CONFIG_CHANGES:-0}" != 1 ]; then
  echo "$RISKY"
  die "build/config files changed (listed above). Review with: git diff $OLD $NEW -- <file>   then: ALLOW_CONFIG_CHANGES=1 bash /root/deploy.sh"
fi

# 4. Server-only edits must already be in GitHub, otherwise they would be lost.
DIRTY=$(git diff --name-only HEAD | grep -v '^backend/public/uploads/' || true)
LOST=""
while IFS= read -r f; do
  [ -n "$f" ] && ! git diff --quiet --ignore-cr-at-eol "$NEW" -- "$f" && LOST+="$f"$'\n' # CRLF-only = same code
done <<< "$DIRTY"
# Untracked server files that incoming commits add (git would refuse to overwrite them):
# uploads → server copy wins (restored from snapshot after merge); code → must be identical.
CLASH=""
while IFS= read -r f; do
  [ -n "$f" ] && [ -e "$f" ] || continue
  case "$f" in
    backend/public/uploads/*) CLASH+="$f"$'\n' ;;
    *) if git show "$NEW:$f" | diff -q --strip-trailing-cr - "$f" > /dev/null; then CLASH+="$f"$'\n'; else LOST+="$f"$'\n'; fi ;;
  esac
done <<< "$(git diff --name-only --diff-filter=A "$OLD" "$NEW")"
[ -n "$LOST" ] && { printf '%s' "$LOST"; die "server has edits that are not in origin/$BRANCH (listed above). Commit & push them first."; }

echo "✅ Checks passed: ${OLD:0:7} → ${NEW:0:7}, $(grep -c . <<< "$CHANGED") file(s) changed"
[ "$CHECK_ONLY" = 1 ] && exit 0

# 5. Backups: hardlink snapshot of every upload (instant, no extra disk) + env + previous commit.
mkdir -p "$SNAP"
cp -al "$UPLOADS" "$SNAP/uploads"
cp -a backend/.env "$SNAP/backend.env"
echo "$OLD" > "$SNAP/previous-commit"

# 6. Update code (fast-forward only), then put back any image git removed or changed.
[ -n "$DIRTY" ] && xargs -r -d '\n' git checkout -- <<< "$DIRTY" # identical to $NEW (checked in 4)
[ -n "$CLASH" ] && xargs -r -d '\n' rm -f -- <<< "$CLASH"           # all copies are in $SNAP / $NEW
if ! git merge --ff-only --quiet "$NEW"; then
  while IFS= read -r f; do # put the (identical-to-$NEW) code files back so a restart keeps working
    case "$f" in '' | backend/public/uploads/*) ;; *) git show "$NEW:$f" > "$f" ;; esac
  done <<< "$DIRTY"$'\n'"$CLASH"
  rsync -a "$SNAP/uploads/" "$UPLOADS/"
  die "git merge failed — nothing deployed, server files restored"
fi
rsync -a "$SNAP/uploads/" "$UPLOADS/"

# 7. Backend: deps only when the lockfile changed; restart; wait for health.
if grep -q '^backend/' <<< "$CHANGED"; then
  if grep -q -E '^backend/package(-lock)?\.json$' <<< "$CHANGED"; then (cd backend && npm ci --no-audit --no-fund); fi
  pm2 restart abhikaro > /dev/null
  ok=0; for _ in $(seq 1 30); do sleep 2; curl -fsS -o /dev/null http://127.0.0.1:5000/health && { ok=1; break; }; done
  [ "$ok" = 1 ] || die "backend unhealthy after restart. Rollback: cd $APP && git reset --keep $OLD && rsync -a $SNAP/uploads/ $UPLOADS/ && pm2 restart abhikaro"
  echo "✅ Backend restarted and healthy"
fi

# 8. Frontend: build with vite directly (package.json scripts are not trusted), publish to CloudPanel site.
if grep -q '^frontend/' <<< "$CHANGED"; then
  cd "$APP/frontend"
  [ -f .env.production.local ] || die "frontend/.env.production.local missing (VITE_* production values)"
  if [ ! -d node_modules ] || grep -q -E '^frontend/package(-lock)?\.json$' <<< "$CHANGED"; then npm ci --legacy-peer-deps --no-audit --no-fund; fi
  npx --no-install vite build
  rsync -a dist/ "$WEB/" # no --delete: keeps .well-known (SSL renewals) and old chunks for open tabs
  chown -R abhikaro-foods:abhikaro-foods "$WEB"
  echo "✅ Frontend published to $WEB"
fi

echo "✅ Deployed ${NEW:0:7}. Backup: $SNAP"
