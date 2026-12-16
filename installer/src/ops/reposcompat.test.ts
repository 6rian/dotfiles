import { mkdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import type { Status } from "../result/result.js";
import { exists, isDir } from "./ops.js";
import { reposCompat } from "./reposcompat.js";
import { fixture, type Fixture } from "./testutil.js";

const legacy = (f: Fixture) => f.homeFile("repos/project/README", "x");

describe("reposCompat", () => {
  test.each<[string, (f: Fixture) => void, Status, boolean]>([
    ["no legacy: real dir", () => {}, "created", false],
    [
      "legacy is a symlink: real dir",
      (f) => {
        f.homeFile("elsewhere/x", "x");
        f.homeLink("repos", path.join(f.home, "elsewhere"));
      },
      "created",
      false,
    ],
    ["legacy: fresh symlink", legacy, "created", true],
    [
      "legacy: already linked",
      (f) => {
        legacy(f);
        f.homeLink("working/repos", path.join(f.home, "repos"));
      },
      "ok",
      true,
    ],
    [
      "legacy: stale link",
      (f) => {
        legacy(f);
        f.homeLink("working/repos", "/old");
      },
      "relinked",
      true,
    ],
    [
      "legacy: empty dir replaced",
      (f) => {
        legacy(f);
        mkdirSync(path.join(f.home, "working/repos"), { recursive: true });
      },
      "replaced",
      true,
    ],
  ])("%s", (_name, setup, want, wantLink) => {
    const f = fixture();
    setup(f);
    expect(reposCompat(f.env(), "working/repos").status).toBe(want);
    if (wantLink) expect(f.linkTarget("working/repos")).toBe(path.join(f.home, "repos"));
    else expect(isDir(path.join(f.home, "working/repos"))).toBe(true);
    expect(reposCompat(f.env(), "working/repos").status).toBe("ok");
  });

  test.each<[string, (f: Fixture) => void, string]>([
    ["non-empty dir", (f) => f.homeFile("working/repos/x", "x"), "non-empty real directory"],
    ["file in the way", (f) => f.homeFile("working/repos", "x"), "not a directory or symlink"],
  ])("legacy and a %s: fails and touches nothing", (_name, setup, detail) => {
    const f = fixture();
    legacy(f);
    setup(f);
    const r = reposCompat(f.env(), "working/repos");
    expect(r.status).toBe("failed");
    expect(r.detail).toContain(detail);
    expect(f.linkTarget("working/repos")).toBeNull();
  });

  test("a dry run changes nothing", () => {
    const f = fixture();
    legacy(f);
    expect(reposCompat(f.env({ dryRun: true }), "working/repos").status).toBe("created");
    expect(exists(path.join(f.home, "working"))).toBe(false);
  });
});
