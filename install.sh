#!/usr/bin/env bash
# Symlinks this repo into place. Works two ways:
#   - Run directly on any host: git clone ... && ~/repos/dotfiles/install.sh
#   - Called by Ansible's `dotfiles` role (infra/ansible/roles/dotfiles/tasks/main.yml
#     in the cyberdelia.lab repo), which owns cloning/updating this repo first.
#
# Idempotent: a clean re-run reports changed=0. Self-heals two kinds of
# staleness left over from a repo reorg (see context/research/dotfiles-symlinks.md
# and context/tasks/2026-09-08-dotfiles-install-script/plan.md in cyberdelia.lab
# for the full design rationale):
#   - a managed symlink pointing at the wrong (old-layout) source -> relinked
#   - a managed "real directory" destination that's actually a stale symlink
#     from before it needed to hold a mix of managed + unmanaged content
#     (e.g. ~/.config/tmux, ~/.claude) -> symlink removed, real dir created
#   - ~/working/repos left over as an empty real directory from before a
#     legacy ~/repos was accounted for -> emptied dir removed, symlink
#     created (see ensure_working_repos below)
#
# Only ever touches destinations named in the manifest below - never scans
# $HOME for unrelated dangling symlinks.
#
# `copy` (not `link`) entries are for files a running app can rewrite in
# place -- Claude Code does this to ~/.claude/settings.json (harmless
# reordering, but it happens just from running the app), and a symlink
# into this git-tracked repo means that rewrite lands directly in the
# working tree, blocking the next clone/pull with "local modifications
# exist". A one-way copy re-applies the repo's version on every run
# instead -- no drift ever accumulates to conflict with git. The repo's
# claude/ directory is deployed to ~/.claude entirely by copy. A `copy`
# src that is a directory is copied file by file. Genuine
# per-machine/runtime state belongs in ~/.claude/settings.local.json
# instead, which is intentionally never tracked or deployed by this
# script at all.
#
# `copy-guarded` entries are `copy` entries for JSON files whose live
# destination may hold edits worth keeping (e.g. work-only plugins
# enabled on one machine). The repo's version is always the base; the
# live file is compared with it as JSON (key order and formatting are
# ignored) and each real difference -- a key added, changed or deleted
# locally, or an entry added to / removed from a list of strings -- is
# shown with a keep-it prompt. The repo's file is then copied into place
# with the kept changes applied on top. Without a terminal to prompt on
# (e.g. under Ansible), the differences are printed and the script exits
# without touching anything further. -o/--overwrite skips all of this
# and copies the repo's version as is. Needs jq.
#
# `seed` entries are the opposite of `copy`: the destination is genuinely
# per-machine state that this repo must never track (e.g.
# ~/.config/sesh/local.toml, which can name work repos), but something
# else hard-fails if it's missing (sesh errors out on a missing `import`).
# The template is copied only when the destination doesn't exist yet, and
# an existing file is never compared or overwritten.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_HOME="${HOME}"

changed=0
unchanged=0
overwrite=0

usage() {
  printf 'Usage: %s [-o|--overwrite]\n' "$(basename "$0")"
}

while [ $# -gt 0 ]; do
  case "$1" in
    -o|--overwrite) overwrite=1 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 1 ;;
  esac
  shift
done

