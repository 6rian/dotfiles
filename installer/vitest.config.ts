import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    // Plain frames in TUI tests: no color codes to strip.
    env: { FORCE_COLOR: "0" },
  },
});
