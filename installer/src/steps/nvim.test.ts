import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { fail, FakeRunner, out } from "../runner/fake.js";
import { tempDir, write } from "../testutil.js";
import { nvimPlugins, parseLock } from "./nvim.js";
import { expectResult, newEnv } from "./testutil.js";

const lock = `{
  "a.nvim": { "branch": "main", "commit": "aaaaaaaaaa" },
  "b.nvim": { "branch": "main", "commit": "bbbbbbbbbb" }
}`;
const restoreCmd = "/bin/nvim --headless +Lazy! restore +qa";

/**
 * Fakes a lazy.nvim install: plugin dirs with a .git, a `git rev-parse` that
 * reports head[plugin], and an `nvim` whose restore moves every plugin to
 * the lockfile's commit.
 */
function nvimFixture(installed: Record<string, string>) {
  const head = { ...installed };
  const fake = new FakeRunner({}, { nvim: "/bin/nvim" });
  const env = newEnv(fake);
  const lockFile = path.join(env.repo, "nvim/lazy-lock.json");
  const logFile = path.join(env.stateHome, "dotfiles-lazy-restore.log");
  write(lockFile, lock);
  for (const p of Object.keys(installed)) {
    mkdirSync(path.join(env.dataHome, "nvim/lazy", p, ".git"), { recursive: true });
  }
  fake.handlers["git -C *"] = (dir) => ({ out: `${head[path.basename(dir)]}\n`, ok: true });
  fake.handlers[restoreCmd] = () => {
    for (const [p, sha] of parseLock(lock)) head[p] = sha;
    return { out: "restored", ok: true };
  };
  return { env, fake, head, lockFile, logFile };
}

describe("nvimPlugins", () => {
  test("already pinned: ok, without running nvim", async () => {
    const { env, fake } = nvimFixture({ "a.nvim": "aaaaaaaaaa", "b.nvim": "bbbbbbbbbb" });
    expectResult(await nvimPlugins.run({ ...env, dryRun: true }), "ok", "match");
    expectResult(await nvimPlugins.run(env), "ok", "match nvim/lazy-lock.json");
    expect(fake.calls.filter((c) => c.startsWith("/bin/nvim")).length).toBe(1); // the real run restores once
  });

  test("restores plugins that moved, and logs nvim's output", async () => {
    const { env, logFile } = nvimFixture({ "a.nvim": "1111111111", "b.nvim": "bbbbbbbbbb" });
    const dry = await nvimPlugins.run({ ...env, dryRun: true });
    expectResult(dry, "updated", "would restore 1 to nvim/lazy-lock.json");
    expect(dry.lines).toEqual(["a.nvim (have 1111111, want aaaaaaa)"]);

    const r = await nvimPlugins.run(env);
    expectResult(r, "updated", "restored 1 to nvim/lazy-lock.json");
    expect(r.lines).toEqual(["a.nvim"]);
    expect(readFileSync(logFile, "utf8")).toBe("restored");
  });

  test("a plugin that isn't installed yet is listed", async () => {
    const { env } = nvimFixture({ "a.nvim": "aaaaaaaaaa" });
    const dry = await nvimPlugins.run({ ...env, dryRun: true });
    expect(dry.lines).toEqual(["b.nvim (not installed)"]);
  });

  test("puts back a lockfile lazy rewrote, and restores again", async () => {
    const { env, fake, head, lockFile } = nvimFixture({
      "a.nvim": "1111111111",
      "b.nvim": "bbbbbbbbbb",
    });
    let runs = 0;
    fake.handlers[restoreCmd] = () => {
      runs++;
      if (runs === 1) {
        // lazy rewrote the lockfile with what's installed; restore did nothing
        writeFileSync(lockFile, `{"a.nvim":{"commit":"1111111111"}}`);
      } else {
        head["a.nvim"] = "aaaaaaaaaa";
      }
      return { out: "", ok: true };
    };
    expectResult(await nvimPlugins.run(env), "updated", "restored 1");
    expect(runs).toBe(2);
    expect(readFileSync(lockFile, "utf8")).toBe(lock);
  });

  test("a failed restore fails, points at the log, and puts the lockfile back", async () => {
    const { env, fake, lockFile } = nvimFixture({ "a.nvim": "1111111111" });
    fake.handlers[restoreCmd] = () => {
      writeFileSync(lockFile, "{}");
      return { out: "E5108: boom", ok: false };
    };
    expectResult(
      await nvimPlugins.run(env),
      "failed",
      "Lazy restore failed, see ~/.local/state/dotfiles-lazy-restore.log",
    );
    expect(readFileSync(lockFile, "utf8")).toBe(lock);
  });

  test("a failed second restore fails too, and puts the lockfile back", async () => {
    const { env, fake, lockFile } = nvimFixture({ "a.nvim": "1111111111" });
    let runs = 0;
    fake.handlers[restoreCmd] = () => {
      runs++;
      writeFileSync(lockFile, "{}"); // lazy rewrote it both times
      return { out: "", ok: runs === 1 };
    };
    expectResult(await nvimPlugins.run(env), "failed", "Lazy restore failed");
    expect(runs).toBe(2);
    expect(readFileSync(lockFile, "utf8")).toBe(lock);
  });

  test("fails when plugins are still off after the restore", async () => {
    const { env, fake } = nvimFixture({ "a.nvim": "1111111111", "b.nvim": "bbbbbbbbbb" });
    fake.handlers[restoreCmd] = out("did nothing");
    const r = await nvimPlugins.run(env);
    expectResult(r, "failed", "not on nvim/lazy-lock.json's commits");
    expect(r.lines).toEqual(["a.nvim (have 1111111, want aaaaaaa)"]);
  });

  test("skips without nvim or a lockfile", async () => {
    const fake = new FakeRunner();
    const env = newEnv(fake);
    expectResult(await nvimPlugins.run(env), "skipped", "nvim not installed");
    fake.paths.nvim = "/bin/nvim";
    expectResult(await nvimPlugins.run(env), "skipped", "no nvim/lazy-lock.json");
  });

  test("finds an nvim that isn't on PATH in Homebrew's folder", async () => {
    const fake = new FakeRunner();
    const env = newEnv(fake);
    const bin = tempDir();
    write(path.join(bin, "nvim"), "");
    env.toolDirs = [bin];
    expectResult(await nvimPlugins.run(env), "skipped", "no nvim/lazy-lock.json");
  });

  test("an unreadable lockfile fails", async () => {
    const fake = new FakeRunner({}, { nvim: "/bin/nvim" });
    const env = newEnv(fake);
    write(path.join(env.repo, "nvim/lazy-lock.json"), "{not json");
    expectResult(await nvimPlugins.run(env), "failed", "can't read nvim/lazy-lock.json");
  });

  test("a plugin whose git fails counts as not installed", async () => {
    const { env, fake } = nvimFixture({ "a.nvim": "aaaaaaaaaa", "b.nvim": "bbbbbbbbbb" });
    fake.handlers["git -C *"] = fail("fatal");
    const dry = await nvimPlugins.run({ ...env, dryRun: true });
    expect(dry.lines).toEqual(["a.nvim (not installed)", "b.nvim (not installed)"]);
  });
});

test("parseLock reads each plugin's commit, skipping entries without one", () => {
  const pins = parseLock(`{"a": {"branch": "main", "commit": "abc"}, "b": {"branch": "main"}}`);
  expect([...pins]).toEqual([["a", "abc"]]);
  expect(() => parseLock("nope")).toThrow();
});