# kind:src (relative to REPO_DIR, empty for "dir"):dest (relative to $HOME)
MANIFEST=(
  "link:.zshrc:.zshrc"
  "link:tmux/.tmux.conf:.tmux.conf"
  "link:nvim:.config/nvim"
  "link:starship.toml:.config/starship.toml"
  "dir::.config/tmux"
  "link:tmux/plugins:.config/tmux/plugins"
  "link:tmux/options.conf:.config/tmux/options.conf"
  "link:tmux/clipboard.conf:.config/tmux/clipboard.conf"
  "link:tmux/bindings.conf:.config/tmux/bindings.conf"
  "link:tmux/popups.conf:.config/tmux/popups.conf"
  "link:tmux/plugins.conf:.config/tmux/plugins.conf"
  "link:tmux/theme.conf:.config/tmux/theme.conf"
  "link:tmux/theme-dark.conf:.config/tmux/theme-dark.conf"
  "link:tmux/theme-light.conf:.config/tmux/theme-light.conf"
  "link:tmux/apply-theme.sh:.config/tmux/apply-theme.sh"
  "link:tmux/after-plugins.conf:.config/tmux/after-plugins.conf"
  "link:.gitconfig:.gitconfig"
  "dir::.claude"
  "copy-guarded:claude/settings.json:.claude/settings.json"
  "copy:claude/statusline-command.sh:.claude/statusline-command.sh"
  "copy:claude/themes:.claude/themes"
  "copy:claude/skills/host-sync:.claude/skills/host-sync"
  "link:ghostty:.config/ghostty"
  "link:kitty:.config/kitty"
  "link:tuicr:.config/tuicr"
  "link:workmux/config.yaml:.config/workmux/config.yaml"
  "dir::.config/sesh"
  "link:sesh/sesh.toml:.config/sesh/sesh.toml"
  "seed:sesh/local.toml.example:.config/sesh/local.toml"
  "link:karabiner/karabiner.json:.config/karabiner/karabiner.json"
  "link:sway/theme.conf:.config/sway/config.d/theme.conf"
  "link:waybar:.config/waybar"
  "link:mako:.config/mako"
  "link:fuzzel:.config/fuzzel"
  "link:theme/switch.sh:.local/bin/theme-switch"
  "dir::working"
  "link:working/README.md:working/README.md"
  "dir::working/tmp"
  "dir::working/ai"
  "repos-compat::working/repos"
  "dir::working/daily-notes"
)

log() {
  printf '%s\n' "$1"
}

ensure_link() {
  local src="$REPO_DIR/$1"
  local dest="$TARGET_HOME/$2"
  local dest_dir
  dest_dir="$(dirname "$dest")"
  [ -d "$dest_dir" ] || mkdir -p "$dest_dir"

  if [ -L "$dest" ]; then
    local current
    current="$(readlink "$dest")"
    if [ "$current" = "$src" ]; then
      log "[ok] $2"
      unchanged=$((unchanged + 1))
      return
    fi
    rm "$dest"
    ln -s "$src" "$dest"
    log "[removed-stale] $2 (was -> $current)"
    changed=$((changed + 1))
    return
  fi

  if [ -e "$dest" ]; then
    rm -rf "$dest"
    ln -s "$src" "$dest"
    log "[replaced-non-symlink] $2"
    changed=$((changed + 1))
    return
  fi

  ln -s "$src" "$dest"
  log "[changed] $2"
  changed=$((changed + 1))
}

ensure_copy() {
  local src="$REPO_DIR/$1"
  local dest="$TARGET_HOME/$2"

  if [ -d "$src" ]; then
    ensure_copy_dir "$1" "$2"
    return
  fi

  local dest_dir
  dest_dir="$(dirname "$dest")"
  [ -d "$dest_dir" ] || mkdir -p "$dest_dir"

  if [ -L "$dest" ]; then
    rm "$dest"
    cp "$src" "$dest"
    log "[migrated-from-symlink] $2"
    changed=$((changed + 1))
    return
  fi

  if [ -f "$dest" ] && cmp -s "$src" "$dest"; then
    log "[ok] $2"
    unchanged=$((unchanged + 1))
    return
  fi

  cp "$src" "$dest"
  log "[changed] $2"
  changed=$((changed + 1))
}

# A destination that's still a symlink from the old `link` layout points
# back into this repo, so copying files into it would write into the
# working tree -- replace it with a real directory first.
ensure_copy_dir() {
  local dest="$TARGET_HOME/$2"

  if [ -L "$dest" ]; then
    local current
    current="$(readlink "$dest")"
    rm "$dest"
    log "[removed-stale] $2 (was a symlink -> $current, now a real directory)"
    changed=$((changed + 1))
  fi
  mkdir -p "$dest"

  local file
  while IFS= read -r file; do
    ensure_copy "$1/$file" "$2/$file"
  done < <(cd "$REPO_DIR/$1" && find . -type f | sed 's|^\./||' | sort)
}

