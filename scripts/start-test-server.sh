#!/usr/bin/env bash
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
exec npx next start -p "${1:-3100}"
