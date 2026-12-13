#!/usr/bin/env bash
# Build Finance Monitor and deploy it to TrueNAS over SSH.
#
# The app is registered as a TrueNAS custom app (visible in Apps), using an
# include of /mnt/AppNVMe/custom-apps/finance-monitor/compose.yaml.
#
# Usage:
#   ./scripts/deploy-to-nas.sh
#   ./scripts/deploy-to-nas.sh --sync-data
#   ./scripts/deploy-to-nas.sh --no-cache
#
# Defaults:
#   TRUENAS_HOST=10.0.0.16
#   TRUENAS_SSH_KEY=~/.ssh/truenas_root_rsa
#   FINANCE_REMOTE_DIR=/mnt/AppNVMe/custom-apps/finance-monitor
#   image finance-monitor:local, app/container finance-monitor, host port 4521
#
# On the first deploy the local D1 state is copied to the NAS. Later deploys
# leave the remote database alone unless --sync-data is passed.

set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

TRUENAS_HOST="${TRUENAS_HOST:-10.0.0.16}"
TRUENAS_USER="${TRUENAS_USER:-root}"
SSH_KEY="${TRUENAS_SSH_KEY:-$HOME/.ssh/truenas_root_rsa}"
IMAGE_NAME="${FINANCE_IMAGE:-finance-monitor:local}"
REMOTE_DIR="${FINANCE_REMOTE_DIR:-/mnt/AppNVMe/custom-apps/finance-monitor}"
COMPOSE_FILE="${FINANCE_COMPOSE_FILE:-compose.yaml}"
COMPOSE_PROJECT="${FINANCE_COMPOSE_PROJECT:-ix-finance-monitor}"
SERVICE="${FINANCE_COMPOSE_SERVICE:-finance-monitor}"
CONTAINER_NAME="${FINANCE_CONTAINER:-finance-monitor}"
APP_NAME="${FINANCE_APP_NAME:-finance-monitor}"
HOST_PORT="${FINANCE_PORT:-4521}"
SYNC_DATA=0
NO_CACHE=0

for arg in "$@"; do
  case "$arg" in
    --sync-data) SYNC_DATA=1 ;;
    --no-cache) NO_CACHE=1 ;;
    -h|--help)
      sed -n '2,26p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

if [[ ! -f "$SSH_KEY" ]]; then
  echo "SSH key not found: $SSH_KEY" >&2
  exit 1
fi

SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20 -i "$SSH_KEY" "${TRUENAS_USER}@${TRUENAS_HOST}")
SCP=(scp -o BatchMode=yes -o ConnectTimeout=20 -i "$SSH_KEY")

log() { printf '[finance-deploy] %s\n' "$*"; }

log "checking SSH ${TRUENAS_USER}@${TRUENAS_HOST}"
"${SSH[@]}" 'hostname; docker version --format "{{.Server.Version}}" >/dev/null'

bootstrap_remote() {
  log "bootstrapping ${REMOTE_DIR} on NAS"
  "${SSH[@]}" bash -s -- "$REMOTE_DIR" <<'EOF'
set -euo pipefail
umask 077
REMOTE_DIR="$1"
mkdir -p "$REMOTE_DIR/data/.wrangler"
ls -la "$REMOTE_DIR"
EOF
}

sync_compose() {
  log "installing ${REMOTE_DIR}/${COMPOSE_FILE}"
  local tmp="/tmp/finance-compose.$$"
  "${SCP[@]}" "$ROOT/compose.nas.yaml" "${TRUENAS_USER}@${TRUENAS_HOST}:${tmp}"
  "${SSH[@]}" bash -s -- "$REMOTE_DIR" "$COMPOSE_FILE" "$tmp" <<'EOF'
set -euo pipefail
umask 077
REMOTE_DIR="$1"
COMPOSE_FILE="$2"
TMP="$3"
TARGET="$REMOTE_DIR/$COMPOSE_FILE"
NEW="$(mktemp "$TARGET.new.XXXXXX")"
cp "$TMP" "$NEW"
rm -f "$TMP"
if [[ -f "$TARGET" ]] && cmp -s "$NEW" "$TARGET"; then
  rm -f "$NEW"
  echo "compose: already up to date"
  exit 0
fi
if [[ -f "$TARGET" ]]; then
  cp -p "$TARGET" "$TARGET.bak-$(date -u +%Y%m%dT%H%M%SZ)"
fi
mv "$NEW" "$TARGET"
chmod 644 "$TARGET"
echo "compose: installed $TARGET"
EOF
}

