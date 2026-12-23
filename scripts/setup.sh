#!/usr/bin/env bash
# One-time resource setup for a new HQ deployment.
#
# Finds or creates the Cloudflare resources HQ needs (D1 database, two KV namespaces, R2 bucket),
# writes their IDs into wrangler.jsonc in place of the REPLACE_WITH_* placeholders, and applies the
# D1 migrations. Safe to re-run: existing resources are reused, filled-in IDs are left alone.
#
# Auth: run `npx wrangler login` first, or export CLOUDFLARE_API_TOKEN (+ CLOUDFLARE_ACCOUNT_ID).
# It does NOT deploy and does NOT touch secrets or Cloudflare Access. See README "Self-host quickstart".
set -euo pipefail
cd "$(dirname "$0")/.."

D1_NAME="${HQ_D1_NAME:-hq}"
KV_NAME="${HQ_KV_NAME:-hq-kv}"
OAUTH_KV_NAME="${HQ_OAUTH_KV_NAME:-hq-oauth}"
R2_BUCKET="${HQ_R2_BUCKET:-hq-files}"

if [ ! -f wrangler.jsonc ]; then
  cp wrangler.example.jsonc wrangler.jsonc
  echo "Created wrangler.jsonc from wrangler.example.jsonc"
fi

W() { npx wrangler "$@"; }
# Reads a JSON array from stdin (tolerating banner lines) and prints field $3 of the item whose $1 equals $2.
pick() { node -e '
  const [key, want, out] = process.argv.slice(1);
  const s = require("fs").readFileSync(0, "utf8");
  const start = s.search(/\[\s*[{\]]/);
  const list = start < 0 ? [] : JSON.parse(s.slice(start, s.lastIndexOf("]") + 1));
  const hit = list.find((x) => x[key] === want);
  if (hit) process.stdout.write(String(hit[out]));' "$@"; }
# Portable in-place replace (BSD and GNU sed disagree on -i).
fill() { node -e '
  const fs = require("fs");
  const [file, from, to] = process.argv.slice(1);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").split(from).join(to));' wrangler.jsonc "$1" "$2"; }

if grep -q REPLACE_WITH_D1_ID wrangler.jsonc; then
  D1_ID=$(W d1 list --json | pick name "$D1_NAME" uuid)
  if [ -z "$D1_ID" ]; then
    echo "Creating D1 database $D1_NAME"
    W d1 create "$D1_NAME" >/dev/null
    D1_ID=$(W d1 list --json | pick name "$D1_NAME" uuid)
  fi
  [ -n "$D1_ID" ] || { echo "error: could not find or create D1 database $D1_NAME" >&2; exit 1; }
  fill REPLACE_WITH_D1_ID "$D1_ID"
  echo "D1 database $D1_NAME -> $D1_ID"
fi

kv_namespace() { # <placeholder> <title>
  if grep -q "$1" wrangler.jsonc; then
    local id
    id=$(W kv namespace list | pick title "$2" id)
    if [ -z "$id" ]; then
      echo "Creating KV namespace $2"
      W kv namespace create "$2" >/dev/null
      id=$(W kv namespace list | pick title "$2" id)
    fi
    [ -n "$id" ] || { echo "error: could not find or create KV namespace $2" >&2; exit 1; }
    fill "$1" "$id"
    echo "KV namespace $2 -> $id"
  fi
}
kv_namespace REPLACE_WITH_HQ_KV_ID "$KV_NAME"
kv_namespace REPLACE_WITH_OAUTH_KV_ID "$OAUTH_KV_NAME"

if ! W r2 bucket list 2>/dev/null | grep -qw "$R2_BUCKET"; then
  echo "Creating R2 bucket $R2_BUCKET"
  W r2 bucket create "$R2_BUCKET" >/dev/null || echo "note: could not create R2 bucket $R2_BUCKET (is R2 enabled on this account?). Create it in the dashboard, then re-run."
fi

echo "Applying D1 migrations"
W d1 migrations apply "$D1_NAME" --remote

cat <<'NEXT'

Resources are ready. Still to do (see README "Self-host quickstart"):
  1. Fill ACCESS_TEAM, ACCESS_AUD and ALLOWED_EMAILS in wrangler.jsonc, and uncomment "routes" with your hostname.
  2. npx wrangler secret put OWNER_PASSWORD      (12+ characters; you type it when connecting an MCP client)
  3. npm run deploy
NEXT