# One JSON object per line for each real difference between the repo's
# JSON ($1) and the live one ($2). `kind` is added / changed / removed
# (a key), or list-added / list-removed (one entry of a list of strings,
# numbers or booleans -- order ignored). Lists holding objects or lists
# are compared as one value.
json_changes() {
  jq -n -c --slurpfile r "$1" --slurpfile l "$2" '
    def scalars: all(.[]; type != "object" and type != "array");
    def diff($r; $l; $p):
      if ($r | type) == "object" and ($l | type) == "object" then
        ($r + $l | keys_unsorted[]) as $k
        | if ($r | has($k) | not) then
            # A new object or list of scalars: offer each key/entry on its own
            if ($l[$k] | type) == "object" then diff({}; $l[$k]; $p + [$k])
            elif ($l[$k] | type) == "array" and ($l[$k] | scalars) then diff([]; $l[$k]; $p + [$k])
            else {kind: "added", path: ($p + [$k]), value: $l[$k]} end
          elif ($l | has($k) | not) then {kind: "removed", path: ($p + [$k]), repo: $r[$k]}
          else diff($r[$k]; $l[$k]; $p + [$k]) end
      elif ($r | type) == "array" and ($l | type) == "array" and ($r | scalars) and ($l | scalars) then
        (($l - $r)[] | {kind: "list-added", path: $p, value: .}),
        (($r - $l)[] | {kind: "list-removed", path: $p, value: .})
      elif $r == $l then empty
      else {kind: "changed", path: $p, repo: $r, value: $l} end;
    diff($r[0]; $l[0]; [])'
}

