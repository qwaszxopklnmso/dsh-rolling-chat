#!/usr/bin/env sh
set -eu

if ! command -v node >/dev/null 2>&1; then
  echo "dsh-rolling-chat: Node.js is required (Node 22 or newer recommended). Install Node.js and run this script again." >&2
  exit 1
fi

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec node "$SCRIPT_DIR/install.mjs" "$@"
