import path from "node:path";
import { expect, test } from "vitest";
import { isDir } from "./ops.js";
import { realDir } from "./realdir.js";
import { fixture } from "./testutil.js";

test("creates a directory, then leaves it alone", () => {
  const f = fixture();
  expect(realDir(f.env(), ".config/tmux")).toMatchObject({
    status: "created",
    detail: "directory",
  });
  expect(isDir(path.join(f.home, ".config/tmux"))).toBe(true);
  expect(realDir(f.env(), ".config/tmux").status).toBe("ok");
});

test("replaces a symlink from the old layout with a real directory", () => {
  const f = fixture();
  f.repoFile("claude/x", "x");
  f.homeLink(".claude", path.join(f.repo, "claude"));
  const r = realDir(f.env(), ".claude");
  expect(r.status).toBe("relinked");
  expect(r.detail).toContain(path.join(f.repo, "claude"));
  expect(f.linkTarget(".claude")).toBeNull();
  expect(isDir(path.join(f.home, ".claude"))).toBe(true);
});

test("a file in the way fails, and is left alone", () => {
  const f = fixture();
  f.homeFile("afile", "x");
  expect(realDir(f.env(), "afile")).toMatchObject({
    status: "failed",
    detail: "exists and is not a directory -- resolve manually",
  });
  expect(f.read("afile")).toBe("x");
});

test("a dry run changes nothing", () => {
  const f = fixture();
  f.homeLink("old", "/somewhere");
  expect(realDir(f.env({ dryRun: true }), "new").status).toBe("created");
  expect(realDir(f.env({ dryRun: true }), "old").status).toBe("relinked");
  expect(isDir(path.join(f.home, "new"))).toBe(false);
  expect(f.linkTarget("old")).toBe("/somewhere");
});
