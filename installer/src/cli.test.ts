import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough, Readable, Writable } from "node:stream";
import { describe, expect, test } from "vitest";
import { config, headerInfo, main, usage, type IO } from "./cli.js";
import { FakeRunner, out } from "./runner/fake.js";
import { tempDir, write } from "./testutil.js";

const manifest = {
  groups: [
    {
      name: "Shell",
      entries: [
        { kind: "link", src: ".zshrc", dest: ".zshrc" },
        { kind: "copy-guarded", src: "claude/settings.json", dest: ".claude/settings.json" },
      ],
    },
  ],
};

/** A repo laid out like this one, an empty home, and IO that captures output. */
function setup(argv: string[] = [], more: Partial<IO> = {}) {
  const root = tempDir();
  const repo = path.join(root, "repo");
  const home = path.join(root, "home");
  write(path.join(repo, "installer/manifest.json"), JSON.stringify(manifest));
  write(path.join(repo, ".zshrc"), "# zsh");
  write(path.join(repo, "claude/settings.json"), `{"model":"opus"}`);
  write(path.join(home, ".local/state/tokyonight/variant"), "dark");

  const captured = { stdout: "", stderr: "" };
  const capture = (key: "stdout" | "stderr") =>
    new Writable({
      write(chunk, _encoding, done) {
        captured[key] += chunk;
        done();
      },
    });
  const io: IO = {
    argv: ["--repo", repo, ...argv],
    stdin: Readable.from([]) as unknown as IO["stdin"],
    stdout: capture("stdout") as unknown as IO["stdout"],
    stderr: capture("stderr"),
    env: {},
    home,
    platform: "darwin",
    signal: new AbortController().signal,
    runner: new FakeRunner({ [`git -C ${repo} submodule status`]: out("") }),
    ...more,
  };
  return { repo, home, io, captured };
}

describe("options", () => {
  test("--help prints the usage", async () => {
    const { io, captured } = setup(["--help"]);
    expect(await main(io)).toBe(0);
    expect(captured.stdout).toBe(usage);
    expect(captured.stderr).toBe("");
  });

  test.each<[string, string[], string]>([
    ["an unknown option", ["--bogus"], "installer: Unknown option '--bogus'\n"],
    ["a positional argument", ["extra"], usage],
    ["--upgrade without --mac", ["--upgrade"], "[error] --upgrade only works with --mac\n"],
  ])("%s exits 2", async (_name, argv, stderr) => {
    const { io, captured } = setup(argv);
    expect(await main(io)).toBe(2);
    expect(captured.stderr).toBe(stderr);
  });

  test("--mac off macOS fails", async () => {
    const { io, captured } = setup(["--mac"], { platform: "linux" });
    expect(await main(io)).toBe(2);
    expect(captured.stderr).toBe("[error] --mac only works on macOS\n");
  });

  test("a repo without a manifest fails", async () => {
    const { io, captured } = setup();
    io.argv = ["--repo", tempDir()];
    expect(await main(io)).toBe(1);
    expect(captured.stderr).toMatch(/^\[error\] .*manifest\.json/);
  });
});