sync_env() {
  log "installing remote runtime secrets"
  local tmp_env="/tmp/finance-env.$$"
  {
    cat .dev.vars
    cat .env
    echo "PLAID_ENV=production"
    echo "SESSION_COOKIE_NAME=finance_monitor_session"
    echo "NEXTAUTH_URL=https://finance.hoff.gg"
  } > "$tmp_env"
  "${SCP[@]}" "$tmp_env" "${TRUENAS_USER}@${TRUENAS_HOST}:${tmp_env}"
  rm -f "$tmp_env"
  "${SSH[@]}" bash -s -- "$REMOTE_DIR" "$tmp_env" <<'EOF'
set -euo pipefail
umask 077
REMOTE_DIR="$1"
TMP="$2"
install -m 600 "$TMP" "$REMOTE_DIR/.env"
rm -f "$TMP"
EOF
}

# Build a consistent copy of the local D1 state. The live Next server may have a
# WAL open, so use SQLite's online backup for the database file.
stage_wrangler_data() {
  local stage db backup
  stage="$(mktemp -d -t finance-wrangler.XXXXXX)"
  cp -a .wrangler "$stage/.wrangler"
  db="$(find "$stage/.wrangler" -path '*/d1/miniflare-D1DatabaseObject/*.sqlite' ! -name 'metadata.sqlite' -print -quit)"
  if [[ -z "$db" ]]; then
    echo "No D1 database found in .wrangler" >&2
    rm -rf "$stage"
    return 1
  fi
  backup="$(mktemp -t finance-d1.XXXXXX)"
  sqlite3 "$db" ".backup '$backup'"
  rm -f "$db" "$db-wal" "$db-shm"
  cp "$backup" "$db"
  rm -f "$backup"
  echo "$stage"
}

sync_data() {
  local stage
  stage="$(stage_wrangler_data)"
  log "syncing D1 state to NAS"
  "${SSH[@]}" "mkdir -p $(printf '%q' "$REMOTE_DIR/data/.wrangler")"
  rsync -az --delete -e "ssh -o BatchMode=yes -o ConnectTimeout=20 -i ${SSH_KEY}" \
    "$stage/.wrangler/" "${TRUENAS_USER}@${TRUENAS_HOST}:${REMOTE_DIR}/data/.wrangler/"
  rm -rf "$stage"
}

remote_stop() {
  "${SSH[@]}" bash -s -- "$REMOTE_DIR" "$COMPOSE_FILE" "$COMPOSE_PROJECT" "$APP_NAME" <<'EOF'
set -euo pipefail
REMOTE_DIR="$1"
COMPOSE_FILE="$2"
COMPOSE_PROJECT="$3"
APP_NAME="$4"
if midclt call app.query | jq -e --arg name "$APP_NAME" '.[] | select(.name == $name)' >/dev/null 2>&1; then
  echo "stopping TrueNAS app $APP_NAME"
  midclt call -j app.stop "$APP_NAME" || true
elif [[ -f "$REMOTE_DIR/$COMPOSE_FILE" ]]; then
  cd "$REMOTE_DIR"
  if docker compose version >/dev/null 2>&1; then
    docker compose -p "$COMPOSE_PROJECT" -f "$COMPOSE_FILE" down || true
  else
    docker-compose -p "$COMPOSE_PROJECT" -f "$COMPOSE_FILE" down || true
  fi
fi
EOF
}

