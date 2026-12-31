#!/bin/sh
# Starts Sahaba on the local Workers runtime (workerd) with a persistent local D1 database.
# Only an allowlist of variables is passed to the worker, and they are written to a private
# file at container start, so nothing secret is baked into the image or shown in `ps`.
set -eu

PORT="${PORT:-8787}"
DATA_DIR="${DATA_DIR:-/data}"
ENV_FILE="$(mktemp)"
chmod 600 "$ENV_FILE"
trap 'rm -f "$ENV_FILE"' EXIT INT TERM

for name in ANTHROPIC_API_KEY AI_MODEL SAHABA_ADMIN_EMAILS; do
  value="$(printenv "$name" || true)"
  if [ -n "$value" ]; then
    printf '%s=%s\n' "$name" "$value" >> "$ENV_FILE"
  fi
done

mkdir -p "$DATA_DIR"

# Not exec: the trap above must run to delete the env file when Wrangler exits
wrangler dev \
  --config /app/wrangler.json \
  --env-file "$ENV_FILE" \
  --ip 0.0.0.0 \
  --port "$PORT" \
  --persist-to "$DATA_DIR" \
  --show-interactive-dev-session=false \
  --log-level info &
child=$!
trap 'kill -TERM "$child" 2>/dev/null; wait "$child"; rm -f "$ENV_FILE"; exit 0' INT TERM
wait "$child"
