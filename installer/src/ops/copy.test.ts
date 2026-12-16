import {
  mkdirSync,
  chmodSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { tempDir } from "../testutil.js";
import { copy, copyFile, replaceFile } from "./copy.js";
import { exists } from "./ops.js";
import { fixture, statuses } from "./testutil.js";

describe("copy a file", () => {
  test("keeps its mode, and replaces drift", () => {
    const f = fixture();
    f.repoFile("s.sh", "#!/bin/sh\n");
    chmodSync(path.join(f.repo, "s.sh"), 0o755);
    expect(copy(f.env(), "s.sh", ".claude/s.sh")).toEqual([
      { name: ".claude/s.sh", status: "created", detail: "copied" },
    ]);
    expect(statSync(path.join(f.home, ".claude/s.sh")).mode & 0o777).toBe(0o755);
    expect(copy(f.env(), "s.sh", ".claude/s.sh")[0]!.status).toBe("ok");

    f.homeFile(".claude/s.sh", "drifted");
    expect(copy(f.env(), "s.sh", ".claude/s.sh")[0]).toMatchObject({
      status: "updated",
      detail: "replaced with the repo's version",
    });
    expect(f.read(".claude/s.sh")).toBe("#!/bin/sh\n");
  });

  test("migrates a symlink without writing into the repo", () => {
    const f = fixture();
    f.repoFile("claude/settings.json", "{}\n");
    f.homeLink(".claude/x.json", path.join(f.repo, "claude/settings.json"));
    f.repoFile("x.json", "new\n");
    expect(copy(f.env(), "x.json", ".claude/x.json")[0]!.status).toBe("migrated");
    expect(f.linkTarget(".claude/x.json")).toBeNull();
    expect(f.read(".claude/x.json")).toBe("new\n");
    expect(readFileSync(path.join(f.repo, "claude/settings.json"), "utf8")).toBe("{}\n");
  });

  test("a missing source fails", () => {
    const f = fixture();
    expect(copy(f.env(), "nope", "x")).toEqual([
      { name: "x", status: "failed", detail: "source nope is missing from the repo" },
    ]);
  });

  test("an error becomes a failed result", () => {
    const f = fixture();
    f.repoFile("a", "A");
    f.homeFile("blocker", "a file where a directory should be");
    expect(copyFile(f.env(), "a", "blocker/a").status).toBe("failed");
  });

  test("a dry run changes nothing", () => {
    const f = fixture();
    f.repoFile("a", "A");
    f.homeFile("drifted", "old");
    expect(copy(f.env({ dryRun: true }), "a", "new/a")[0]!.status).toBe("created");
    expect(copy(f.env({ dryRun: true }), "a", "drifted")[0]!.status).toBe("updated");
    expect(exists(path.join(f.home, "new"))).toBe(false);
    expect(f.read("drifted")).toBe("old");
  });
});

test("an update keeps a stricter mode on the live file", () => {
  const f = fixture();
  f.repoFile("settings.json", "new");
  chmodSync(path.join(f.repo, "settings.json"), 0o644);
  f.homeFile("settings.json", "old");
  chmodSync(path.join(f.home, "settings.json"), 0o600);
  expect(copy(f.env(), "settings.json", "settings.json")[0]!.status).toBe("updated");
  expect(statSync(path.join(f.home, "settings.json")).mode & 0o777).toBe(0o600);
});

describe("copy a directory", () => {
  test("file by file, leaving unmanaged files alone", () => {
    const f = fixture();
    f.repoFile("themes/a.json", "a");
    f.repoFile("themes/sub/b.json", "b");
    f.homeLink(".claude/themes", path.join(f.repo, "themes")); // old `link` layout

    expect(statuses(copy(f.env(), "themes", ".claude/themes"))).toBe(
      ".claude/themes:relinked .claude/themes/a.json:created .claude/themes/sub/b.json:created",
    );
    f.homeFile(".claude/themes/mine.json", "unmanaged");
    expect(statuses(copy(f.env(), "themes", ".claude/themes"))).toBe(
      ".claude/themes/a.json:ok .claude/themes/sub/b.json:ok",
    );
    expect(f.read(".claude/themes/mine.json")).toBe("unmanaged");
  });

  test("copies into a symlink to a directory of the user's own", () => {
    const f = fixture();
    f.repoFile("themes/a.json", "a");
    const theirs = path.join(f.home, "../synced/themes");
    mkdirSync(theirs, { recursive: true });
    f.homeLink(".claude/themes", theirs);
    expect(statuses(copy(f.env(), "themes", ".claude/themes"))).toBe(
      ".claude/themes/a.json:created",
    );
    expect(f.linkTarget(".claude/themes")).toBe(theirs);
    expect(readFileSync(path.join(theirs, "a.json"), "utf8")).toBe("a");
  });

  test("follows a symlinked directory inside src", () => {
    const f = fixture();
    f.repoFile("themes/shared/a.json", "a");
    symlinkSync("shared", path.join(f.repo, "themes/linked"));
    expect(statuses(copy(f.env(), "themes", "t"))).toBe(
      "t/linked/a.json:created t/shared/a.json:created",
    );
    expect(f.read("t/linked/a.json")).toBe("a");
  });

  test("in name order, depth first", () => {
    const f = fixture();
    for (const p of ["b", "a/z", "a/y", "c"]) f.repoFile(`d/${p}`, p);
    expect(statuses(copy(f.env(), "d", "d"))).toBe(
      "d/a/y:created d/a/z:created d/b:created d/c:created",
    );
  });

  test("stops at the first file that fails", () => {
    const f = fixture();
    f.repoFile("d/a", "a");
    f.repoFile("d/b/c", "c");
    f.repoFile("d/z", "z");
    f.homeFile("d/b", "a file where a directory should be");
    expect(statuses(copy(f.env(), "d", "d"))).toBe("d/a:created d/b/c:failed");
  });

  test("a dry run into a missing directory reports every file as created", () => {
    const f = fixture();
    f.repoFile("themes/a.json", "a");
    f.homeLink(".claude/themes", path.join(f.repo, "themes"));
    expect(statuses(copy(f.env({ dryRun: true }), "themes", ".claude/themes"))).toBe(
      ".claude/themes:relinked .claude/themes/a.json:created",
    );
    expect(f.linkTarget(".claude/themes")).toBe(path.join(f.repo, "themes"));
  });
});

describe("replaceFile", () => {
  test("writes through a temporary file and leaves none behind", () => {
    const dir = tempDir();
    const file = path.join(dir, "f");
    writeFileSync(file, "old");
    replaceFile(file, "new", 0o600);
    expect(readFileSync(file, "utf8")).toBe("new");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual(["f"]);
  });

  test("replaces a symlink instead of writing through it", () => {
    const dir = tempDir();
    writeFileSync(path.join(dir, "target"), "keep");
    symlinkSync(path.join(dir, "target"), path.join(dir, "link"));
    replaceFile(path.join(dir, "link"), "new", 0o644);
    expect(readFileSync(path.join(dir, "target"), "utf8")).toBe("keep");
    expect(readFileSync(path.join(dir, "link"), "utf8")).toBe("new");
  });

  test("cleans up and throws when it can't finish", () => {
    const dir = tempDir();
    expect(() => replaceFile(path.join(dir, "missing-dir", "f"), "x", 0o644)).toThrow();
    expect(readdirSync(dir)).toEqual([]);
  });
});
