#!/usr/bin/env bash
set -eu
target="${1:-$HOME/SillyTavern}"
target="$(cd "$target" && pwd)"
cd "$(dirname "$0")"
node install.mjs "$target" "${2:-}"
