import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import type { Result, Status } from "../result/result.js";
import { fail, FakeRunner, out } from "../runner/fake.js";
import { tempDir, write } from "../testutil.js";
import { parseLock } from "./nvim.js";
import { homebrew, nvimPlugins, submodules, themeVariant, type Env } from "./steps.js";

function newEnv(fake: FakeRunner): Env {
  const root = tempDir();
  const env: Env = {
    repo: path.join(root, "repo"),
    home: path.join(root, "home"),
    stateHome: path.join(root, "home/.local/state"),
    dataHome: path.join(root, "home/.local/share"),
    run: fake,
  };
  mkdirSync(env.repo, { recursive: true });
  mkdirSync(env.home, { recursive: true });
  return env;
}

function expectResult(r: Result, status: Status, detail: string) {
  expect(r.status).toBe(status);
  expect(r.detail ?? "").toContain(detail);
}

test("submodules", async () => {
  const fake = new FakeRunner();
  const env = newEnv(fake);
  const status = `git -C ${env.repo} submodule status`;
  const update = `git -C ${env.repo} submodule update --init --recursive`;

  fake.handlers[status] = out(" abc123 tmux/plugins/tmux2k (v1)\n");
  expectResult(await submodules.run(env), "ok", "");

  fake.handlers[status] = out("");
  expectResult(await submodules.run(env), "skipped", "none");

  fake.handlers[status] = out("-abc123 tmux/plugins/tmux2k\n");
  expectResult(await submodules.run({ ...env, dryRun: true }), "created", "tmux/plugins/tmux2k");
  expect(fake.calls.join("\n"), "dry run ran git submodule update").not.toContain("update");

  fake.handlers[update] = out("");
  expectResult(await submodules.run(env), "created", "initialized tmux/plugins/tmux2k");

  fake.handlers[update] = fail("ssh: permission denied");
  expectResult(await submodules.run(env), "failed", "permission denied");
});

test("themeVariant runs switch.sh only on the first run", async () => {
  const fake = new FakeRunner();
  const env = newEnv(fake);
  fake.handlers[`${path.join(env.repo, "theme/switch.sh")} --init`] = () => {
    write(path.join(env.stateHome, "tokyonight/variant"), "dark\n");
    return { out: "", ok: true };
  };
  expectResult(await themeVariant.run({ ...env, dryRun: true }), "created", "dark");
  expect(fake.calls, "dry run ran switch.sh").toEqual([]);
  expectResult(await themeVariant.run(env), "created", "dark");
  expectResult(await themeVariant.run(env), "ok", "dark");
});