# The repo's JSON ($1) with the changes in $2 (json_changes lines) applied.
json_apply_changes() {
  jq --slurpfile ops "$2" '
    reduce $ops[] as $o (.;
      if $o.kind == "added" or $o.kind == "changed" then setpath($o.path; $o.value)
      elif $o.kind == "removed" then delpaths([$o.path])
      elif $o.kind == "list-added" then
        setpath($o.path; (getpath($o.path) // []) | if any(.[]; . == $o.value) then . else . + [$o.value] end)
      elif $o.kind == "list-removed" then setpath($o.path; (getpath($o.path) // []) - [$o.value])
      else . end)' "$1"
}

describe_change() {
  jq -r '
    (.path | join(".")) as $p
    | if .kind == "added" then "  + \($p) = \(.value | tojson)   (only in local)"
      elif .kind == "changed" then "  ~ \($p): \(.repo | tojson) (repo) -> \(.value | tojson) (local)"
      elif .kind == "removed" then "  - \($p)   (deleted locally; repo has \(.repo | tojson))"
      elif .kind == "list-added" then "  + \($p) += \(.value | tojson)   (only in local)"
      else "  - \($p) -= \(.value | tojson)   (deleted locally)" end' <<< "$1"
}

ensure_copy_guarded() {
  local src="$REPO_DIR/$1"
  local dest="$TARGET_HOME/$2"

  if [ "$overwrite" -eq 1 ] || [ ! -f "$dest" ] || [ -L "$dest" ] || cmp -s "$src" "$dest"; then
    ensure_copy "$1" "$2"
    return
  fi

  if ! command -v jq >/dev/null 2>&1; then
    log "[error] $2 differs from the repo's $1 and jq (needed to merge them) isn't installed -- install jq, or pass -o or --overwrite to replace it"
    exit 1
  fi

  local changes
  changes="$(json_changes "$src" "$dest")" || {
    log "[error] couldn't compare $2 with the repo's $1 as JSON -- fix it, or pass -o or --overwrite to replace it"
    exit 1
  }

  if [ -z "$changes" ]; then
    log "[ok] $2 (differs from $1 only in key order or formatting)"
    unchanged=$((unchanged + 1))
    return
  fi

  if [ ! -t 0 ]; then
    log "[error] $2 has local changes not in the repo's $1:"
    while IFS= read -r change; do describe_change "$change"; done <<< "$changes"
    log "  Run install.sh in a terminal to choose which to keep, or pass -o or --overwrite to replace it"
    exit 1
  fi

  log "$2 has local changes not in the repo's $1:"
  local kept_file kept=0 total=0 change answer
  kept_file="$(mktemp)"
  while IFS= read -r change <&3; do
    total=$((total + 1))
    describe_change "$change"
    read -r -p "    Keep this change? [Y/n] " answer
    case "$answer" in
      [nN]|[nN][oO]) ;;
      *) printf '%s\n' "$change" >> "$kept_file"; kept=$((kept + 1)) ;;
    esac
  done 3<<< "$changes"

  local merged
  merged="$(mktemp "$dest.XXXXXX")"
  json_apply_changes "$src" "$kept_file" > "$merged"
  rm -f "$kept_file"
  mv "$merged" "$dest"
  log "[changed] $2 (repo's $1 + ${kept} of ${total} local changes kept)"
  changed=$((changed + 1))
}

ensure_seed() {
  local src="$REPO_DIR/$1"
  local dest="$TARGET_HOME/$2"
  local dest_dir
  dest_dir="$(dirname "$dest")"
  [ -d "$dest_dir" ] || mkdir -p "$dest_dir"

  if [ -e "$dest" ] || [ -L "$dest" ]; then
    log "[ok] $2"
    unchanged=$((unchanged + 1))
    return
  fi

  cp "$src" "$dest"
  log "[seeded] $2"
  changed=$((changed + 1))
}

ensure_real_dir() {
  local dest="$TARGET_HOME/$1"

  if [ -L "$dest" ]; then
    local current
    current="$(readlink "$dest")"
    rm "$dest"
    mkdir -p "$dest"
    log "[removed-stale] $1 (was a symlink -> $current, now a real directory)"
    changed=$((changed + 1))
    return
  fi

  if [ -d "$dest" ]; then
    log "[ok] $1"
    unchanged=$((unchanged + 1))
    return
  fi

  mkdir -p "$dest"
  log "[changed] $1"
  changed=$((changed + 1))
}

# Backwards compatibility for hosts/repos that still hardcode ~/repos
# paths: if a legacy ~/repos already exists, point working/repos at it
# instead of creating a second, empty repos directory. TODO once every
# reference to ~/repos is updated to ~/working/repos, delete this function,
# the legacy-~/repos branch's callers, and go back to a plain
# "dir::working/repos" manifest entry.
ensure_working_repos() {
  local dest="$TARGET_HOME/$1"
  local legacy="$TARGET_HOME/repos"

  if [ ! -d "$legacy" ] || [ -L "$legacy" ]; then
    ensure_real_dir "$1"
    return
  fi

  if [ -L "$dest" ]; then
    local current
    current="$(readlink "$dest")"
    if [ "$current" = "$legacy" ]; then
      log "[ok] $1"
      unchanged=$((unchanged + 1))
      return
    fi
    rm "$dest"
    ln -s "$legacy" "$dest"
    log "[removed-stale] $1 (was -> $current)"
    changed=$((changed + 1))
    return
  fi

  if [ -d "$dest" ]; then
    if [ -z "$(ls -A "$dest" 2>/dev/null)" ]; then
      rmdir "$dest"
      ln -s "$legacy" "$dest"
      log "[changed] $1 (empty dir replaced with symlink to ~/repos)"
      changed=$((changed + 1))
      return
    fi
    log "[error] $1 is a non-empty real directory but ~/repos also exists -- resolve manually"
    exit 1
  fi

  if [ -e "$dest" ]; then
    log "[error] $1 exists and is not a directory or symlink -- resolve manually"
    exit 1
  fi

  ln -s "$legacy" "$dest"
  log "[changed] $1 (symlinked to ~/repos)"
  changed=$((changed + 1))
}

ensure_submodules() {
  local status
  status="$(git -C "$REPO_DIR" submodule status)"
  [ -n "$status" ] || return

  local uninitialized
  uninitialized="$(printf '%s\n' "$status" | grep '^-' || true)"

  if [ -z "$uninitialized" ]; then
    log "[ok] git submodules"
    unchanged=$((unchanged + 1))
    return
  fi

  git -C "$REPO_DIR" submodule update --init --recursive
  while IFS= read -r line; do
    log "[changed] submodule $(printf '%s\n' "$line" | awk '{print $2}') initialized"
  done <<< "$uninitialized"
  changed=$((changed + 1))
}

ensure_submodules

for entry in "${MANIFEST[@]}"; do
  IFS=':' read -r kind src dest <<< "$entry"
  case "$kind" in
    link) ensure_link "$src" "$dest" ;;
    dir) ensure_real_dir "$dest" ;;
    copy) ensure_copy "$src" "$dest" ;;
    copy-guarded) ensure_copy_guarded "$src" "$dest" ;;
    seed) ensure_seed "$src" "$dest" ;;
    repos-compat) ensure_working_repos "$dest" ;;
    *)
      log "[error] unknown manifest kind: $kind"
      exit 1
      ;;
  esac
