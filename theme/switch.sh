#!/usr/bin/env bash
# Point the tools that can't follow the terminal's light/dark mode on their
# own at tokyonight-cyberpunk (dark) or tokyonight-day (light):
#
#   fzf      FZF_DEFAULT_OPTS_FILE -> ~/.local/state/tokyonight/fzf.opts
#   lazygit  LG_CONFIG_FILE        -> ...,~/.local/state/tokyonight/lazygit.yml
#   btop     color_theme "tokyonight" -> ~/.config/btop/themes/tokyonight.theme
#   Claude   "custom:tokyonight"   -> ~/.claude/themes/tokyonight.json
#            (Claude Code watches that directory and re-themes live)
#
# Ghostty, kitty, nvim and tuicr follow the system/terminal by themselves.
# tmux's apply-theme.sh calls this on every light/dark switch it sees, and
# install.sh runs `--init` once. Installed as ~/.local/bin/theme-switch.
#
# Usage: theme-switch dark|light   apply a variant (cheap, idempotent)
#        theme-switch --init       apply dark unless a variant is already set
#        theme-switch              print the current variant
set -euo pipefail

repo="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)"
state="${XDG_STATE_HOME:-$HOME/.local/state}/tokyonight"
current="$(cat "$state/variant" 2>/dev/null || true)"

case "${1:-}" in
  '') printf '%s\n' "${current:-unset}"; exit 0 ;;
  --init) [ -n "$current" ] && exit 0; variant=dark ;;
  dark|light) variant=$1 ;;
  *) printf 'Usage: %s [dark|light|--init]\n' "$(basename "$0")" >&2; exit 1 ;;
esac

case "$variant" in
  dark) name=tokyonight-cyberpunk ;;
  light) name=tokyonight-day ;;
esac

mkdir -p "$state" "$HOME/.config/btop/themes" "$HOME/.claude/themes"

ln -sfn "$repo/fzf/$name.opts" "$state/fzf.opts"
ln -sfn "$repo/lazygit/$name.yml" "$state/lazygit.yml"
ln -sfn "$repo/btop/$name.theme" "$HOME/.config/btop/themes/tokyonight.theme"

# A copy, not a symlink: Claude Code's watcher reacts to the file changing.
claude_theme="$HOME/.claude/themes/tokyonight.json"
if ! cmp -s "$repo/claude/themes/$name.json" "$claude_theme"; then
  cp "$repo/claude/themes/$name.json" "$claude_theme.tmp"
  mv "$claude_theme.tmp" "$claude_theme"
fi

# btop has no env var or flag for its theme; select ours once in btop.conf
# (btop keeps it when it rewrites the file on exit).
btop_conf="$HOME/.config/btop/btop.conf"
if [ -f "$btop_conf" ] && ! grep -q '^color_theme = "tokyonight"$' "$btop_conf"; then
  sed 's/^color_theme = .*/color_theme = "tokyonight"/' "$btop_conf" >"$btop_conf.tmp"
  mv "$btop_conf.tmp" "$btop_conf"
fi

printf '%s\n' "$variant" >"$state/variant"
