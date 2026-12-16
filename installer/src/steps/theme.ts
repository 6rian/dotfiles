import { readFileSync } from "node:fs";
import path from "node:path";
import { failed, ok } from "../result/result.js";
import type { Step } from "./steps.js";

const name = "theme variant";

/**
 * Runs only on the first install: it points fzf, lazygit, btop and Claude
 * Code at the dark tokyonight variant until tmux sees the terminal's actual
 * light/dark mode (theme/switch.sh). Later runs leave the current variant
 * alone.
 */
export const themeVariant: Step = {
  name,
  async run(env, signal) {
    const variant = readVariant(env.stateHome);
    if (variant !== null) return ok(name, variant);

    if (!env.dryRun) {
      const switchSh = path.join(env.repo, "theme", "switch.sh");
      const res = await env.run.run(env.repo, switchSh, ["--init"], signal);
      if (!res.ok) return failed(name, `theme/switch.sh --init failed: ${res.out.trim()}`);
    }
    return { name, status: "created", detail: "dark (first run)" };
  },
};

/** The current tokyonight variant ("dark" or "light"), or null before the first run. */
export function readVariant(stateHome: string): string | null {
  try {
    return readFileSync(path.join(stateHome, "tokyonight", "variant"), "utf8").trim();
  } catch {
    return null;
  }
}