done

# First run only: point fzf/lazygit/btop/Claude Code at the dark tokyonight
# variant until tmux sees the terminal's actual light/dark mode
# (theme/switch.sh). Later runs leave the current variant alone.
theme_state="${XDG_STATE_HOME:-$TARGET_HOME/.local/state}/tokyonight/variant"
if [ -f "$theme_state" ]; then
  log "[ok] theme variant ($(cat "$theme_state"))"
  unchanged=$((unchanged + 1))
else
  "$REPO_DIR/theme/switch.sh" --init
  log "[changed] theme variant (dark)"
  changed=$((changed + 1))
fi

# Put every lazy.nvim plugin on the commit nvim/lazy-lock.json pins, so all
# machines run the same plugin versions. Plugins are updated on one machine
# (`:Lazy update`) and the lockfile committed; everywhere else, pulling and
# re-running this script catches up (nvim/README.md, "Plugin updates").
# Skipped without a lockfile: `Lazy restore` would then move every plugin to
# its latest commit.
#
# Trap: when nvim starts and lazy installs a missing plugin (a new machine,
# or a pull that added one), lazy rewrites the whole lockfile with the
# commits currently installed *before* `Lazy! restore` runs, so the restore
# then has nothing to do. So the lockfile is saved first; if lazy rewrote it,
# it's put back and the restore runs again (the plugin is installed by then).
# The result is checked against the lockfile itself.
plugin_revs() {
  local d
  for d in "$1"/*/; do
    [ -e "$d.git" ] && printf '%s %s\n' "$(basename "$d")" "$(git -C "$d" rev-parse HEAD 2>/dev/null)"
  done
  return 0
}

# Locked plugins whose installed commit isn't the one nvim/lazy-lock.json pins.
lock_mismatches() {
  local name sha have
  while read -r name sha; do
    have="$(git -C "$1/$name" rev-parse HEAD 2>/dev/null || echo missing)"
    [ "$have" = "$sha" ] || printf '%s ' "$name"
  done < <(sed -nE 's/^  "([^"]+)": \{.*"commit": "([0-9a-f]+)".*/\1 \2/p' "$2")
  return 0
}

lazy_restore() {
  nvim --headless "+Lazy! restore" +qa >"$restore_log" 2>&1 || {
    log "[error] nvim plugins: Lazy restore failed, see $restore_log"
    exit 1
  }
}

lockfile="$REPO_DIR/nvim/lazy-lock.json"
if ! command -v nvim >/dev/null 2>&1; then
  log "[skip] nvim plugins (nvim not installed)"
elif [ ! -f "$lockfile" ]; then
  log "[skip] nvim plugins (no nvim/lazy-lock.json)"
else
  lazy_dir="${XDG_DATA_HOME:-$TARGET_HOME/.local/share}/nvim/lazy"
  restore_log="${XDG_STATE_HOME:-$TARGET_HOME/.local/state}/dotfiles-lazy-restore.log"
  mkdir -p "$(dirname "$restore_log")"
  saved_lock="$(mktemp)"
  cp "$lockfile" "$saved_lock"
  before="$(plugin_revs "$lazy_dir")"
  lazy_restore
  if ! cmp -s "$saved_lock" "$lockfile"; then
    cp "$saved_lock" "$lockfile"
    lazy_restore
  fi
  if ! cmp -s "$saved_lock" "$lockfile"; then
    cp "$saved_lock" "$lockfile"
  fi
  rm -f "$saved_lock"
  mismatched="$(lock_mismatches "$lazy_dir" "$lockfile")"
  if [ -n "$mismatched" ]; then
    log "[error] nvim plugins not on nvim/lazy-lock.json's commits: ${mismatched}(see $restore_log)"
    exit 1
  elif [ "$before" = "$(plugin_revs "$lazy_dir")" ]; then
    log "[ok] nvim plugins (match nvim/lazy-lock.json)"
    unchanged=$((unchanged + 1))
  else
    log "[changed] nvim plugins (restored to nvim/lazy-lock.json)"
    changed=$((changed + 1))
  fi
fi

log "changed=${changed} unchanged=${unchanged}"
