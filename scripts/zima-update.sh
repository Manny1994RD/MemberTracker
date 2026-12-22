#!/bin/sh
# Updates Church Status on ZimaOS from the main branch on GitHub.
#   curl -fsSL https://raw.githubusercontent.com/Manny1994RD/MemberTracker/main/scripts/zima-update.sh -o /tmp/zima-update.sh && sudo sh /tmp/zima-update.sh
# It builds the new version, backs up the data, and switches over with the same settings.
# If the new version doesn't work, it puts the old one back by itself.
set -eu
NAME=${NAME:-church-status}
SOURCE=${SOURCE:-https://codeload.github.com/Manny1994RD/MemberTracker/tar.gz/refs/heads/main}
SITE=${SITE:-https://church-status.tail6b1572.ts.net}
STAMP=$(date +%Y%m%d-%H%M%S)
OLD="$NAME-before-$STAMP"
say() { echo "==> $*"; }
get() { docker inspect -f "$1" "$NAME"; }
site_version() { curl -fsS -m 8 "$SITE/api/status" 2>/dev/null || true; }

WORK=$(mktemp -d)
# The system folders on ZimaOS are read-only, so Docker keeps its settings in the temporary folder.
export HOME="$WORK" DOCKER_CONFIG="$WORK/docker"
mkdir "$DOCKER_CONFIG"
SWITCHED=0
finish() {
  code=$?
  trap - EXIT INT TERM HUP
  rm -rf "$WORK"
  if [ "$SWITCHED" = 1 ]; then
    say "PROBLEM: putting the old version back..."
    if docker inspect "$OLD" >/dev/null 2>&1; then
      docker logs --tail 20 "$NAME" 2>&1 || true
      docker rm -f "$NAME" >/dev/null 2>&1 || true
      docker rename "$OLD" "$NAME"
    fi
    docker start "$NAME" >/dev/null && say "The old version is running again. Nothing was lost."
    code=1
  elif [ "$code" != 0 ]; then say "Stopped before changing anything. The app is still running as before."
  fi
  exit "$code"
}
trap finish EXIT
trap 'exit 1' INT TERM HUP

say "1/5 Checking the current app"
[ "$(get '{{.State.Running}}')" = true ]
DATA=$(get '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}')
[ -f "$DATA/church-status.db" ] || { say "Couldn't find the database in '$DATA'."; exit 1; }
NET=$(get '{{.HostConfig.NetworkMode}}')
RESTART=$(get '{{.HostConfig.RestartPolicy.Name}}')
RUNAS=$(get '{{.Config.User}}')
IP=$(get '{{range .NetworkSettings.Networks}}{{if .IPAMConfig}}{{.IPAMConfig.IPv4Address}}{{end}}{{end}}')
PORTS=$(get '{{range $p, $list := .HostConfig.PortBindings}}{{range $list}}-p {{if .HostIp}}{{.HostIp}}:{{end}}{{.HostPort}}:{{$p}} {{end}}{{end}}')
umask 077
get '{{range .Config.Env}}{{println .}}{{end}}' | grep -E '^(TZ|PORT|DATA_DIR|DB_FILE|APP_CODE|SECURE_COOKIES)=' > "$WORK/env" || true
umask 022
BEFORE=$(site_version)

say "2/5 Building the new version (a few minutes)"
mkdir "$WORK/src"
curl -fsSL "$SOURCE" -o "$WORK/src.tgz"
tar -xzf "$WORK/src.tgz" -C "$WORK/src" --strip-components=1
VERSION=$(sed -n 's/.*"version": "\([^"]*\)".*/\1/p' "$WORK/src/package.json")
IMAGE="membertracker:$VERSION-$STAMP"
docker build -t "$IMAGE" "$WORK/src"

say "3/5 Backing up the data"
SWITCHED=1
docker stop "$NAME" >/dev/null
cp -a "$DATA" "$DATA-backup-$STAMP"

say "4/5 Switching to version $VERSION"
docker rename "$NAME" "$OLD"
set -- --name "$NAME" --network "$NET" --restart "${RESTART:-unless-stopped}" --env-file "$WORK/env" -v "$DATA:/data"
[ -z "$RUNAS" ] || set -- "$@" --user "$RUNAS"
[ -z "$IP" ] || set -- "$@" --ip "$IP"
# shellcheck disable=SC2086
docker run -d "$@" $PORTS "$IMAGE" >/dev/null

say "5/5 Checking that it works"
OK=0
for _ in $(seq 1 30); do
  if docker exec "$NAME" node -e 'fetch(`http://127.0.0.1:${process.env.PORT||8080}/api/status`).then(r=>r.json()).then(d=>process.exit(d.version===process.argv[1]?0:1)).catch(()=>process.exit(1))' "$VERSION" 2>/dev/null; then OK=1; break; fi
  sleep 1
done
[ "$OK" = 1 ] || { say "The new version didn't start."; exit 1; }
# Only if the site answered before, it has to answer now too.
if [ -n "$BEFORE" ]; then
  OK=0
  for _ in $(seq 1 12); do
    case "$(site_version)" in *"\"$VERSION\""*) OK=1; break;; esac
    sleep 5
  done
  [ "$OK" = 1 ] || { say "The new version started, but $SITE doesn't show it."; exit 1; }
else say "Note: this machine couldn't open $SITE before the update, so please check it on your phone."
fi

SWITCHED=0
say "DONE. Church Status $VERSION is running."
say "Data backup: $DATA-backup-$STAMP"
say "Old version kept as: $OLD"
