-- tokyonight: custom night colours (lua/tokyonight-cyberpunk.lua) when
-- 'background' is dark, stock tokyonight-day when it's light. nvim detects
-- the terminal's background at startup and reloads the colorscheme whenever
-- 'background' changes, so it follows Ghostty's light/dark switch like the
-- rest of the tool stack (see theme/README.md).
return {
  'folke/tokyonight.nvim',
  priority = 999,
  opts = {
    style = 'night',
    light_style = 'day',
    dim_inactive = true,
    styles = {
      comments = { italic = false },
    },
    on_colors = function(c)
      if vim.o.background == 'dark' then
        require('tokyonight-cyberpunk').on_colors(c)
      end
    end,
    on_highlights = function(hl, c)
      -- tokyonight derives SnacksDashboardHeader from c.cyan; paint it purple.
      hl.SnacksDashboardHeader = { fg = c.purple }
    end,
    plugins = {},
  },
  config = function(_, opts)
    require('tokyonight').setup(opts)
    vim.cmd.colorscheme 'tokyonight'
  end,
}
