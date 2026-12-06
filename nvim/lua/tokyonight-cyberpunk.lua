-- Brian's custom tokyonight-night colors: the single source of truth for
-- the dark theme across the whole tool stack.
--
--   * nvim reads it via plugins/ui/colorschemes/tokyonight.lua.
--   * theme/generate.lua feeds it to tokyonight's own extras templates to
--     write the Ghostty/kitty/lazygit/fzf/btop/fuzzel/... themes, and
--     derives the hand-mapped ones (tmux2k, Claude Code, sway, ...) from it.
--
-- Change a color here, then run `theme/generate.sh` from the repo root and
-- commit what it rewrites. Light mode is stock tokyonight-day, untouched.
local M = {}

M.overrides = {
  bg = '#07080b',
  bg_dark = '#05070a',
  fg = '#f4f6fb',
  cyan = '#22d3ee',
  blue = '#22d3ee',
  magenta = '#8b7cff',
  purple = '#8b7cff',
  green = '#7cff9b',
  yellow = '#fbbf24',
  comment = '#5b6472',
  border = '#232838',
}

--- tokyonight `on_colors` hook for the night style.
---
--- tokyonight derives the 16 terminal ANSI colors *before* calling
--- on_colors, so overriding blue/green/... alone leaves them stock. This
--- re-derives them from the overridden colors (same formula as
--- tokyonight.colors.setup) so terminals match the editor.
---@param c ColorScheme
function M.on_colors(c)
  for k, v in pairs(M.overrides) do
    c[k] = v
  end
  local brighten = require('tokyonight.util').brighten
  local t = c.terminal
  for _, name in ipairs { 'green', 'yellow', 'blue', 'magenta', 'cyan' } do
    t[name] = c[name]
    t[name .. '_bright'] = brighten(c[name])
  end
  t.white_bright = c.fg
end

return M
