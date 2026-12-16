import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    // Plain frames in TUI tests: no color codes to strip.
    env: { FORCE_COLOR: "0" },
    coverage: {
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/testutil.*", "src/main.ts"], // main.ts only wires process into cli.ts
    },
  },
});
