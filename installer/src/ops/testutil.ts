// A temp repo and home for the ops tests (not part of the build).

import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import path from "node:path";
import type { Result } from "../result/result.js";
import { tempDir, write } from "../testutil.js";
import { symlinkTarget, type Env } from "./ops.js";

export function fixture() {
  const root = tempDir();
  const repo = path.join(root, "repo");
  const home = path.join(root, "home");
  mkdirSync(repo);
  mkdirSync(home);
  return {
    repo,
    home,
    env: (more: Partial<Env> = {}): Env => ({ repo, home, ...more }),
    repoFile: (rel: string, content: string) => write(path.join(repo, rel), content),
    homeFile: (rel: string, content: string) => write(path.join(home, rel), content),
    homeLink: (rel: string, target: string) => {
      mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
      symlinkSync(target, path.join(home, rel));
    },
    read: (rel: string) => readFileSync(path.join(home, rel), "utf8"),
    linkTarget: (rel: string) => symlinkTarget(path.join(home, rel)),
  };
}
export type Fixture = ReturnType<typeof fixture>;

/** "name:status" for each result, space-separated. */
export const statuses = (rs: Result[]) => rs.map((r) => `${r.name}:${r.status}`).join(" ");
