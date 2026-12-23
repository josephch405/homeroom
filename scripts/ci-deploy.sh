#!/usr/bin/env bash
# Deploys HQ from GitHub Actions (copy docs/deploy.workflow.yml to .github/workflows/deploy.yml).
# Finds or creates D1 (hq) and KV namespaces (hq-kv, hq-oauth) when placeholders exist,
# applies D1 migrations, and deploys with secrets from GitHub Actions (never printed).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f wrangler.jsonc ] || cp wrangler.example.jsonc wrangler.jsonc

missing=()
for v in CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID OWNER_PASSWORD; do
  [ -n "${!v:-}" ] || missing+=("$v")
done
if [ ${#missing[@]} -gt 0 ]; then
  echo "::notice::Not deploying yet. Configure these GitHub secrets first: ${missing[*]}"
  exit 0
fi

[ ${#OWNER_PASSWORD} -ge 12 ] || { echo "::error::OWNER_PASSWORD must be at least 12 characters"; exit 1; }
if [ -n "${PUBLIC_URL:-}" ] && ! [[ "$PUBLIC_URL" =~ ^https://[A-Za-z0-9.-]+$ ]]; then
  echo "::error::PUBLIC_URL must look like https://hq.example.com (no path, no trailing slash)"; exit 1
fi

W() { npx wrangler "$@"; }
pick() { node -e '
  const [key, want, out] = process.argv.slice(1);
  const s = require("fs").readFileSync(0, "utf8");
  const start = s.search(/\[\s*[{\]]/);
  const list = start < 0 ? [] : JSON.parse(s.slice(start, s.lastIndexOf("]") + 1));
  const hit = list.find((x) => x[key] === want);
  if (hit) process.stdout.write(String(hit[out]));' "$@"; }

if grep -q REPLACE_WITH_D1_ID wrangler.jsonc; then
  D1_ID=$(W d1 list --json | pick name hq uuid)
  if [ -z "$D1_ID" ]; then
    echo "Creating D1 database hq"
    W d1 create hq >/dev/null
    D1_ID=$(W d1 list --json | pick name hq uuid)
  fi
  [ -n "$D1_ID" ] || { echo "::error::Could not find or create D1 database hq"; exit 1; }
  sed -i "s/REPLACE_WITH_D1_ID/$D1_ID/" wrangler.jsonc
fi

if grep -q REPLACE_WITH_HQ_KV_ID wrangler.jsonc; then
  HQ_KV_ID=$(W kv namespace list | pick title hq-kv id)
  if [ -z "$HQ_KV_ID" ]; then
    echo "Creating KV namespace hq-kv"
    W kv namespace create hq-kv >/dev/null
    HQ_KV_ID=$(W kv namespace list | pick title hq-kv id)
  fi
  [ -n "$HQ_KV_ID" ] || { echo "::error::Could not find or create KV namespace hq-kv"; exit 1; }
  sed -i "s/REPLACE_WITH_HQ_KV_ID/$HQ_KV_ID/" wrangler.jsonc
fi

if grep -q REPLACE_WITH_OAUTH_KV_ID wrangler.jsonc; then
  OAUTH_KV_ID=$(W kv namespace list | pick title hq-oauth id)
  if [ -z "$OAUTH_KV_ID" ]; then
    echo "Creating KV namespace hq-oauth"
    W kv namespace create hq-oauth >/dev/null
    OAUTH_KV_ID=$(W kv namespace list | pick title hq-oauth id)
  fi
  [ -n "$OAUTH_KV_ID" ] || { echo "::error::Could not find or create KV namespace hq-oauth"; exit 1; }
  sed -i "s/REPLACE_WITH_OAUTH_KV_ID/$OAUTH_KV_ID/" wrangler.jsonc
fi

[ -z "${ACCESS_AUD:-}" ] || sed -i "s#\"ACCESS_AUD\": \"[^\"]*\"#\"ACCESS_AUD\": \"$ACCESS_AUD\"#" wrangler.jsonc
[ -z "${ALLOWED_EMAILS:-}" ] || sed -i "s#\"ALLOWED_EMAILS\": \"[^\"]*\"#\"ALLOWED_EMAILS\": \"$ALLOWED_EMAILS\"#" wrangler.jsonc
[ -z "${PUBLIC_URL:-}" ] || sed -i "s#\"PUBLIC_URL\": \"[^\"]*\"#\"PUBLIC_URL\": \"$PUBLIC_URL\"#" wrangler.jsonc
[ -z "${ACCESS_WIDGET_AUD:-}" ] || sed -i "s#\"ACCESS_WIDGET_AUD\": \"[^\"]*\"#\"ACCESS_WIDGET_AUD\": \"$ACCESS_WIDGET_AUD\"#" wrangler.jsonc
[ -z "${ALLOWED_WIDGET_SERVICE_IDS:-}" ] || sed -i "s#\"ALLOWED_WIDGET_SERVICE_IDS\": \"[^\"]*\"#\"ALLOWED_WIDGET_SERVICE_IDS\": \"$ALLOWED_WIDGET_SERVICE_IDS\"#" wrangler.jsonc

W d1 migrations apply hq --remote

SECRETS="$(mktemp)"
trap 'rm -f "$SECRETS"' EXIT
chmod 600 "$SECRETS"
node -e '
  const o = { OWNER_PASSWORD: process.env.OWNER_PASSWORD };
  if (process.env.WIDGET_TOKEN) o.WIDGET_TOKEN = process.env.WIDGET_TOKEN;
  require("fs").writeFileSync(process.argv[1], JSON.stringify(o));' "$SECRETS"

W deploy --secrets-file "$SECRETS"
