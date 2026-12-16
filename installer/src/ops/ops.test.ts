import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import type { Change } from "../jsonmerge/jsonmerge.js";
import type { Entry } from "../manifest/manifest.js";
import type { Result } from "../result/result.js";
import { tempDir } from "../testutil.js";
import {
  act,
  apply,
  destPath,
  ensureParent,
  exists,
  isDir,
  srcPath,
  symlinkTarget,
} from "./ops.js";
import { fixture, statuses } from "./testutil.js";

describe("apply", () => {
  test("won't write through a parent that's a symlink into the repo", async () => {
    const f = fixture();
    f.repoFile("karabiner/karabiner.json", "repo's");
    f.homeLink(".config/karabiner", path.join(f.repo, "karabiner")); // the old layout
    const link: Entry = {
      kind: "link",
      src: "karabiner/karabiner.json",
      dest: ".config/karabiner/karabiner.json",
    };
    const [r] = await apply(f.env(), link);
    expect(r).toMatchObject({
      status: "failed",
      detail: "~/.config/karabiner is a symlink into this repo, so this would write into the repo",
    });
    expect(r!.lines![0]).toBe("fix: rm ~/.config/karabiner   then re-run install.sh");
    expect(readFileSync(path.join(f.repo, "karabiner/karabiner.json"), "utf8")).toBe("repo's");
    expect(symlinkTarget(path.join(f.repo, "karabiner/karabiner.json"))).toBeNull();
  });

  test("the fix quotes a path the shell would split", async () => {
    const f = fixture();
    f.repoFile("x/a", "A");
    f.homeLink("My Stuff", path.join(f.repo, "x"));
    const [r] = await apply(f.env(), { kind: "link", src: "x/a", dest: "My Stuff/a" });
    expect(r!.lines![0]).toBe("fix: rm ~/'My Stuff'   then re-run install.sh");
  });

  test("a parent a dir entry heals first is fine, in a dry run too", async () => {
    for (const dryRun of [true, false]) {
      const f = fixture();
      f.repoFile("tmux/a.conf", "a");
      f.homeLink(".config/tmux", path.join(f.repo, "tmux"));
      const env = f.env({ dryRun, healed: new Set() });
      const results = [
        ...(await apply(env, { kind: "dir", dest: ".config/tmux" })),
        ...(await apply(env, { kind: "link", src: "tmux/a.conf", dest: ".config/tmux/a.conf" })),
      ];
      expect(results.map((r) => r.status)).not.toContain("failed");
    }
  });

  test("a parent symlinked outside the repo is the user's choice, and fine", async () => {
    const f = fixture();
    f.repoFile("a", "A");
    const elsewhere = tempDir();
    f.homeLink(".config", elsewhere);
    expect((await apply(f.env(), { kind: "link", src: "a", dest: ".config/a" }))[0]!.status).toBe(
      "created",
    );
  });

  test("runs the op for each kind", async () => {
    const f = fixture();
    f.repoFile("a", "A");
    f.repoFile("themes/t.json", "t");
    f.repoFile("s.json", "{}");
    const entries: Entry[] = [
      { kind: "link", src: "a", dest: "link" },
      { kind: "dir", dest: "dir" },
      { kind: "copy", src: "themes", dest: "themes" },
      { kind: "copy-guarded", src: "s.json", dest: "s.json" },
      { kind: "seed", src: "a", dest: "seeded" },
      { kind: "repos-compat", dest: "working/repos" },
    ];
    const all: Result[] = [];
    for (const e of entries) all.push(...(await apply(f.env(), e)));
    expect(statuses(all)).toBe(
      "link:created dir:created themes/t.json:created s.json:created seeded:seeded working/repos:created",
    );
    expect(f.linkTarget("link")).toBe(path.join(f.repo, "a"));
  });

  test("an op that throws becomes a failed result for its dest", async () => {
    const f = fixture();
    f.repoFile("s.json", `{"a":1}`);
    f.homeFile("s.json", `{"a":2}`);
    const decide = async (): Promise<Change[]> => {
      throw new Error("aborted");
    };
    expect(
      await apply(f.env({ decide }), { kind: "copy-guarded", src: "s.json", dest: "s.json" }),
    ).toEqual([{ name: "s.json", status: "failed", detail: "aborted", lines: undefined }]);
  });

  test("a dry run changes nothing, whatever the kind", async () => {
    const f = fixture();
    f.repoFile("a", "A");
    f.repoFile("themes/t.json", "t");
    f.repoFile("s.json", `{"a":1}`);
    f.homeFile("s.json", `{"a":2}`);
    f.homeLink("stale", "/old");

    const entries: Entry[] = [
      { kind: "link", src: "a", dest: ".config/a" },
      { kind: "link", src: "a", dest: "stale" },
      { kind: "dir", dest: "newdir" },
      { kind: "copy", src: "themes", dest: ".claude/themes" },
      { kind: "copy-guarded", src: "s.json", dest: "s.json" },
      { kind: "seed", src: "a", dest: "seeded" },
      { kind: "repos-compat", dest: "working/repos" },
    ];
    const all: Result[] = [];
    for (const e of entries) all.push(...(await apply(f.env({ dryRun: true }), e)));

    expect(statuses(all)).toBe(
      ".config/a:created stale:relinked newdir:created .claude/themes/t.json:created s.json:updated seeded:seeded working/repos:created",
    );
    for (const p of [".config", "newdir", ".claude", "seeded", "working"]) {
      expect(exists(path.join(f.home, p)), `dry run created ${p}`).toBe(false);
    }
    expect(f.linkTarget("stale")).toBe("/old");
    expect(f.read("s.json")).toBe(`{"a":2}`);
  });
});

describe("helpers", () => {
  test("srcPath and destPath join onto the repo and home", () => {
    const env = { repo: "/r", home: "/h" };
    expect(srcPath(env, "a/b")).toBe("/r/a/b");
    expect(destPath(env, ".config/x")).toBe("/h/.config/x");
  });

  test("act runs only outside a dry run", () => {
    let ran = 0;
    act({ repo: "", home: "" }, () => ran++);
    act({ repo: "", home: "", dryRun: true }, () => ran++);
    expect(ran).toBe(1);
  });

  test("ensureParent creates the parent directory, except in a dry run", () => {
    const dir = tempDir();
    ensureParent({ repo: "", home: "", dryRun: true }, path.join(dir, "a/b/file"));
    expect(exists(path.join(dir, "a"))).toBe(false);
    ensureParent({ repo: "", home: "" }, path.join(dir, "a/b/file"));
    expect(isDir(path.join(dir, "a/b"))).toBe(true);
  });

  test("symlinkTarget, exists and isDir", () => {
    const dir = tempDir();
    const file = path.join(dir, "file");
    const sub = path.join(dir, "sub");
    const dangling = path.join(dir, "dangling");
    const toDir = path.join(dir, "to-dir");
    writeFileSync(file, "x");
    mkdirSync(sub);
    symlinkSync("/nonexistent", dangling);
    symlinkSync(sub, toDir);

    expect(symlinkTarget(dangling)).toBe("/nonexistent");
    expect(symlinkTarget(file)).toBeNull();
    expect(symlinkTarget(path.join(dir, "missing"))).toBeNull();

    expect(exists(dangling)).toBe(true); // even a dangling symlink
    expect(exists(path.join(dir, "missing"))).toBe(false);

    expect(isDir(sub)).toBe(true);
    expect(isDir(toDir)).toBe(true); // follows symlinks
    expect(isDir(file)).toBe(false);
    expect(isDir(dangling)).toBe(false);
  });
});
