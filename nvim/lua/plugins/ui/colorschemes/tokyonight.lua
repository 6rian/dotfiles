return {
  'folke/tokyonight.nvim',
  priority = 999,
  opts = {
    style = 'night',
    dim_inactive = true,
    on_colors = function(c)
      c.bg = '#07080b'
      c.bg_dark = '#05070a'
      c.fg = '#f4f6fb'
      c.cyan = '#22d3ee'
      c.blue = '#22d3ee'
      c.magenta = '#8b7cff'
      c.purple = '#8b7cff'
      c.green = '#7cff9b'
      c.yellow = '#fbbf24'
      c.comment = '#5b6472'
      c.border = '#232838'
    end,
    plugins = {},
  },
  config = function(_, opts)
    require('tokyonight').setup(opts)
    vim.cmd.colorscheme 'tokyonight-night'
    vim.cmd.hi 'Comment gui=none'
    -- tokyonight derives SnacksDashboardHeader from c.cyan; paint it in the fg colour.
    vim.cmd.hi 'SnacksDashboardHeader guifg=#8b7cff'
  end,
}
