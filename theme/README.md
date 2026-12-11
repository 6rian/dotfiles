# Theme: tokyonight everywhere

One look across the whole tool stack, taken from Neovim's tokyonight config:

- **Dark: `tokyonight-cyberpunk`**: tokyonight-night with Brian's custom
  colors (`nvim/lua/tokyonight-cyberpunk.lua`).
- **Light: `tokyonight-day`**: stock tokyonight-day.

## Where the colors come from

`nvim/lua/tokyonight-cyberpunk.lua` is the single source of truth. Neovim
uses it as tokyonight's `on_colors` hook, and `theme/generate.sh` loads the
exact same tokyonight opts (`nvim/lua/plugins/ui/colorschemes/tokyonight.lua`)
to write every other tool's theme:

| Tool | Generated file(s) | How |
|---|---|---|
| Ghostty | `ghostty/themes/tokyonight-{cyberpunk,day}` | tokyonight extra (+ background opacity) |
| kitty | `kitty/tokyonight-{cyberpunk,day}.conf` | tokyonight extra |
| lazygit | `lazygit/tokyonight-{cyberpunk,day}.yml` | tokyonight extra |
| fzf (and fzf-tab) | `fzf/tokyonight-{cyberpunk,day}.opts` | tokyonight extra, colors only (no layout changes) |
| btop | `btop/tokyonight-{cyberpunk,day}.theme` | tokyonight extra |
| Windows Terminal | `windows-terminal/tokyonight-{cyberpunk,day}.json` | tokyonight extra, installed by hand |
| tmux (tmux2k) | `tmux/theme-{dark,light}.conf` | `templates/tmux2k.conf` |
| Claude Code | `claude/themes/tokyonight-{cyberpunk,day}.json` | `templates/claude.json` |
| tuicr | `tuicr/themes/tokyonight-cyberpunk.{toml,tmTheme}` (light: built-in `tokyo-night-day`) | `templates/tuicr.toml`; syntax colors from the sublime extra |
| fuzzel | `[colors]` block in `fuzzel/fuzzel.ini` | tokyonight extra, dark only |
| sway, mako, waybar | marked block in `sway/theme.conf` and `mako/config`; `waybar/colors.css` | `templates/`, dark only |

Nothing else needs a theme file: starship, the Claude status line and tabby use
ANSI colors or nvim highlight groups, so they follow the terminal palette.

One deliberate difference from plain tokyonight: tokyonight derives the 16
terminal ANSI colors *before* `on_colors` runs, so overriding `blue`/`green`/...
alone would leave terminals on stock colors. `tokyonight-cyberpunk.lua`
re-derives them, so nvim's `:terminal`, Ghostty, kitty and Windows Terminal all
get the custom cyan/purple/green/yellow.

## Changing a color

1. Edit `nvim/lua/tokyonight-cyberpunk.lua` (or a template in `theme/templates/`).
2. Run `theme/generate.sh`. It uses the tokyonight.nvim that lazy installed
   (`~/.local/share/nvim/lazy/tokyonight.nvim`, pinned by `nvim/lazy-lock.json`);
   override with `TOKYONIGHT_DIR=...`.
3. Commit the source change and every file it rewrote. Re-running with no
   changes rewrites nothing.

Never hand-edit a generated file: the next run overwrites it. Files that mix
hand-written settings with colors (`sway/theme.conf`, `mako/config`,
`fuzzel/fuzzel.ini`) only have the block between the
`>>> tokyonight colors` / `<<< tokyonight colors` markers rewritten.

## Light/dark switching

| Follows the system/terminal by itself | Switched by `theme-switch` |
|---|---|
| Ghostty (`theme = light:...,dark:...`), kitty (`*-theme.auto.conf`), Neovim (re-loads tokyonight when `'background'` changes), tuicr (`appearance = "system"`), tmux (its own hooks) | fzf, lazygit, btop, Claude Code |

`theme-switch` (`theme/switch.sh`, installed to `~/.local/bin`) handles the
tools that can't see the terminal's mode:

- **fzf**: `FZF_DEFAULT_OPTS_FILE` → `~/.local/state/tokyonight/fzf.opts`
- **lazygit**: `LG_CONFIG_FILE` → your normal config, then `~/.local/state/tokyonight/lazygit.yml`
- **btop**: `color_theme = "tokyonight"` → `~/.config/btop/themes/tokyonight.theme`
- **Claude Code**: `"theme": "custom:tokyonight"` → `~/.claude/themes/tokyonight.json`.
  Claude Code watches that directory, so it re-themes live.

`theme-switch` swaps those links/files. fzf and lazygit read them on every run.
btop reads its theme at startup. tmux's `apply-theme.sh` calls `theme-switch`
on every light/dark report from Ghostty, including over SSH, so the remote
host's tools switch too. `install.sh` runs `theme-switch --init` once (dark).
Run `theme-switch` to print the current variant, or `theme-switch light|dark`
to set it by hand, e.g. on a host with no tmux running.

The NixOS desktop (sway, waybar, mako, fuzzel) has no light mode, so it only
gets the dark variant.

## Applied by hand

- **Windows Terminal**: see `windows-terminal/README.md`.