describe("nvimPlugins", () => {
  const lock = `{
  "a.nvim": { "branch": "main", "commit": "aaaaaaaaaa" },
  "b.nvim": { "branch": "main", "commit": "bbbbbbbbbb" }
}`;

  /**
   * Fakes a lazy.nvim install: plugin dirs with a .git, a `git rev-parse`
   * that reports head[plugin], and an `nvim` whose restore moves every plugin
   * to the lockfile's commit.
   */
  function nvimFixture(installed: Record<string, string>) {
    const head = { ...installed };
    const fake = new FakeRunner({}, { nvim: "/bin/nvim" });
    const env = newEnv(fake);
    const lockFile = path.join(env.repo, "nvim/lazy-lock.json");
    write(lockFile, lock);
    for (const p of Object.keys(installed)) {
      mkdirSync(path.join(env.dataHome, "nvim/lazy", p, ".git"), { recursive: true });
    }
    fake.handlers["git -C *"] = (dir) => ({ out: `${head[path.basename(dir)]}\n`, ok: true });
    fake.handlers["nvim --headless +Lazy! restore +qa"] = () => {
      for (const [p, sha] of parseLock(lock)) head[p] = sha;
      return { out: "restored", ok: true };
    };
    return { env, fake, head, lockFile };
  }

  test("already pinned", async () => {
    const { env } = nvimFixture({ "a.nvim": "aaaaaaaaaa", "b.nvim": "bbbbbbbbbb" });
    expectResult(await nvimPlugins.run(env), "ok", "match");
  });

  test("restores plugins that moved", async () => {
    const { env } = nvimFixture({ "a.nvim": "1111111111", "b.nvim": "bbbbbbbbbb" });
    const dry = await nvimPlugins.run({ ...env, dryRun: true });
    expectResult(dry, "updated", "would restore 1");
    expect(dry.lines).toEqual(["a.nvim (have 1111111, want aaaaaaa)"]);
    expectResult(await nvimPlugins.run(env), "updated", "restored 1");
  });

  test("puts back a lockfile lazy rewrote, and restores again", async () => {
    const { env, fake, head, lockFile } = nvimFixture({
      "a.nvim": "1111111111",
      "b.nvim": "bbbbbbbbbb",
    });
    let runs = 0;
    fake.handlers["nvim --headless +Lazy! restore +qa"] = () => {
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

  test("fails when plugins are still off after the restore", async () => {
    const { env, fake } = nvimFixture({ "a.nvim": "1111111111", "b.nvim": "bbbbbbbbbb" });
    fake.handlers["nvim --headless +Lazy! restore +qa"] = out("did nothing");
    const r = await nvimPlugins.run(env);
    expectResult(r, "failed", "not on nvim/lazy-lock.json's commits");
    expect(r.lines).toHaveLength(1);
  });

  test("skips without nvim or a lockfile", async () => {
    const fake = new FakeRunner();
    const env = newEnv(fake);
    expectResult(await nvimPlugins.run(env), "skipped", "nvim not installed");
    fake.paths.nvim = "/bin/nvim";
    expectResult(await nvimPlugins.run(env), "skipped", "no nvim/lazy-lock.json");
  });
});

describe("homebrew", () => {
  test("installs only what's missing by default", async () => {
    const fake = new FakeRunner({}, { brew: "/opt/homebrew/bin/brew" });
    const env = newEnv(fake);
    const file = `--file=${path.join(env.repo, "Brewfile")}`;
    const check = `/opt/homebrew/bin/brew bundle check --verbose --no-upgrade ${file}`;
    const install = `/opt/homebrew/bin/brew bundle install --no-upgrade ${file}`;

    fake.handlers[check] = out("The Brewfile's dependencies are satisfied.");
    expectResult(await homebrew.run(env), "ok", "installed");

    fake.handlers[check] = fail(
      "brew bundle can't satisfy your Brewfile's dependencies.\n→ Formula bat needs to be installed or updated.\n→ Cask ghostty needs to be installed or updated.\nSatisfy missing dependencies with `brew bundle install`.\n",
    );
    const dry = await homebrew.run({ ...env, dryRun: true });
    expectResult(dry, "updated", "would install 2");
    expect(dry.lines).toEqual(["Formula bat", "Cask ghostty"]);

    fake.handlers[install] = out("Installing bat\n");
    expectResult(await homebrew.run(env), "updated", "installed 2");

    fake.handlers[install] = fail(
      "Installing bat\n==> Downloading ghostty\nError: Download failed on Cask 'ghostty'\nInstalling ghostty has failed!\n`brew bundle` failed! 1 Brewfile dependency failed to install\n",
    );
    const failed = await homebrew.run(env);
    expectResult(failed, "failed", "dotfiles-brew-bundle.log");
    expect(failed.lines, "brew's reasons are shown").toEqual([
      "Error: Download failed on Cask 'ghostty'",
      "Installing ghostty has failed!",
      "`brew bundle` failed! 1 Brewfile dependency failed to install",
    ]);

    fake.handlers[install] = fail("something unexpected");
    expect((await homebrew.run(env)).lines, "falls back to what was missing").toEqual([
      "Formula bat",
      "Cask ghostty",
    ]);
  });

  test("--upgrade also upgrades", async () => {
    const fake = new FakeRunner({}, { brew: "/b/brew" });
    const env: Env = { ...newEnv(fake), upgrade: true };
    const file = `--file=${path.join(env.repo, "Brewfile")}`;
    fake.handlers[`/b/brew bundle check --verbose ${file}`] = fail(
      "→ Formula tmux needs to be installed or updated.",
    );
    fake.handlers[`/b/brew bundle install ${file}`] = out("Upgrading tmux");

    expectResult(
      await homebrew.run({ ...env, dryRun: true }),
      "updated",
      "would install or upgrade 1",
    );
    expectResult(await homebrew.run(env), "updated", "installed or upgraded 1");
    expect(fake.calls.filter((c) => c.includes("--no-upgrade"))).toEqual([]);
  });
});
