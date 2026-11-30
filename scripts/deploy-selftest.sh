#!/usr/bin/env bash
# Sandbox self-test for deploy.sh. Uses only /tmp/dt (fake origin + fake app); pm2 is stubbed;
# the only real call is a read-only GET to the live /health. Usage: bash deploy-selftest.sh /root/deploy.sh
set -uo pipefail
SCRIPT=$(readlink -f "$1")
D=/tmp/dt; rm -rf "$D"; mkdir -p "$D/bin"
printf '#!/bin/sh\necho "$*" >> %s/pm2.calls\n' "$D" > "$D/bin/pm2"; chmod +x "$D/bin/pm2"
export PATH="$D/bin:$PATH" APP=$D/app WEB=$D/web BACKUPS=$D/bk LOG=$D/deploy.log
P=0; F=0
check() { if eval "$2"; then echo "PASS $1"; P=$((P + 1)); else echo "FAIL $1"; F=$((F + 1)); tail -4 "$D/out" | sed 's/^/    | /'; fi; }
deploy() { (cd / && bash "$SCRIPT" "$@") > "$D/out" 2>&1; echo $?; }
push() { (cd "$D/seed" && git add -A && git commit -qm "$1" && git push -q ${2:-} origin HEAD:main); }
head_() { git -C "$APP" rev-parse HEAD; }
origin_() { git -C "$D/seed" rev-parse HEAD; }
refused() { # name, expected-message regex; then put origin back to the app's commit
  local before rc want=$2; before=$(head_); rc=$(deploy)
  check "$1" '[ "$rc" != 0 ] && grep -q -E "$want" "$D/out" && [ "$(head_)" = "$before" ]'
  (cd "$D/seed" && git reset -q --hard "$before" && git push -qf origin HEAD:main)
}

git init -q --bare -b main "$D/origin.git"
git clone -q "$D/origin.git" "$D/seed" 2> /dev/null
cd "$D/seed" && git config user.email t@t && git config user.name t
mkdir -p backend/public/uploads/r docs
echo orig > backend/public/uploads/r/tracked.jpg; echo 'console.log(1)' > backend/a.js; echo v1 > README.md
push c1
git clone -q "$D/origin.git" "$APP"
echo 'X=1' > "$APP/backend/.env" # untracked, like production
echo server-image > "$APP/backend/public/uploads/r/server-only.jpg"
echo SERVER-VERSION > "$APP/backend/public/uploads/r/clash.jpg"
echo 'export const x = 1' > "$APP/backend/new.js" # copied to the server before it was committed

check "up to date → no-op" '[ "$(deploy)" = 0 ] && grep -q "Already up to date" "$D/out"'

cd "$D/seed"
echo GIT-VERSION > backend/public/uploads/r/clash.jpg
echo 'export const x = 1' > backend/new.js
git rm -q backend/public/uploads/r/tracked.jpg
echo v2 > README.md
push c2
check "--check changes nothing" '[ "$(deploy --check)" = 0 ] && [ "$(head_)" != "$(origin_)" ]'
check "good deploy succeeds" '[ "$(deploy)" = 0 ] && [ "$(head_)" = "$(origin_)" ]'
check "server-only image kept" '[ "$(cat $APP/backend/public/uploads/r/server-only.jpg)" = server-image ]'
check "clashing image: server copy wins" '[ "$(cat $APP/backend/public/uploads/r/clash.jpg)" = SERVER-VERSION ]'
check "image deleted in git is restored" '[ "$(cat $APP/backend/public/uploads/r/tracked.jpg)" = orig ]'
check "backend restart called" 'grep -q "^restart abhikaro" "$D/pm2.calls"'

cd "$D/seed"; git reset -q --hard HEAD~1; echo forged > README.md; push forged -f
refused "force-push refused" "not a fast-forward"
cd "$D/seed"; mkdir -p frontend; echo 'evil()' > frontend/init; push dropper
refused "init dropper refused" "suspicious files"
cd "$D/seed"; mkdir -p docs; printf 'export default {}%*s;var z=1\n' 3000 '' > docs/tw.js; push longline
refused "hidden long line refused" "character line"
cd "$D/seed"; mkdir -p frontend; echo '<html></html>' > frontend/index.html; push html
refused "index.html change needs review" "build/config files changed"
cd "$D/seed"; echo '{"scripts":{"start":"node init && node server.js"}}' > backend/package.json; push scripts
refused "package.json change needs review" "build/config files changed"

echo 'console.log("hotfix")' > "$APP/backend/a.js"
cd "$D/seed"; echo v3 > README.md; push readme
refused "server-only edit protected" "edits that are not in origin"
check "server hotfix untouched" 'grep -q hotfix "$APP/backend/a.js"'

cd "$D/seed"; echo 'console.log("hotfix")' > backend/a.js; push hotfix-committed
check "server edit already in GitHub deploys" '[ "$(deploy)" = 0 ] && [ "$(head_)" = "$(origin_)" ] && git -C "$APP" diff --quiet HEAD -- backend/a.js'

printf 'const y = 2\r\n' > "$APP/backend/a.js" # server copy made on Windows (CRLF)
cd "$D/seed"; echo 'const y = 2' > backend/a.js; push crlf
check "CRLF-only server copy is not treated as a lost edit" '[ "$(deploy)" = 0 ] && [ "$(head_)" = "$(origin_)" ]'

cd "$D/seed"; mkdir -p docs; echo 'export default {}' > docs/vite.config.js; push cfg
export ALLOW_CONFIG_CHANGES=1
check "reviewed config change deploys with ALLOW_CONFIG_CHANGES=1" '[ "$(deploy)" = 0 ] && [ "$(head_)" = "$(origin_)" ]'
unset ALLOW_CONFIG_CHANGES

echo "RESULT: $P passed, $F failed"
rm -rf "$D"
[ "$F" = 0 ]