remote_recreate() {
  "${SSH[@]}" bash -s -- "$REMOTE_DIR" "$COMPOSE_FILE" "$SERVICE" "$IMAGE_NAME" "$CONTAINER_NAME" "$APP_NAME" "$HOST_PORT" <<'EOF'
set -euo pipefail
umask 077
REMOTE_DIR="$1"
COMPOSE_FILE="$2"
SERVICE="$3"
IMAGE_NAME="$4"
CONTAINER_NAME="$5"
APP_NAME="$6"
HOST_PORT="$7"

if ! docker image inspect "$IMAGE_NAME" >/dev/null 2>&1; then
  echo "image $IMAGE_NAME not found on NAS" >&2
  exit 1
fi

if midclt call app.query | jq -e --arg name "$APP_NAME" '.[] | select(.name == $name)' >/dev/null 2>&1; then
  echo "redeploying TrueNAS app $APP_NAME"
  midclt call -j app.redeploy "$APP_NAME"
else
  echo "creating TrueNAS custom app $APP_NAME"
  COMPOSE="include:
  - $REMOTE_DIR/$COMPOSE_FILE
"
  PAYLOAD=$(jq -n --arg name "$APP_NAME" --arg compose "$COMPOSE" '{custom_app:true,app_name:$name,custom_compose_config_string:$compose}')
  midclt call -j app.create "$PAYLOAD"
fi

sleep 3
docker ps --filter "name=${CONTAINER_NAME}" --format '{{.Names}} {{.Image}} {{.Status}} {{.Ports}}'

ok=0
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS --max-time 5 "http://127.0.0.1:${HOST_PORT}/api/health" >/dev/null 2>&1; then
    echo "health: /api/health ok"
    ok=1
    break
  fi
  sleep 3
done
if [[ "$ok" -ne 1 ]]; then
  echo "warn: /api/health failed" >&2
  docker logs "$CONTAINER_NAME" --tail 100 >&2 || true
  exit 1
fi

printf '%s %s\n' "$(date -Is)" "$IMAGE_NAME" >> "$REMOTE_DIR/.last-local-deploy"
EOF
}

bootstrap_remote
sync_compose
sync_env

REMOTE_HAS_DB=0
if "${SSH[@]}" "find $(printf '%q' "$REMOTE_DIR/data/.wrangler") -type f -name '*.sqlite' -print -quit 2>/dev/null | grep -q ."; then
  REMOTE_HAS_DB=1
fi

if [[ "$SYNC_DATA" -eq 1 || "$REMOTE_HAS_DB" -eq 0 ]]; then
  remote_stop
  sync_data
else
  log "remote D1 state already exists; leaving it in place (use --sync-data to replace)"
fi

log "building $IMAGE_NAME with podman"
PODMAN_IMAGE="localhost/${IMAGE_NAME}"
build_args=()
if [[ "$NO_CACHE" -eq 1 ]]; then
  build_args+=(--no-cache)
fi
podman build "${build_args[@]}" -t "$PODMAN_IMAGE" -t "$IMAGE_NAME" "$ROOT"

TMP_TAR="$(mktemp -t finance-monitor-image.XXXXXX.tar)"
cleanup() { rm -f "$TMP_TAR"; }
trap cleanup EXIT

log "saving image to $TMP_TAR"
podman save -o "$TMP_TAR" "$PODMAN_IMAGE"

REMOTE_TAR="/tmp/finance-monitor-image-$$.tar"
log "copying image to NAS ($REMOTE_TAR)"
"${SCP[@]}" "$TMP_TAR" "${TRUENAS_USER}@${TRUENAS_HOST}:${REMOTE_TAR}"

log "loading image on NAS"
"${SSH[@]}" bash -s -- "$REMOTE_TAR" "$PODMAN_IMAGE" "$IMAGE_NAME" <<'EOF'
set -euo pipefail
REMOTE_TAR="$1"
PODMAN_IMAGE="$2"
IMAGE_NAME="$3"
docker load -i "$REMOTE_TAR"
rm -f "$REMOTE_TAR"
if docker image inspect "$PODMAN_IMAGE" >/dev/null 2>&1; then
  docker tag "$PODMAN_IMAGE" "$IMAGE_NAME"
elif docker image inspect "$IMAGE_NAME" >/dev/null 2>&1; then
  :
else
  echo "loaded image missing both $PODMAN_IMAGE and $IMAGE_NAME" >&2
  exit 1
fi
docker image inspect "$IMAGE_NAME" --format 'ready {{.Id}} {{.Created}}'
EOF

log "recreating TrueNAS app"
remote_recreate

log "done — Finance Monitor is deployed"
log "health: curl -fsS https://finance.hoff.gg/api/health"
