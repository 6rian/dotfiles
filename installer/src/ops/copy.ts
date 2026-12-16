import { randomBytes } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { failed, message, ok, type Result, type Status } from "../result/result.js";
import {
  act,
  destPath,
  ensureParent,
  exists,
  isStaleLink,
  srcPath,
  symlinkTarget,
  type Env,
} from "./ops.js";

/**
 * Copies src to dest, one way. This is for files an app rewrites in place:
 * Claude Code reorders ~/.claude/settings.json just by running, and if that
 * file were a symlink into this repo the rewrite would land in the working
 * tree and block the next pull. A copy re-applies the repo's version on
 * every run instead, so no drift builds up to conflict with git.
 *
 * A directory src is copied file by file. Files in dest that aren't in src
 * are left alone.
 */
export function copy(env: Env, src: string, dest: string): Result[] {
  const st = statSync(srcPath(env, src), { throwIfNoEntry: false });
  if (!st) return [failed(dest, `source ${src} is missing from the repo`)];
  return st.isDirectory() ? copyDir(env, src, dest) : [copyFile(env, src, dest)];
}

/**
 * Copies a directory's files. A dest that's still a symlink from the old
 * `link` layout points back into this repo, so copying into it would write
 * into the working tree: it's replaced with a real directory first. A
 * symlink to a directory outside the repo is the user's own; files are
 * copied into it.
 */
function copyDir(env: Env, src: string, dest: string): Result[] {
  const out: Result[] = [];
  const d = destPath(env, dest);
  let fresh = !exists(d); // in a dry run, nothing inside exists yet either

  const current = symlinkTarget(d);
  if (current !== null && isStaleLink(env, d, current)) {
    act(env, () => unlinkSync(d));
    env.healed?.add(d);
    // Treat dest as empty from here on. In a dry run the symlink is still
    // there, and looking through it would compare the repo with itself.
    fresh = true;
    out.push({
      name: dest,
      status: "relinked",
      detail: `was a symlink -> ${current}, now a real directory`,
    });
  }
  act(env, () => mkdirSync(d, { recursive: true }));

  for (const rel of walkFiles(srcPath(env, src))) {
    const r = copyFile(env, path.join(src, rel), path.join(dest, rel), fresh);
    out.push(r);
    if (r.status === "failed") break;
  }
  return out;
}

/**
 * The files under root, relative to it, depth first in name order. A
 * symlink to a directory is walked like a directory, so its files are
 * copied rather than failing as one unreadable "file".
 */
function walkFiles(root: string, rel = ""): string[] {
  const entries = readdirSync(path.join(root, rel), { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : 1));
  return entries.flatMap((e) => {
    const p = path.join(rel, e.name);
    const dir =
      e.isDirectory() || (e.isSymbolicLink() && statSync(path.join(root, p)).isDirectory());
    return dir ? walkFiles(root, p) : [p];
  });
}

/**
 * Copies one file. assumeMissing skips looking at dest: copyDir sets it
 * when dest's directory is new, because in a dry run that directory hasn't
 * actually been created (or is still the old symlink).
 */
export function copyFile(env: Env, src: string, dest: string, assumeMissing = false): Result {
  try {
    const s = srcPath(env, src);
    const d = destPath(env, dest);
    const data = readFileSync(s);
    const mode = statSync(s).mode & 0o777; // permission bits: scripts stay executable
    ensureParent(env, d);

    const current = assumeMissing ? null : symlinkTarget(d);
    if (current !== null) {
      act(env, () => replaceFile(d, data, mode));
      return { name: dest, status: "migrated", detail: `was a symlink -> ${current}` };
    }

    let status: Status = "created";
    let detail = "copied";
    let finalMode = mode;
    if (!assumeMissing && exists(d)) {
      if (readFileSync(d).equals(data)) return ok(dest);
      status = "updated";
      detail = "replaced with the repo's version";
      // Never loosen a file the user locked down (a 0600 settings.json
      // stays 0600), whatever the repo's copy has.
      finalMode = mode & statSync(d).mode;
    }
    act(env, () => replaceFile(d, data, finalMode));
    return { name: dest, status, detail };
  } catch (err) {
    return failed(dest, message(err));
  }
}

/**
 * Writes data to file through a temporary file and a rename, so an
 * interrupted run never leaves a half-written file. Whatever was at file
 * (including a symlink) is replaced, not written through.
 */
export function replaceFile(file: string, data: string | Buffer, mode: number): void {
  // In file's own directory, so the rename never crosses filesystems.
  const tmp = path.join(
    path.dirname(file),
    `.${path.basename(file)}.${randomBytes(4).toString("hex")}`,
  );
  try {
    // wx: fail if something is already at tmp. Created with mode (less the
    // umask), so it's never more readable than it ends up; chmod then sets
    // the exact bits.
    writeFileSync(tmp, data, { flag: "wx", mode });
    chmodSync(tmp, mode);
    renameSync(tmp, file);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // never created, or already renamed
    }
    throw err;
  }
}
