# Goszczu's OpenCode Configuration

Personal configuration for [OpenCode](https://opencode.ai).

## Setup

1. Place this repository at `~/.config/opencode`. If that directory already exists, merge the files rather than replacing your local configuration.
2. Build the Desktop plugin with pnpm. With Neovim installed, open it in Desktop via **+ → IDE**:

   ```sh
   cd ~/.config/opencode/local-plugins/nvim-ide
   pnpm install --frozen-lockfile
   pnpm run build
   ```

   In the IDE, `<Space>ol` quotes the current line, or the selection in Visual mode, into the session's prompt and opens the quote's comment editor. `<Space>of` attaches the current file. This needs the `opencode-tui.nvim` plugin from the Neovim config.

3. Restore external skills from [the lockfile](skills-lock.json):

   ```sh
   cd ~/.config/opencode
   npx skills@1.9.0 install --frozen-lockfile -a opencode
   ```

   To add an external skill, use [`skills add`](https://skills.sh/docs/cli) from the same directory without `-g`. Commit the updated lockfile, not the downloaded files. Keep skills maintained in this repo under `skills/`.

Install any local MCP executables you need as specified in [`opencode.json`](opencode.json).

## Checks

From the Desktop plugin directory, run `pnpm run check`.

## License

Licensed under [GPL-3.0](LICENSE).
