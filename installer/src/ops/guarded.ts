import { readFileSync, statSync } from "node:fs";
import { apply, diff, isSecret, same, summary } from "../jsonmerge/jsonmerge.js";
import { marshal, parse, type Value } from "../jsonv/jsonv.js";
import { failed, message, ok, type Result } from "../result/result.js";
import { copy, replaceFile } from "./copy.js";
import { destPath, exists, srcPath, symlinkTarget, type Env } from "./ops.js";

/**
 * copy for a JSON file whose live version may hold local changes worth
 * keeping (e.g. work-only plugins enabled on one machine).
 *
 * The repo's version is always the base. The live file is compared with it
 * by jsonmerge's rules; if they differ only in key order or formatting,
 * nothing is done. Otherwise env.decide picks which changes to keep, and the
 * repo's version is written with those applied on top. With nobody to ask,
 * the changes are listed and the run fails without writing anything.
 * env.overwrite skips all of this and copies the repo's version.
 */
export async function copyGuarded(env: Env, src: string, dest: string): Promise<Result[]> {
  const s = srcPath(env, src);
  const d = destPath(env, dest);
  // No local version to protect: nothing is there yet, or it's a symlink
  // left by the old layout, which plain copy migrates.
  if (env.overwrite || !exists(d) || symlinkTarget(d) !== null) return copy(env, src, dest);
  if (!exists(s)) return [failed(dest, `source ${src} is missing from the repo`)];

  const repoText = readFileSync(s, "utf8");
  const liveText = readFileSync(d, "utf8");
  if (repoText === liveText) return [ok(dest)];

  let repo: Value;
  let live: Value;
  try {
    repo = parse(repoText);
  } catch (err) {
    return [failed(dest, `the repo's ${src} isn't valid JSON: ${message(err)}`)];
  }
  try {
    live = parse(liveText);
  } catch (err) {
    return [
      failed(
        dest,
        `isn't valid JSON (${message(err)}) -- fix it, or pass -o/--overwrite to replace it`,
      ),
    ];
  }

  const changes = diff(repo, live);
  if (changes.length === 0) return [ok(dest, "differs only in key order or formatting")];
  // These lines reach Ansible's output and the journal, so secret values
  // are hidden. The prompts (TUI and plain) show them: they're on the
  // terminal of the person deciding.
  const lines = changes.map((c) => summary(c, { hide: isSecret(c) }));

  if (env.dryRun) {
    const detail = `would ask which of ${changes.length} local changes to keep`;
    return [{ name: dest, status: "updated", detail, lines }];
  }
  if (!env.decide) {
    return [
      failed(
        dest,
        `has local changes not in the repo's ${src} -- run install.sh in a terminal to choose which to keep, or pass -o/--overwrite to replace it`,
        lines,
      ),
    ];
  }

  const kept = await env.decide(dest, changes); // throws AbortedError on Ctrl-C
  // The prompt may have been open a while: if Claude Code rewrote the file
  // meanwhile, writing the merge would silently drop that rewrite.
  if (readFileSync(d, "utf8") !== liveText) {
    return [failed(dest, "changed while you were choosing -- re-run to compare again")];
  }
  const merged = apply(repo, kept);
  // Everything was kept, so the live file already says what would be
  // written: leave it, and its formatting, alone.
  if (same(merged, live)) return [ok(dest, `kept all ${changes.length} local changes`)];

  // Written in the repo's key order and layout, with the live file's mode.
  replaceFile(d, marshal(merged), statSync(d).mode & 0o777);
  const detail = `repo's ${src} + ${kept.length} of ${changes.length} local changes kept`;
  return [{ name: dest, status: "updated", detail }];
}
