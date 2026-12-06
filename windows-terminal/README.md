# Windows Terminal — Tokyo Night

Color schemes for Windows Terminal (the terminal app WSL actually renders
through — WSL itself has no color config of its own), matching Neovim and
the rest of the tool stack:

- `tokyonight-cyberpunk.json`: tokyonight-night with Brian's custom colors
  (background `#07080b`, cyan `#22d3ee`, purple `#8b7cff`, green `#7cff9b`,
  yellow `#fbbf24`).
- `tokyonight-day.json`: stock tokyonight-day.

Both are **generated** by `theme/generate.sh` (tokyonight.nvim's own
Windows Terminal template); see `theme/README.md`. Don't edit them by hand.

Not symlinked/automated by Ansible or `install.sh` — Windows/WSL isn't a
managed host in this project (see the homelab repo's
`context/tasks/2026-09-08-dotfiles-install-script/plan.md`, "explicitly
out of scope"). Install by hand:

1. Open Windows Terminal → Settings → open JSON config (bottom-left icon,
   or `Ctrl+Shift+,`).
2. Copy the JSON object from `tokyonight-cyberpunk.json` (everything after
   the leading `#` comment lines) into the `"schemes"` array. Add
   `tokyonight-day.json` too if you want a light scheme.
3. On the WSL profile (Settings → your WSL distro → Additional settings →
   Appearance), set **Color scheme** to `Tokyo Night Cyberpunk`. Windows
   Terminal can also follow the Windows light/dark setting: set the
   profile's `colorScheme` to `{"dark": "Tokyo Night Cyberpunk", "light": "Tokyo Night Day"}`.
