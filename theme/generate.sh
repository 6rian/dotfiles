#!/usr/bin/env bash
# Regenerate every tool's tokyonight theme from the nvim config
# (nvim/lua/tokyonight-cyberpunk.lua + nvim/lua/plugins/ui/colorschemes/tokyonight.lua),
# using the tokyonight.nvim that lazy installed. See theme/README.md.
#
# Usage: theme/generate.sh            (from anywhere)
#        TOKYONIGHT_DIR=/path/to/tokyonight.nvim theme/generate.sh
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tn="${TOKYONIGHT_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/nvim/lazy/tokyonight.nvim}"

if [ ! -d "$tn/lua/tokyonight/extra" ]; then
  printf 'tokyonight.nvim not found at %s\n' "$tn" >&2
  printf 'Open nvim once so lazy installs it, or set TOKYONIGHT_DIR.\n' >&2
  exit 1
fi

nvim --headless --clean -l "$repo/theme/generate.lua" "$repo" "$tn"
