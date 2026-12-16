import { readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough, Writable } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, test, vi } from "vitest";
import { AbortedError, type Config } from "../../engine/engine.js";
import { parse } from "../../manifest/manifest.js";
import { FakeRunner, out } from "../../runner/fake.js";
import { tempDir, write } from "../../testutil.js";
import type { Info } from "./model.js";
import { run } from "./run.js";
import { dark } from "./styles.js";

/** A terminal for Ink: a TTY stdin we can type into, and a TTY stdout we can read. */
function fakeTerminal() {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode() {
      return stdin;
    },
    ref() {
      return stdin;
    },
    unref() {
      return stdin;
    },
  });
  let written = "";
  const stdout = Object.assign(
    new Writable({
      write(chunk, _encoding, done) {
        written += chunk;
        done();
      },
    }),
    { isTTY: true, columns: 100, rows: 40 },
  );
  return {
    streams: {
      stdin: stdin as unknown as NodeJS.ReadStream,
      stdout: stdout as unknown as NodeJS.WriteStream,
    },
    output: () => stripVTControlCharacters(written),
    type: (s: string) => stdin.write(s),
  };
}

const repoSettings = `{\n  "model": "opus"\n}\n`;

/** A repo with one copy-guarded settings file, and a home that already has the theme set. */
function setup(liveSettings?: string): Config {
  const root = tempDir();
  const repo = path.join(root, "repo");
  const home = path.join(root, "home");
  const stateHome = path.join(home, ".local/state");
  write(path.join(repo, "claude/settings.json"), repoSettings);
  write(path.join(stateHome, "tokyonight/variant"), "dark");
  if (liveSettings) write(path.join(home, ".claude/settings.json"), liveSettings);
  return {
    repo,
    home,
    stateHome,
    dataHome: path.join(home, ".local/share"),
    manifest: parse(
      JSON.stringify({
        groups: [
          {
            name: "Claude Code",
            entries: [
              { kind: "copy-guarded", src: "claude/settings.json", dest: ".claude/settings.json" },
            ],
          },
        ],
      }),
    ),
    runner: new FakeRunner({ [`git -C ${repo} submodule status`]: out("") }),
  };
}

const info: Info = {
  host: "test",
  platform: "test/x",
  branch: "main",
  commit: "abc1234",
  repo: "~/repo",
};

describe("run", () => {
  test("draws the header, the sections and the verdict, and returns the summary", async () => {
    const cfg = setup();
    const term = fakeTerminal();
    const sum = await run(cfg, info, dark, new AbortController().signal, term.streams);
    expect(sum.error).toBeNull();
    expect(sum.tally.changed).toBe(1);
    const v = term.output();
    expect(v).toContain("DOTFILES // installer");
    expect(v).toContain("host test · test/x · main@abc1234 · ~/repo");
    expect(v).toContain("CLAUDE CODE");
    expect(v).toContain("+ .claude/settings.json  created");
    expect(v).toContain("SYNCED");
  });

  test("asks with the checklist and merges what you keep", async () => {
    const cfg = setup(`{"model":"sonnet","enabledPlugins":{"work@m":true}}`);
    const term = fakeTerminal();
    const pending = run(cfg, info, dark, new AbortController().signal, term.streams);

    await vi.waitFor(() => expect(term.output()).toContain("KEEP LOCAL CHANGES?"));
    term.type(" "); // drop the first change (model)
    await vi.waitFor(() => expect(term.output()).toContain("1 kept"));
    term.type("\r");

    const sum = await pending;
    expect(sum.error).toBeNull();
    expect(JSON.parse(readFileSync(path.join(cfg.home, ".claude/settings.json"), "utf8"))).toEqual({
      model: "opus",
      enabledPlugins: { "work@m": true },
    });
  });

  test("ctrl+c at the checklist aborts without writing", async () => {
    const live = `{"model":"sonnet"}`;
    const cfg = setup(live);
    const term = fakeTerminal();
    const pending = run(cfg, info, dark, new AbortController().signal, term.streams);

    await vi.waitFor(() => expect(term.output()).toContain("KEEP LOCAL CHANGES?"));
    term.type("\x03");

    const sum = await pending;
    expect(sum.error).toBeInstanceOf(AbortedError);
    expect(term.output()).toContain("ABORTED");
    expect(readFileSync(path.join(cfg.home, ".claude/settings.json"), "utf8")).toBe(live);
  });

  test("an outside abort (SIGTERM) ends a pending prompt", async () => {
    const cfg = setup(`{"model":"sonnet"}`);
    const term = fakeTerminal();
    const controller = new AbortController();
    const pending = run(cfg, info, dark, controller.signal, term.streams);

    await vi.waitFor(() => expect(term.output()).toContain("KEEP LOCAL CHANGES?"));
    controller.abort();

    expect((await pending).error).toBeInstanceOf(AbortedError);
  });
});
