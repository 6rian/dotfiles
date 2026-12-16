import path from "node:path";
import { expect, test } from "vitest";
import { isDir } from "./ops.js";
import { realDir } from "./realdir.js";
import { write } from "../testutil.js";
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

test("replaces a dangling symlink", () => {
  const f = fixture();
  f.homeLink(".claude", "/nonexistent/claude");
  expect(realDir(f.env(), ".claude").status).toBe("relinked");
  expect(isDir(path.join(f.home, ".claude"))).toBe(true);
});

test("keeps a symlink to a directory of the user's own", () => {
  const f = fixture();
  const theirs = path.join(f.home, "../synced/claude");
  write(path.join(theirs, "keep"), "x");
  f.homeLink(".claude", theirs);
  expect(realDir(f.env(), ".claude")).toEqual({
    name: ".claude",
    status: "ok",
    detail: `symlink -> ${theirs}, kept`,
  });
  expect(f.linkTarget(".claude")).toBe(theirs);
});

test("a symlink to a file of the user's own fails, and is left alone", () => {
  const f = fixture();
  const theirs = path.join(f.home, "../afile");
  write(theirs, "x");
  f.homeLink("d", theirs);
  expect(realDir(f.env(), "d").status).toBe("failed");
  expect(f.linkTarget("d")).toBe(theirs);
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
