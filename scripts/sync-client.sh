#!/usr/bin/env bash
# Copies the WebView UI (single source: Android assets) into public/client so the backend can serve
# the very same UI to browsers (same-origin API, no CORS needed).
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf public/client
mkdir -p public/client
cp -r talkiwalki-hybrid/app/src/main/assets/. public/client/
echo "synced $(find public/client -type f | wc -l) files to public/client"
