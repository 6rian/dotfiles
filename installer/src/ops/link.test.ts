import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import type { Status } from "../result/result.js";
import { write } from "../testutil.js";
import { link } from "./link.js";
import { backUp } from "./ops.js";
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
    ["real file", (f) => f.homeFile(".config/a", "x"), "replaced", "is now a.bak-"],
    ["real dir", (f) => f.homeFile(".config/a/inner", "x"), "replaced", "is now a.bak-"],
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

  test("moves a real file or directory aside instead of deleting it", () => {
    const f = fixture();
    f.repoFile("a", "A");
    f.homeFile(".config/a/inner", "mine");
    const r = link(f.env(), "a", ".config/a");
    const backup = r.detail!.replace("what was there is now ", "");
    expect(backup).toMatch(/^a\.bak-\d{8}-\d{6}$/);
    expect(f.read(`.config/${backup}/inner`)).toBe("mine");
  });

  test("names the backup in local time, and won't overwrite one", () => {
    const f = fixture();
    const file = path.join(f.home, "x");
    write(file, "1");
    const when = new Date(2026, 0, 2, 3, 4, 5);
    expect(backUp(f.env({ dryRun: true }), file, when)).toBe("x.bak-20260102-030405");
    write(`${file}.bak-20260102-030405`, "older");
    expect(() => backUp(f.env(), file, when)).toThrow("x.bak-20260102-030405 already exists");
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
    const files = () => readdirSync(f.home, { recursive: true }).sort();
    const before = { target: f.linkTarget(".config/a"), files: files() };
    expect(link(f.env({ dryRun: true }), "a", ".config/a").status).toBe(want);
    expect({ target: f.linkTarget(".config/a"), files: files() }).toEqual(before);
  });
});
