import { chmodSync, mkdirSync, readFileSync, statSync, symlinkSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import type { Change } from "../jsonmerge/jsonmerge.js";
import type { Entry } from "../manifest/manifest.js";
import type { Result, Status } from "../result/result.js";
import { tempDir, write } from "../testutil.js";
import { copy } from "./copy.js";
import { copyGuarded } from "./guarded.js";
import { link } from "./link.js";
import { apply, exists, isDir, symlinkTarget, type Decider, type Env } from "./ops.js";
import { realDir } from "./realdir.js";
import { reposCompat } from "./reposcompat.js";
import { seed } from "./seed.js";

/** A temp repo and home. */
function fixture() {
  const root = tempDir();
  const repo = path.join(root, "repo");
  const home = path.join(root, "home");
  mkdirSync(repo);
  mkdirSync(home);
  const f = {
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
  return f;
}
type Fixture = ReturnType<typeof fixture>;

const statuses = (rs: Result[]) => rs.map((r) => `${r.name}:${r.status}`).join(" ");

describe("link", () => {
  test.each<[string, (f: Fixture) => void, Status]>([
    ["fresh", () => {}, "created"],
    ["already right", (f) => f.homeLink(".config/a", path.join(f.repo, "a")), "ok"],
    ["stale symlink", (f) => f.homeLink(".config/a", "/old/layout/a"), "relinked"],
    ["real file", (f) => f.homeFile(".config/a", "x"), "replaced"],
    ["real dir", (f) => f.homeFile(".config/a/inner", "x"), "replaced"],
  ])("%s", (_name, setup, want) => {
    const f = fixture();
    f.repoFile("a", "A");
    setup(f);
    expect(link(f.env(), "a", ".config/a").status).toBe(want);
    expect(f.linkTarget(".config/a")).toBe(path.join(f.repo, "a"));
    expect(link(f.env(), "a", ".config/a").status).toBe("ok");
  });

  test("missing source fails", () => {
    const f = fixture();
    expect(link(f.env(), "nope", ".nope").status).toBe("failed");
  });
});

test("realDir", () => {
  const f = fixture();
  expect(realDir(f.env(), ".config/tmux").status).toBe("created");
  expect(realDir(f.env(), ".config/tmux").status).toBe("ok");

  f.homeLink(".claude", path.join(f.repo, "claude"));
  expect(realDir(f.env(), ".claude").status).toBe("relinked");
  expect(f.linkTarget(".claude")).toBeNull();
  expect(isDir(path.join(f.home, ".claude"))).toBe(true);

  f.homeFile("afile", "x");
  expect(realDir(f.env(), "afile").status).toBe("failed");
});

describe("copy", () => {
  test("a file, keeping its mode", () => {
    const f = fixture();
    f.repoFile("s.sh", "#!/bin/sh\n");
    chmodSync(path.join(f.repo, "s.sh"), 0o755);
    expect(copy(f.env(), "s.sh", ".claude/s.sh")[0]!.status).toBe("created");
    expect(statSync(path.join(f.home, ".claude/s.sh")).mode & 0o777).toBe(0o755);
    expect(copy(f.env(), "s.sh", ".claude/s.sh")[0]!.status).toBe("ok");

    f.homeFile(".claude/s.sh", "drifted");
    expect(copy(f.env(), "s.sh", ".claude/s.sh")[0]!.status).toBe("updated");
    expect(f.read(".claude/s.sh")).toBe("#!/bin/sh\n");
  });

  test("migrates a symlink without writing into the repo", () => {
    const f = fixture();
    f.repoFile("claude/settings.json", "{}\n");
    f.homeLink(".claude/x.json", path.join(f.repo, "claude/settings.json"));
    f.repoFile("x.json", "new\n");
    expect(copy(f.env(), "x.json", ".claude/x.json")[0]!.status).toBe("migrated");
    expect(f.linkTarget(".claude/x.json")).toBeNull();
    expect(readFileSync(path.join(f.repo, "claude/settings.json"), "utf8")).toBe("{}\n");
  });

  test("a directory, file by file, leaving unmanaged files alone", () => {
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
});

test("seed creates once and never overwrites", () => {
  const f = fixture();
  f.repoFile("local.toml.example", "template");
  expect(seed(f.env(), "local.toml.example", ".config/sesh/local.toml").status).toBe("seeded");
  f.homeFile(".config/sesh/local.toml", "mine");
  expect(seed(f.env(), "local.toml.example", ".config/sesh/local.toml").status).toBe("ok");
  expect(f.read(".config/sesh/local.toml")).toBe("mine");
});

describe("reposCompat", () => {
  const legacy = (f: Fixture) => f.homeFile("repos/project/README", "x");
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
    [
      "legacy: non-empty dir",
      (f) => {
        legacy(f);
        f.homeFile("working/repos/x", "x");
      },
      "failed",
      false,
    ],
    [
      "legacy: file in the way",
      (f) => {
        legacy(f);
        f.homeFile("working/repos", "x");
      },
      "failed",
      false,
    ],
  ])("%s", (_name, setup, want, wantLink) => {
    const f = fixture();
    setup(f);
    expect(reposCompat(f.env(), "working/repos").status).toBe(want);
    if (want === "failed") return;
    expect(f.linkTarget("working/repos") !== null).toBe(wantLink);
    expect(reposCompat(f.env(), "working/repos").status).toBe("ok");
  });
});

describe("copyGuarded", () => {
  const repoSettings = `{\n  "model": "opus",\n  "permissions": {\n    "allow": [\n      "a"\n    ]\n  }\n}\n`;
  const liveSettings = `{"permissions":{"allow":["a","work"]},"model":"sonnet","enabledPlugins":{"w@m":true}}`;
  const src = "claude/settings.json";
  const dest = ".claude/settings.json";

  function guarded(live: string) {
    const f = fixture();
    f.repoFile(src, repoSettings);
    f.homeFile(dest, live);
    return f;
  }
  const keep =
    (...indexes: number[]): Decider =>
    async (_dest, changes) =>
      indexes.map((i) => changes[i]!);

  test("merges the kept changes onto the repo's version", async () => {
    const f = guarded(liveSettings);
    // keep allow += work and enabledPlugins.w@m; drop model
    const [r] = await copyGuarded(f.env({ decide: keep(1, 2) }), src, dest);
    expect(r!.status).toBe("updated");
    expect(r!.detail).toContain("2 of 3");
    expect(f.read(dest)).toBe(
      `{\n  "model": "opus",\n  "permissions": {\n    "allow": [\n      "a",\n      "work"\n    ]\n  },\n  "enabledPlugins": {\n    "w@m": true\n  }\n}\n`,
    );
  });

  test("keeping every change leaves the file alone", async () => {
    const f = guarded(liveSettings);
    const [r] = await copyGuarded(f.env({ decide: keep(0, 1, 2) }), src, dest);
    expect(r!.status).toBe("ok");
    expect(f.read(dest)).toBe(liveSettings);
  });

  test("a reorder only is ok, without asking", async () => {
    const f = guarded(`{"permissions":{"allow":["a"]},"model":"opus"}`);
    const decide = async (): Promise<Change[]> => {
      throw new Error("asked although only the order differs");
    };
    const [r] = await copyGuarded(f.env({ decide }), src, dest);
    expect(r!.status).toBe("ok");
  });

  test("with nobody to ask, lists the changes and fails without writing", async () => {
    const f = guarded(liveSettings);
    const [r] = await copyGuarded(f.env(), src, dest);
    expect(r!.status).toBe("failed");
    expect(r!.lines).toHaveLength(3);
    expect(f.read(dest)).toBe(liveSettings);
  });

  test("overwrite replaces it", async () => {
    const f = guarded(liveSettings);
    const [r] = await copyGuarded(f.env({ overwrite: true }), src, dest);
    expect(r!.status).toBe("updated");
    expect(f.read(dest)).toBe(repoSettings);
  });

  test("invalid live JSON fails", async () => {
    const f = guarded(`{"model":`);
    const [r] = await copyGuarded(f.env(), src, dest);
    expect(r!.status).toBe("failed");
  });

  test("a throwing decider (Ctrl-C) fails the entry, without writing", async () => {
    const f = guarded(liveSettings);
    const decide = async (): Promise<Change[]> => {
      throw new Error("aborted");
    };
    const [r] = await apply(f.env({ decide }), { kind: "copy-guarded", src, dest });
    expect(r).toMatchObject({ status: "failed", detail: "aborted" });
    expect(f.read(dest)).toBe(liveSettings);
  });

  test("a dry run changes nothing", async () => {
    const f = fixture();
    f.repoFile("a", "A");
    f.repoFile("themes/t.json", "t");
    f.repoFile(src, repoSettings);
    f.homeFile(dest, liveSettings);
    f.homeLink("stale", "/old");

    const entries: Entry[] = [
      { kind: "link", src: "a", dest: ".config/a" },
      { kind: "link", src: "a", dest: "stale" },
      { kind: "dir", dest: "newdir" },
      { kind: "copy", src: "themes", dest: ".claude/themes" },
      { kind: "copy-guarded", src, dest },
      { kind: "seed", src: "a", dest: "seeded" },
      { kind: "repos-compat", dest: "working/repos" },
    ];
    const all: Result[] = [];
    for (const e of entries) all.push(...(await apply(f.env({ dryRun: true }), e)));

    expect(statuses(all)).toBe(
      ".config/a:created stale:relinked newdir:created .claude/themes/t.json:created .claude/settings.json:updated seeded:seeded working/repos:created",
    );
    for (const p of [".config", "newdir", ".claude/themes", "seeded", "working"]) {
      expect(exists(path.join(f.home, p)), `dry run created ${p}`).toBe(false);
    }
    expect(f.linkTarget("stale")).toBe("/old");
    expect(f.read(dest)).toBe(liveSettings);
  });
});
