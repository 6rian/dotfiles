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
        { kind: "copy", src: "claude/skills/s", dest: ".claude/skills/s", skip: ["work"] },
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
    "claude/skills/s/SKILL.md": "# s",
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
    toolDirs: [],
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
    "changed .claude/skills/s/SKILL.md",
    "changed working",
    "changed working/repos",
    "seeded working/local",
    "changed theme variant",
    "skip nvim plugins",
  ]);
  expect(sum.tally).toMatchObject({ changed: 9, unchanged: 0, skipped: 2 });

  const again = await run(plan(cfg), recorder(), signal());
  expect(again.error).toBeNull();
  expect(again.tally).toMatchObject({ changed: 0, unchanged: 9 });
});

test("--work skips the entries marked for it", async () => {
  const cfg = { ...setup(), work: true };
  const results: Result[] = [];
  const sum = await run(
    plan(cfg),
    { start() {}, finish: (_s, _i, rs) => results.push(...rs) },
    signal(),
  );
  expect(sum.error).toBeNull();
  expect(results.find((r) => r.name === ".claude/skills/s")).toEqual({
    name: ".claude/skills/s",
    status: "skipped",
    detail: "work machine",
  });
  expect(existsSync(path.join(cfg.home, ".claude/skills")), "the skill was copied").toBe(false);
  expect(existsSync(path.join(cfg.home, ".claude/themes/t.json"))).toBe(true);
});

test("a failed entry fails the run, but the entries after it still run", async () => {
  const cfg = setup();
  await run(plan(cfg), recorder(), signal());
  writeFileSync(path.join(cfg.home, ".claude/settings.json"), `{"model":"sonnet"}`);
  rmSync(path.join(cfg.home, "working/local"));

  const rec = recorder();
  const sum = await run(plan(cfg), rec, signal()); // no decide: like Ansible
  expect(sum.error?.message).toContain(".claude/settings.json");
  expect(rec.lines).toContain("error .claude/settings.json");
  expect(rec.lines).toContain("seeded working/local");
  expect(rec.lines.at(-1)).toBe("skip nvim plugins");
});

test("a failed step stops the run", async () => {
  const cfg = setup();
  cfg.runner.handlers[`git -C ${cfg.repo} submodule status`] = fail("not a git repo");
  const rec = recorder();
  const sum = await run(plan(cfg), rec, signal());
  expect(sum.error?.message).toContain("git submodules");
  expect(rec.lines).toEqual(["error git submodules"]);
});

test("an item that throws is a failed result, not a crash", async () => {
  const rec = recorder();
  const item = (label: string, fn: () => Promise<Result[]>) => ({ label, run: fn });
  const sum = await run(
    [
      {
        name: "S",
        items: [
          item("boom", () => Promise.reject(new Error("EACCES"))),
          item("after", async () => [{ name: "after", status: "ok" }]),
        ],
      },
    ],
    rec,
    signal(),
  );
  expect(rec.lines).toEqual(["error boom"]);
  expect(sum.error?.message).toBe("boom: EACCES");
  expect(sum.tally.failed).toBe(1);
});

test("a prompt that ends with AbortedError aborts the run", async () => {
  const cfg = setup();
  await run(plan(cfg), recorder(), signal());
  writeFileSync(path.join(cfg.home, ".claude/settings.json"), `{"model":"sonnet"}`);
  cfg.decide = () => Promise.reject(new AbortedError()); // e.g. stdin closed

  const rec = recorder();
  const sum = await run(plan(cfg), rec, signal());
  expect(sum.error).toBeInstanceOf(AbortedError);
  expect(rec.lines.at(-1)).toBe("error .claude/settings.json");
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

describe("run, with hand-made sections", () => {
  const item = (label: string, results: Result[], keepGoing = false) => ({
    label,
    keepGoing,
    run: async () => results,
  });
  const ok = (name: string): Result => ({ name, status: "ok" });
  const failed = (name: string): Result => ({ name, status: "failed", detail: "boom" });

  test("tells the reporter about each item, start before finish, in order", async () => {
    const events: string[] = [];
    const rep: Reporter = {
      start: (s, i) => events.push(`start ${s}.${i}`),
      finish: (s, i, rs) => events.push(`finish ${s}.${i} ${rs.map((r) => r.name)}`),
    };
    await run(
      [
        { name: "A", items: [item("a1", [ok("a1")]), item("a2", [ok("x"), ok("y")])] },
        { name: "B", items: [item("b1", [ok("b1")])] },
      ],
      rep,
      signal(),
    );
    expect(events).toEqual([
      "start 0.0",
      "finish 0.0 a1",
      "start 0.1",
      "finish 0.1 x,y",
      "start 1.0",
      "finish 1.0 b1",
    ]);
  });

  test("keeps the first error when several keepGoing items fail", async () => {
    const sum = await run(
      [
        {
          name: "A",
          items: [item("one", [failed("one")], true), item("two", [failed("two")], true)],
        },
      ],
      recorder(),
      signal(),
    );
    expect(sum.error?.message).toBe("one: boom");
    expect(sum.tally.failed).toBe(2);
  });

  test("a failure while aborting is reported as aborted", async () => {
    const controller = new AbortController();
    const sections = [
      {
        name: "A",
        items: [
          {
            label: "slow",
            keepGoing: true,
            run: async () => {
              controller.abort(); // Ctrl-C while it runs; it fails as a result
              return [failed("slow")];
            },
          },
          item("next", [ok("next")]),
        ],
      },
    ];
    const rec = recorder();
    const sum = await run(sections, rec, controller.signal);
    expect(sum.error).toBeInstanceOf(AbortedError);
    expect(rec.lines).toEqual(["error slow"]);
  });

  test("aborting between items stops before the next one", async () => {
    const controller = new AbortController();
    const rec = recorder();
    const sum = await run(
      [
        {
          name: "A",
          items: [
            { label: "first", run: async () => (controller.abort(), [ok("first")]) },
            item("second", [ok("second")]),
          ],
        },
      ],
      rec,
      controller.signal,
    );
    expect(sum.error).toBeInstanceOf(AbortedError);
    expect(rec.lines).toEqual(["ok first"]);
    expect(sum.tally.unchanged).toBe(1);
  });

  test("measures the elapsed time", async () => {
    const slow = {
      label: "slow",
      run: async () => (await new Promise((r) => setTimeout(r, 30)), []),
    };
    const sum = await run([{ name: "A", items: [slow] }], recorder(), signal());
    expect(sum.elapsedMs).toBeGreaterThanOrEqual(25);
  });
});

test("plan passes the options on to ops and steps", async () => {
  const cfg = { ...setup(), dryRun: true };
  const sum = await run(plan(cfg), recorder(), signal());
  expect(sum.tally.changed).toBe(9);
  expect(existsSync(path.join(cfg.home, ".zshrc")), "a dry run wrote files").toBe(false);
  expect(
    cfg.runner.calls.some((c) => c.includes("switch.sh")),
    "a dry run ran switch.sh",
  ).toBe(false);
});
