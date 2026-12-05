-- Custom Plugin Keymaps
local keymap = vim.keymap

-- Colorizer
keymap.set('n', '<leader>ca', '<cmd>ColorizerAttachToBuffer<CR>', { desc = 'Colorizer: Attach to buffer', noremap = true })
keymap.set('n', '<leader>cd', '<cmd>ColorizerDetachFromBuffer<CR>', { desc = 'Colorizer: Detach from buffer', noremap = true })
keymap.set('n', '<leader>cr', '<cmd>ColorizerReloadAllBuffers<CR>', { desc = 'Colorizer: Reload all buffers', noremap = true })
keymap.set('n', '<leader>ct', '<cmd>ColorizerToggle<CR>', { desc = 'Colorizer: Toggle', noremap = true })

return {
  { import = 'plugins.ai.copilot' },

  { import = 'plugins.coding.autotag' },
  { import = 'plugins.coding.highlights' },
  { import = 'plugins.coding.lsp' },
  { import = 'plugins.coding.todo-comments' },
  { import = 'plugins.coding.trouble' },
  { import = 'plugins.coding.typescript' },

  { import = 'plugins.editor.blink' },
  { import = 'plugins.editor.diffview' },
  { import = 'plugins.editor.gitsigns' },
  { import = 'plugins.editor.guess-indent' },
  { import = 'plugins.editor.lualine' },
  { import = 'plugins.editor.marks' },
  { import = 'plugins.editor.mini' },
  { import = 'plugins.editor.snacks' },
  { import = 'plugins.editor.tmux' },

  { import = 'plugins.formatting.conform' },

  { import = 'plugins.ui.colorizer' },
  { import = 'plugins.ui.colorschemes.catppuccin' },
  -- { import = 'plugins.ui.colorschemes.citruszest' },
  -- { import = 'plugins.ui.colorschemes.cyberdream' },
  -- { import = 'plugins.ui.colorschemes.flouromachine' },
  -- { import = 'plugins.ui.colorschemes.tokyonight' },
  { import = 'plugins.ui.colorschemes.xeno' },
  { import = 'plugins.ui.markdown' },
  { import = 'plugins.ui.tabby' },
  { import = 'plugins.ui.treesitter-context' },
}
