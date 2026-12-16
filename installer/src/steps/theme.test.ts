import path from "node:path";
import { expect, test } from "vitest";
import { fail, FakeRunner } from "../runner/fake.js";
import { write } from "../testutil.js";
import { expectResult, newEnv } from "./testutil.js";
import { readVariant, themeVariant } from "./theme.js";

test("runs switch.sh --init only on the first run", async () => {
  const fake = new FakeRunner();
  const env = newEnv(fake);
  const switchSh = `${path.join(env.repo, "theme/switch.sh")} --init`;
  fake.handlers[switchSh] = () => {
    write(path.join(env.stateHome, "tokyonight/variant"), "dark\n");
    return { out: "", ok: true };
  };

  expectResult(await themeVariant.run({ ...env, dryRun: true }), "created", "dark (first run)");
  expect(fake.calls, "dry run ran switch.sh").toEqual([]);

  expectResult(await themeVariant.run(env), "created", "dark (first run)");
  expectResult(await themeVariant.run(env), "ok", "dark");
  expect(fake.calls).toEqual([switchSh]);
});

test("leaves a light variant alone", async () => {
  const fake = new FakeRunner();
  const env = newEnv(fake);
  write(path.join(env.stateHome, "tokyonight/variant"), "light\n");
  expectResult(await themeVariant.run(env), "ok", "light");
  expect(fake.calls).toEqual([]);
});

test("a failing switch.sh fails with its output", async () => {
  const fake = new FakeRunner({ "*": fail("tmux: not found\n") });
  expectResult(
    await themeVariant.run(newEnv(fake)),
    "failed",
    "theme/switch.sh --init failed: tmux: not found",
  );
});

test("readVariant", () => {
  const env = newEnv(new FakeRunner());
  expect(readVariant(env.stateHome)).toBeNull();
  write(path.join(env.stateHome, "tokyonight/variant"), " light \n");
  expect(readVariant(env.stateHome)).toBe("light");
});
