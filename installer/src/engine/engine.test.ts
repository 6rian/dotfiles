import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { parse } from "../manifest/manifest.js";
import { tag, type Result } from "../result/result.js";
import { fail, FakeRunner, out } from "../runner/fake.js";
import { tempDir, write } from "../testutil.js";
import { AbortedError, plan, run, type Config, type Reporter } from "./engine.js";

/** A Reporter that records "tag name" for each result. */
function recorder(): Reporter & { lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    start() {},
    finish(_s, _i, results: Result[]) {
      for (const r of results) lines.push(`${tag(r.status)} ${r.name}`);
    },
  };
}

const testManifest = JSON.stringify({
  groups: [
    { name: "Shell", entries: [{ kind: "link", src: ".zshrc", dest: ".zshrc" }] },
    {
      name: "Claude Code",
      entries: [
        { kind: "dir", dest: ".claude" },
        { kind: "copy-guarded", src: "claude/settings.json", dest: ".claude/settings.json" },
        { kind: "copy", src: "claude/themes", dest: ".claude/themes" },
      ],
    },
    {
      name: "Working dirs",
      entries: [
        { kind: "dir", dest: "working" },
        { kind: "repos-compat", dest: "working/repos" },
        { kind: "seed", src: "local.example", dest: "working/local" },
      ],
    },
  ],
});

function setup(): Config & { runner: FakeRunner } {
  const root = tempDir();
  const repo = path.join(root, "repo");
  const home = path.join(root, "home");
  const stateHome = path.join(home, ".local/state");
  const files: Record<string, string> = {
    ".zshrc": "# zsh",
    "claude/settings.json": `{"model":"opus"}`,
    "claude/themes/t.json": "{}",
    "local.example": "x",
  };
  for (const [p, content] of Object.entries(files)) write(path.join(repo, p), content);
  mkdirSync(home);

  const runner = new FakeRunner({
    [`git -C ${repo} submodule status`]: out(""),
    [`${path.join(repo, "theme/switch.sh")} --init`]: () => {
      write(path.join(stateHome, "tokyonight/variant"), "dark");
      return { out: "", ok: true };
    },
  });
  return {
    repo,
    home,
    stateHome,
    dataHome: path.join(home, ".local/share"),
    manifest: parse(testManifest),
    runner,
  };
}

const signal = () => new AbortController().signal;

test("a fresh install, then a second run that changes nothing", async () => {
  const cfg = setup();
  const rec = recorder();
  const sum = await run(plan(cfg), rec, signal());
  expect(sum.error).toBeNull();
  expect(rec.lines).toEqual([
    "skip git submodules",
    "changed .zshrc",
    "changed .claude",
    "changed .claude/settings.json",
    "changed .claude/themes/t.json",
    "changed working",
    "changed working/repos",
    "seeded working/local",
    "changed theme variant",
    "skip nvim plugins",
  ]);
  expect(sum.tally).toMatchObject({ changed: 8, unchanged: 0, skipped: 2 });

  const again = await run(plan(cfg), recorder(), signal());
  expect(again.error).toBeNull();
  expect(again.tally).toMatchObject({ changed: 0, unchanged: 8 });
});

test("stops at the first failure", async () => {
  const cfg = setup();
  await run(plan(cfg), recorder(), signal());
  writeFileSync(path.join(cfg.home, ".claude/settings.json"), `{"model":"sonnet"}`);
  rmSync(path.join(cfg.home, "working/local"));

  const rec = recorder();
  const sum = await run(plan(cfg), rec, signal()); // no decide: like Ansible
  expect(sum.error?.message).toContain(".claude/settings.json");
  expect(rec.lines.at(-1)).toBe("error .claude/settings.json");
  expect(existsSync(path.join(cfg.home, "working/local")), "later entries ran").toBe(false);
});

test("an aborted signal stops the run", async () => {
  const controller = new AbortController();
  controller.abort();
  const sum = await run(plan(setup()), recorder(), controller.signal);
  expect(sum.error).toBeInstanceOf(AbortedError);
});

describe("plan", () => {
  const names = (cfg: Config) => plan(cfg).map((s) => s.name);

  test("sections in order", () => {
    expect(names(setup())).toEqual([
      "Bootstrap",
      "Shell",
      "Claude Code",
      "Working dirs",
      "Post-install",
    ]);
  });

  test("--mac runs Homebrew after the config files", () => {
    expect(names({ ...setup(), mac: true })).toEqual([
      "Bootstrap",
      "Shell",
      "Claude Code",
      "Working dirs",
      "Homebrew",
      "Post-install",
    ]);
  });
});

// A Brewfile failure fails the run, but the steps after it still run.
test("a Homebrew failure keeps going", async () => {
  const cfg = { ...setup(), mac: true };
  cfg.runner.paths.brew = "/bin/brew";
  const file = `--file=${path.join(cfg.repo, "Brewfile")}`;
  cfg.runner.handlers[`/bin/brew bundle check --verbose --no-upgrade ${file}`] = fail(
    "→ Cask bad needs to be installed or updated.",
  );
  cfg.runner.handlers[`/bin/brew bundle install --no-upgrade ${file}`] = fail(
    "Error: Download failed on Cask 'bad'\nInstalling bad has failed!",
  );

  const rec = recorder();
  const sum = await run(plan(cfg), rec, signal());
  expect(sum.error?.message).toContain("brew bundle failed");
  expect(rec.lines).toEqual(
    expect.arrayContaining([
      "changed .zshrc",
      "error homebrew (Brewfile)",
      "changed theme variant",
      "skip nvim plugins",
    ]),
  );
  expect(rec.lines.indexOf("changed .zshrc")).toBeLessThan(
    rec.lines.indexOf("error homebrew (Brewfile)"),
  );
});
