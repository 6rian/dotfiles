# tmux

My tmux setup: `C-Space` prefix, vim-style navigation shared with Neovim,
popups for everything (sessions, files, scratch shell), a cyberpunk status
bar matched to the Neovim/kitty/Ghostty theme, and sessions that survive
reboots. The status bar follows Ghostty's (and so macOS's) light/dark mode.

```
tmux/
├── .tmux.conf          # entry file: sources the parts below, runs TPM
├── options.conf        # options
├── clipboard.conf      # OSC 52 clipboard settings
├── bindings.conf       # key bindings
├── popups.conf         # popup/menu look and popup bindings
├── plugins.conf        # TPM plugins and their options
├── theme.conf          # tmux2k status bar
├── theme-dark.conf     # dark palette (status bar, popup borders)
├── theme-light.conf    # light palette
├── apply-theme.sh      # switches palettes when the terminal's theme changes
├── after-plugins.conf  # overrides that must follow TPM
└── plugins/tmux2k/     # vendored status-bar theme (loaded manually, not via TPM)
```

## Where things live

`~/.tmux.conf` is only the entry file. It sources the parts from
`~/.config/tmux/` in this order:

| Order | File | Holds |
|---|---|---|
| 1 | `options.conf` | Terminal features and extended keys, mouse, vi copy mode and command prompt, indexes, window naming, `detach-on-destroy`, status position, scrollback, titles, `repeat-time`, `focus-events`, `allow-passthrough`, and the values that used to come from tmux-sensible |
| 2 | `clipboard.conf` | `set-clipboard on` and `get-clipboard request`, nothing else |
| 3 | `bindings.conf` | Reload (`prefix r`), prefix, splits, window/pane movement, `C-S-←/→`, resizing, `prefix L` |
| 4 | `popups.conf` | Popup/menu style and borders, `prefix a` / `f` / `F` / `g` |
| 5 | `plugins.conf` | Every `@plugin` line and plugin option. resurrect/continuum stay last |
| 6 | `theme.conf` | tmux2k options, the palette for the current theme (`theme-dark.conf` or `theme-light.conf`), then loads tmux2k and sets the light/dark hooks |
| 7 | TPM | `run ~/.tmux/plugins/tpm/tpm`, in `.tmux.conf` itself |
| 8 | `after-plugins.conf` | Bindings that must override a plugin (`prefix Space`, `prefix ?`) |
| 9 | `local.conf` | **Untracked**, optional per-host overrides (`source-file -q`). Create it by hand in `~/.config/tmux/` |

Rules for editing:
- **Source parts with literal `source-file ~/.config/tmux/X.conf` lines in
  `.tmux.conf`.** TPM finds `@plugin` lines by scanning the entry file's text
  and follows only plain, one-level `source-file` lines, so `plugins.conf`
  must be sourced directly from `.tmux.conf`. No `-F`, no nesting, no
  trailing comments on those lines.
- **Nothing after TPM may set `status-right`**, including `local.conf`, or
  continuum's autosave silently stops.
- **A new part needs a manifest entry** in `installer/manifest.yaml`'s tmux group
  (`- { kind: link, src: tmux/X.conf, dest: .config/tmux/X.conf }`).
- **`prefix r` doesn't unset anything.** After removing a setting, restart the
  server (or set it back by hand) to see the real result.

## Install

`install.sh` at the repo root (or the homelab Ansible playbooks) handles it:

