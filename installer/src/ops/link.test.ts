import path from "node:path";
import { describe, expect, test } from "vitest";
import type { Status } from "../result/result.js";
import { link } from "./link.js";
import { fixture, type Fixture } from "./testutil.js";

describe("link", () => {
  test.each<[string, (f: Fixture) => void, Status, string]>([
    ["fresh", () => {}, "created", "-> a"],
    ["already right", (f) => f.homeLink(".config/a", path.join(f.repo, "a")), "ok", ""],
    [
      "stale symlink",
      (f) => f.homeLink(".config/a", "/old/layout/a"),
      "relinked",
      "was -> /old/layout/a",
    ],
    ["real file", (f) => f.homeFile(".config/a", "x"), "replaced", "in the way"],
    ["real dir", (f) => f.homeFile(".config/a/inner", "x"), "replaced", "in the way"],
  ])("%s", (_name, setup, want, detail) => {
    const f = fixture();
    f.repoFile("a", "A");
    setup(f);
    const r = link(f.env(), "a", ".config/a");
    expect(r.status).toBe(want);
    expect(r.detail ?? "").toContain(detail);
    expect(f.linkTarget(".config/a")).toBe(path.join(f.repo, "a"));
    expect(link(f.env(), "a", ".config/a").status).toBe("ok");
  });

  test("links a directory", () => {
    const f = fixture();
    f.repoFile("nvim/init.lua", "-- lua");
    expect(link(f.env(), "nvim", ".config/nvim").status).toBe("created");
    expect(f.read(".config/nvim/init.lua")).toBe("-- lua");
  });

  test("missing source fails without touching dest", () => {
    const f = fixture();
    f.homeFile(".nope", "mine");
    expect(link(f.env(), "nope", ".nope")).toMatchObject({
      status: "failed",
      detail: "source nope is missing from the repo",
    });
    expect(f.read(".nope")).toBe("mine");
  });

  test.each<[string, (f: Fixture) => void, Status]>([
    ["fresh", () => {}, "created"],
    ["stale symlink", (f) => f.homeLink(".config/a", "/old"), "relinked"],
    ["real file", (f) => f.homeFile(".config/a", "x"), "replaced"],
  ])("a dry run reports %s and changes nothing", (_name, setup, want) => {
    const f = fixture();
    f.repoFile("a", "A");
    setup(f);
    const before = f.linkTarget(".config/a");
    expect(link(f.env({ dryRun: true }), "a", ".config/a").status).toBe(want);
    expect(f.linkTarget(".config/a")).toBe(before);
  });
});
