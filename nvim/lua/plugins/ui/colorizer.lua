-- Custom Plugin Keymaps
local keymap = vim.keymap

-- Colorizer
keymap.set('n', '<leader>ca', '<cmd>ColorizerAttachToBuffer<CR>', { desc = 'Colorizer: Attach to buffer', noremap = true })
keymap.set('n', '<leader>cd', '<cmd>ColorizerDetachFromBuffer<CR>', { desc = 'Colorizer: Detach from buffer', noremap = true })
keymap.set('n', '<leader>cr', '<cmd>ColorizerReloadAllBuffers<CR>', { desc = 'Colorizer: Reload all buffers', noremap = true })
keymap.set('n', '<leader>ct', '<cmd>ColorizerToggle<CR>', { desc = 'Colorizer: Toggle', noremap = true })

-- norcalli/nvim-colorizer.lua has had no commits since 2021; catgoose maintains
-- the active fork, with a structured options format (legacy flat options are
-- frozen, no new features) — see :h colorizer.config
return {
  'catgoose/nvim-colorizer.lua',
  event = 'BufReadPre',
  config = function()
    require('colorizer').setup {
      filetypes = {
        '*',
        css = {
          parsers = { css = true, css_fn = true },
        },
      },
    }
  end,
}