| Link | Target |
|---|---|
| `~/.tmux.conf` | `tmux/.tmux.conf` |
| `~/.config/tmux/*.conf` | `tmux/*.conf`, one link per part (see [Where things live](#where-things-live)) |
| `~/.config/tmux/apply-theme.sh` | `tmux/apply-theme.sh` |
| `~/.config/tmux/plugins` | `tmux/plugins` (for tmux2k) |

The config clones TPM itself on first start and installs the plugins. After
adding or removing a plugin, use `prefix I` to install or `prefix U` to update.

### External tools

| Tool | Used by | Notes |
|---|---|---|
| `fzf` ≥ 0.53 | sessionx | `Brewfile` covers macOS. On Linux without brew, use mise's fzf and make sure it comes before apt's (0.29) on tmux's `PATH`. tmux has to be started from a shell that has mise loaded |
| `zoxide` | sessionx, file picker | Typing a name that isn't a session falls through to zoxide |
| `sesh` | `prefix L` | Only used for "last session" now (see below) |
| `tmux-file-picker` | `prefix f` / `F` | **Installed by hand** to `~/.local/bin`. Not in this repo or `install.sh` |
| `fd` / `fdfind` | file picker | Ubuntu's `fdfind` name works too, because the picker falls back to it |
| `workmux` | `prefix a` | `Brewfile`: `raine/workmux/workmux` |
| `lazygit` | `prefix g` | `Brewfile` on macOS; installed by the homelab Ansible on Linux |

## Core behavior

- **Prefix:** `C-Space` (press `C-Space C-Space` to send it through to the app).
- Windows and panes are numbered **from 1**, and windows renumber when one closes.
- **The status bar is at the top.**
- **Popups and menus use the terminal's own colors**, with a rounded border in
  the theme's highlight color (`#27a1b9` dark, `#4094a3` light). tmux 3.8 otherwise draws them gray, and it misdetects
  Ghostty's dark background as light.
- **Windows are auto-named after their directory** (`automatic-rename-format
  "#{b:pane_current_path}"`). Rename one with `prefix ,` to pin its name.
- **The terminal's title follows tmux** (`set-titles`): Ghostty's tab/window
  title shows `session: window`, or `session: pane title` when an app has set
  one (Claude Code sets its current task, e.g. `✳ Fix the tests`). When the
  tmux server was started over SSH, the title starts with the host:
  `[devbox] session: window`.
- **workmux agent status shows in the window list:** 🤖 working, 💬 waiting
  for you, ✅ done (💬/✅ clear when you visit the window). The icon comes
  from `@tmux2k-window-list-format` in `theme.conf`; workmux's own format
  rewrite is turned off in `workmux/config.yaml`.
- **`detach-on-destroy off`:** closing the last window of a session switches
  you to another session instead of detaching.
- **New splits open in the current pane's directory.**
- **Mouse on, vi copy mode, 100k lines of scrollback.** `escape-time` is left
  at tmux's default (10ms).
- **No prefix key repeat** (`repeat-time 0`): a key pressed after a prefix
  command is always a fresh key. The built-in repeatable keys (`prefix ←↑↓→`
  and `prefix M-←↑↓→` resizing) don't repeat.
- **vi keys everywhere:** copy mode (`mode-keys vi`) and the command prompt
  (`prefix :`, `status-keys vi`). Press `Esc` in the prompt for normal mode.
- **`TERM` inside tmux is `tmux-256color`** (tmux's default), so italics and
  undercurl work in nvim.
- **Clipboard over OSC 52, both ways.** Yanks reach the outer terminal, and
  paste requests (e.g. from nvim) ask the outer terminal, so the system
  clipboard works over SSH.
- **Extended keys are on** (`xterm*:extkeys`), so modified keys reach nvim intact.
- **`focus-events on`**, so nvim notices when you come back to a pane (it
  re-reads files an agent changed).
- **`allow-passthrough all`:** apps can send escape sequences (e.g. desktop
  notifications) to Ghostty even from windows that aren't visible, such as a
  background agent's window. `on` would drop those.

## Keymaps

`prefix` = `C-Space`. Press `prefix ?` (which-key) for a browsable menu of everything.

### Sessions

| Keys | Action |
|---|---|
| `prefix s` | **sessionx**: fuzzy session picker with pane preview |
| `prefix S` | New session (prompts for a name) |
| `prefix L` | Jump to the last session (`sesh last`) |
| `prefix (` / `prefix )` | Previous / next session |
| `prefix d` | Detach |
| `prefix C-s` / `prefix C-r` | Save / restore sessions now (resurrect) |

**Inside sessionx:**

| Keys | Action |
|---|---|
| `Enter` | Switch to the session. A name that isn't a session creates one in that name's zoxide match. A picked directory creates a session named after the directory |
| `C-p` / `C-n` | Move the selection up / down |
| `C-u` / `C-d` | Scroll the preview up / down |
| `Alt-Backspace` | Kill the selected session |
| `C-r` | Rename the session |
| `C-w` | List windows instead of sessions |
| `C-t` | Preview as a tree of sessions and windows |
| `C-f` | List zoxide directories |
| `C-x` | Browse `~/repos` |
| `C-e` | Browse subdirectories of the directory tmux's config was last loaded from (sessionx reads the path at load time) |
| `C-b` | Back to the session list |
| `?` | Show or hide the preview |
| `Esc` | Close |

### Windows

| Keys | Action |
|---|---|
| `prefix c` | New window |
| `Shift-←` / `Shift-→` | Previous / next window (no prefix) |
| `Ctrl-Shift-←` / `Ctrl-Shift-→` | Move the current window left / right (no prefix) |
| `prefix 1`…`9` | Go to window N |
| `prefix l` | Last window |
| `prefix ,` | Rename window |
| `prefix w` | Window/session tree |

### Panes

| Keys | Action |
|---|---|
| `prefix v` / `prefix -` | Split top/bottom |
| `prefix h` / `prefix \|` | Split left/right |
| `C-h` `C-j` `C-k` `C-l` | Move between panes **and nvim splits** (vim-tmux-navigator; `C-←`/`C-→` also work). Passed through to fzf when fzf has focus |
| `prefix C-l` | Clear screen (since `C-l` is taken by navigation) |
| `M-h` `M-j` `M-k` `M-l` | Resize the pane by 8 (passed through to nvim when nvim is focused) |
| `prefix z` | Zoom / unzoom |
| `prefix x` | Kill the pane (no confirmation) |
| `prefix *` | Kill a hung process in the pane (cowboy) |
| `prefix Space` | Cycle layouts |
| `prefix !` | Break the pane out into its own window |

### Popups and tools

| Keys | Action |
|---|---|
| `prefix t` | **floax**: floating scratch shell (90%, follows the current directory) |
| `prefix P` | floax menu (resize, embed into the window, etc.) |
| `C-M-s` / `C-M-b` / `C-M-f` / `C-M-r` | Inside floax: shrink / grow / full size / reset size |
| `C-M-e` | Inside floax: embed the popup as a regular window |
| `prefix f` | Fuzzy-pick a **file** and insert its path into the pane |
| `prefix F` | Fuzzy-pick a **directory** and insert its path |
| `prefix a` | workmux dashboard |
| `prefix g` | lazygit in a popup, in the current pane's directory (replaces tmux 3.8's default `prefix g` "move" key table for floating panes) |
| `prefix \` or `prefix Enter` | tmux-menus (mouse-friendly menus for everything) |
| `prefix ?` | which-key menu |

### Copy mode (vi)

| Keys | Action |
|---|---|
| `prefix [` | Enter copy mode (or scroll up with the mouse) |
| `Space` / `Enter` | Start selection / copy (goes to the system clipboard via OSC 52) |
| `v` | Toggle rectangle selection |
| `M-h` `M-j` `M-k` `M-l` | Resize the pane by 5 |

### Config and plugins

| Keys | Action |
|---|---|
| `prefix r` | Reload `~/.tmux.conf` |
| `prefix I` | TPM: install plugins |
| `prefix U` | TPM: update plugins |
| `prefix M-u` | TPM: remove plugins no longer in the config |

## Plugins

Managed by [TPM](https://github.com/tmux-plugins/tpm) unless noted:

| Plugin | Purpose |
|---|---|
| [vim-tmux-navigator](https://github.com/christoomey/vim-tmux-navigator) | Same `C-hjkl` moves across nvim and tmux. Its `C-\` and `C-Space` bindings are removed so they don't clash with the prefix |
| [tmux-sessionx](https://github.com/omerxx/tmux-sessionx) | Session picker (`prefix s`). Hides floax's `scratch` session |
| [tmux-floax](https://github.com/omerxx/tmux-floax) | Floating scratch pane (`prefix t`) |
| [tmux-cowboy](https://github.com/tmux-plugins/tmux-cowboy) | Kill a hung process (`prefix *`) |
| [tmux-menus](https://github.com/jaclu/tmux-menus) | Popup menus (`prefix \`) |
| [tmux-which-key](https://github.com/alexwforsythe/tmux-which-key) | Key discovery (`prefix ?`; its default `prefix Space` is given back to `next-layout`) |
| [tmux2k](https://github.com/2KAbhishek/tmux2k) | Status bar, **vendored** in `plugins/tmux2k` |
| [tmux-resurrect](https://github.com/tmux-plugins/tmux-resurrect) + [tmux-continuum](https://github.com/tmux-plugins/tmux-continuum) | Autosave every 15 minutes, auto-restore on server start |

## Status bar

tmux2k with the `cyberpunk` theme and every color overridden, in two palettes
that match Neovim and the rest of the tool stack. Both files are **generated**
by `theme/generate.sh` from `theme/templates/tmux2k.conf`; edit the template or
the palette (`nvim/lua/tokyonight-cyberpunk.lua`), not the files (see
`theme/README.md`).

| Palette | File | Matches |
|---|---|---|
| Dark | `theme-dark.conf` | `tokyonight-cyberpunk`: tokyonight-night with Brian's custom colors (background `#07080b`, cyan `#22d3ee`, purple `#8b7cff`, green `#7cff9b`, yellow `#fbbf24`). Dark text on bright segments |
| Light | `theme-light.conf` | Stock `tokyonight-day`. White text on saturated segments |

- **Left:** session · git
- **Right:** cpu · ram · time

**Light/dark switching.** Ghostty follows macOS and reports each switch to
tmux, which runs its `client-light-theme` / `client-dark-theme` hooks. They
call `apply-theme.sh`, which runs `theme-switch` (re-themes fzf, lazygit,
btop and Claude Code), then sources the matching palette and re-runs
tmux2k. The palette also sets the popup, menu and floax borders. Startup and
`prefix r` pick the palette from `#{client_theme}`. A server's very first
start has no client yet, so it starts dark and switches as soon as Ghostty
reports light. Over SSH, the remote tmux follows the local Ghostty.

- **The palette is server-wide.** With two clients in different themes
  attached, the last one to switch wins.
- **Both palette files must set the same options.** Switching sources one on
  top of the other, so an option only one of them sets would stick.

Segment foregrounds were picked for WCAG contrast (every light pair is at
least 4.5:1). The comments in the palette files explain the choices and an
upstream tmux2k bug where `pink` reads `@tmux2k-light-purple`.

## Gotchas

- **resurrect/continuum must stay the last plugins.** continuum's autosave
  hooks into `status-right` and silently stops if tmux2k overwrites it
  afterwards. `apply-theme.sh` re-runs tmux2k after TPM, so it copies
  continuum's interpolation over to the new `status-right` itself.
- **Don't reload while another tmux server is running** (e.g. a
  `tmux -L test` server). When the config loads, continuum counts tmux
  processes, and if it finds another server it leaves autosave off for the
  server you reloaded. Autosave stays off until a reload with no other
  server running. Check that it's on with
  `tmux show -gv status-right | grep continuum_save`.
- **The resurrect save dir is pinned** to `~/.local/share/tmux/resurrect`, so
  it's the same on every host.
- **`prefix L` uses sesh,** because tmux's native last-session loses track of
  the previous session once one is closed with `detach-on-destroy off`.
- **`extkeys` is set at a fixed index** (`terminal-features[90]`), not
  appended, so `prefix r` doesn't add a duplicate entry on every reload.
