import { readFileSync, statSync } from "node:fs";
import { failed, ok, type Result } from "../result/result.js";
import { replaceFile } from "./copy.js";
import { act, destPath, ensureParent, exists, srcPath, type Env } from "./ops.js";

/**
 * Creates dest from a template only if dest doesn't exist. It's for
 * per-machine files this repo must never track (e.g. ~/.config/sesh/
 * local.toml, which can name work repos) but that something else fails
 * without (sesh errors on a missing import). An existing dest is never
 * compared or overwritten.
 */
export function seed(env: Env, src: string, dest: string): Result {
  const s = srcPath(env, src);
  const d = destPath(env, dest);
  if (exists(d)) return ok(dest);
  if (!exists(s)) return failed(dest, `template ${src} is missing from the repo`);

  const data = readFileSync(s);
  ensureParent(env, d);
  act(env, () => replaceFile(d, data, statSync(s).mode & 0o777));
  return { name: dest, status: "seeded", detail: `from ${src}` };
}
