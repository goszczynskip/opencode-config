import { gui } from "@opencode/plugin/gui/vite"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [
    gui({
      entry: "src/gui-experimental.ts",
      outFile: "dist/nvim-ide/gui-experimental.cjs",
    }),
  ],
  build: { minify: false },
})