describe("plain output", () => {
  test("without a terminal: a line per result, then the summary", async () => {
    const { io, captured } = setup();
    expect(await main(io)).toBe(0);
    const lines = captured.stdout.trimEnd().split("\n");
    expect(lines.slice(0, 4)).toEqual([
      "[skip] git submodules (none in this repo)",
      "[changed] .zshrc (-> .zshrc)",
      "[changed] .claude/settings.json (copied)",
      "[ok] theme variant (dark)",
    ]);
    expect(lines[4]).toMatch(/^\[skip\] nvim plugins/);
    expect(lines.at(-1)).toBe("changed=2 unchanged=1");
  });

  test("--dry-run and --overwrite say so first", async () => {
    const { io, captured } = setup(["-n", "-o"]);
    expect(await main(io)).toBe(0);
    expect(captured.stdout.split("\n").slice(0, 2)).toEqual([
      "[dry-run] nothing will be changed",
      "[overwrite] copy-guarded files are replaced without asking",
    ]);
  });

  test("--work skips the entries marked for work machines", async () => {
    const { io, repo, home, captured } = setup(["--work"]);
    const m = structuredClone(manifest);
    m.groups[0]!.entries.push({
      kind: "link",
      src: "skill",
      dest: ".skill",
      skip: ["work"],
    } as never);
    write(path.join(repo, "installer/manifest.json"), JSON.stringify(m));
    write(path.join(repo, "skill"), "s");
    expect(await main(io)).toBe(0);
    const lines = captured.stdout.split("\n");
    expect(lines[0]).toBe("[work] entries marked skip: work are skipped");
    expect(lines).toContain("[skip] .skill (work machine)");
    expect(existsSync(path.join(home, ".skill"))).toBe(false);
  });

  test("--plain uses plain output even in a terminal", async () => {
    const tty = Object.assign(new PassThrough(), { isTTY: true });
    const { io, captured } = setup(["--plain"], { stdin: tty as unknown as IO["stdin"] });
    (io.stdout as { isTTY?: boolean }).isTTY = true;
    expect(await main(io)).toBe(0);
    expect(captured.stdout).toContain("changed=2 unchanged=1");
  });

  test("local settings changes fail the run without a terminal", async () => {
    const { io, home, captured } = setup();
    write(path.join(home, ".claude/settings.json"), `{"model":"sonnet"}`);
    expect(await main(io)).toBe(1);
    expect(captured.stdout).toContain("[error] .claude/settings.json (has local changes");
    expect(captured.stdout.trimEnd().split("\n").at(-1)).toMatch(/^changed=\d+ unchanged=\d+$/);
  });

  test("with a terminal on stdin only, it asks with a Y/n prompt", async () => {
    const stdin = Object.assign(Readable.from(["n\n"]), { isTTY: true });
    const { io, home, captured } = setup([], { stdin: stdin as unknown as IO["stdin"] });
    write(path.join(home, ".claude/settings.json"), `{"model":"sonnet"}`);
    expect(await main(io)).toBe(0);
    expect(captured.stdout).toContain("Keep this change? [Y/n]");
    expect(readFileSync(path.join(home, ".claude/settings.json"), "utf8")).toBe(
      `{\n  "model": "opus"\n}\n`,
    );
  });

  test("input closing at the Y/n prompt exits 130", async () => {
    const stdin = Object.assign(Readable.from([]), { isTTY: true });
    const { io, home, captured } = setup([], { stdin: stdin as unknown as IO["stdin"] });
    write(path.join(home, ".claude/settings.json"), `{"model":"sonnet"}`);
    expect(await main(io)).toBe(130);
    expect(captured.stdout.trimEnd().split("\n").slice(-2)).toEqual([
      "[error] aborted",
      "changed=1 unchanged=0",
    ]);
  });

  test("an aborted signal exits 130", async () => {
    const controller = new AbortController();
    controller.abort();
    const { io, captured } = setup([], { signal: controller.signal });
    expect(await main(io)).toBe(130);
    expect(captured.stdout).toBe("[error] aborted\nchanged=0 unchanged=0\n");
  });
});

test("with a terminal on both, it runs the TUI", async () => {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: () => stdin,
    ref: () => stdin,
    unref: () => stdin,
  });
  const { io, captured } = setup([], { stdin: stdin as unknown as IO["stdin"] });
  Object.assign(io.stdout, { isTTY: true, columns: 100, rows: 40 });
  expect(await main(io)).toBe(0);
  expect(captured.stdout).toContain("DOTFILES // installer");
  expect(captured.stdout).not.toContain("changed=2");
});

describe("config", () => {
  test("defaults to this checkout, and XDG dirs under home", () => {
    const cfg = config(undefined, "/home/me", {});
    expect(cfg.repo).toBe(path.resolve(import.meta.dirname, "../.."));
    expect(cfg.manifest.groups.length).toBeGreaterThan(0);
    expect(cfg.stateHome).toBe("/home/me/.local/state");
    expect(cfg.dataHome).toBe("/home/me/.local/share");
  });

  test("follows XDG_STATE_HOME and XDG_DATA_HOME", () => {
    const cfg = config(undefined, "/home/me", { XDG_STATE_HOME: "/s", XDG_DATA_HOME: "/d" });
    expect([cfg.stateHome, cfg.dataHome]).toEqual(["/s", "/d"]);
  });
});

describe("headerInfo", () => {
  const git = (dir: string, ...args: string[]) =>
    execFileSync(
      "git",
      ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      {
        stdio: "ignore",
      },
    );

  test("reads the branch and commit, and shortens a repo under home", () => {
    const home = tempDir();
    const repo = path.join(home, "repos/dotfiles");
    write(path.join(repo, "installer/manifest.json"), JSON.stringify(manifest));
    git(repo, "init", "-q", "-b", "work");
    git(repo, "commit", "-q", "--allow-empty", "-m", "x");
    const info = headerInfo({ ...config(repo, home, {}), dryRun: true }, "linux");
    expect(info).toMatchObject({ branch: "work", repo: "~/repos/dotfiles", dryRun: true });
    expect(info.commit).toMatch(/^[0-9a-f]{7,}$/);
    expect(info.platform).toBe(`linux/${process.arch}`);
    expect(info.host).not.toContain(".");
  });

  test("outside git and outside home", () => {
    const repo = tempDir();
    write(path.join(repo, "installer/manifest.json"), JSON.stringify(manifest));
    const info = headerInfo(config(repo, "/nonexistent-home", {}), "darwin");
    expect(info).toMatchObject({ branch: "?", commit: "?", repo });
  });
});
