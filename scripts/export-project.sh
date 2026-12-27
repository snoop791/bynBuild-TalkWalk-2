#!/usr/bin/env bash
# Assembles the complete GitHub project (Android + backend) and zips it.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=/tmp/twexport; rm -rf "$OUT"; mkdir -p "$OUT/talkiwalki-hybrid"
cp -r talkiwalki-hybrid/. "$OUT/talkiwalki-hybrid/"
rm -rf "$OUT/talkiwalki-hybrid/.gradle" "$OUT/talkiwalki-hybrid/build" "$OUT/talkiwalki-hybrid/app/build" "$OUT/talkiwalki-hybrid/local.properties" "$OUT/talkiwalki-hybrid/.kotlin"
B="$OUT/talkiwalki-hybrid/backend"; mkdir -p "$B/scripts"
cp -r src "$B/src"
./scripts/sync-client.sh >/dev/null; cp -r public "$B/public"; rm -rf "$B/public/downloads"
cp package.json package-lock.json tsconfig.json next.config.ts postcss.config.mjs eslint.config.mjs "$B/"
cp scripts/integration-test.mjs scripts/webrtc-e2e.mjs scripts/ui-e2e.mjs "$B/scripts/"
cp scripts/backend-extras/{Dockerfile,docker-compose.yml,drizzle.config.ts,README.md} "$B/"
cp scripts/backend-extras/env.example "$B/env.example"
sed -i 's#"typecheck": "tsc --noEmit"#"typecheck": "tsc --noEmit"#' "$B/package.json"
rm -f public/downloads/talkiwalki-hybrid-source.zip
(cd "$OUT" && zip -qr talkiwalki-hybrid-source.zip talkiwalki-hybrid -x '*/node_modules/*' '*/.next/*')
mkdir -p public/downloads && cp "$OUT/talkiwalki-hybrid-source.zip" public/downloads/
echo "zip: $(du -h public/downloads/talkiwalki-hybrid-source.zip | cut -f1), files: $(unzip -l public/downloads/talkiwalki-hybrid-source.zip | tail -1)"
