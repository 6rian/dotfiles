import { expect, test } from "vitest";
import { fail, FakeRunner, out } from "../runner/fake.js";
import { submodules } from "./submodules.js";
import { expectResult, newEnv } from "./testutil.js";

function setup() {
  const fake = new FakeRunner();
  const env = newEnv(fake);
  return {
    fake,
    env,
    status: `git -C ${env.repo} submodule status`,
    update: `git -C ${env.repo} submodule update --init --recursive`,
  };
}

test("all initialized: ok", async () => {
  const { fake, env, status } = setup();
  fake.handlers[status] = out(" abc123 tmux/plugins/tmux2k (v1)\n");
  expectResult(await submodules.run(env), "ok", "");
  expect(fake.calls).toEqual([status]);
});

test("no submodules: skipped", async () => {
  const { fake, env, status } = setup();
  fake.handlers[status] = out("\n");
  expectResult(await submodules.run(env), "skipped", "none in this repo");
});

test("initializes the missing ones and names them", async () => {
  const { fake, env, status, update } = setup();
  fake.handlers[status] = out(
    " abc tmux/plugins/a (v1)\n-def tmux/plugins/b\n-123 tmux/plugins/c\n",
  );
  fake.handlers[update] = out("");
  expectResult(await submodules.run(env), "created", "initialized tmux/plugins/b, tmux/plugins/c");
  expect(fake.calls).toEqual([status, update]);
});

test("a dry run doesn't initialize", async () => {
  const { fake, env, status } = setup();
  fake.handlers[status] = out("-abc123 tmux/plugins/tmux2k\n");
  expectResult(await submodules.run({ ...env, dryRun: true }), "created", "tmux/plugins/tmux2k");
  expect(fake.calls).toEqual([status]);
});

test("git failures fail with git's message", async () => {
  const { fake, env, status, update } = setup();
  fake.handlers[status] = fail("fatal: not a git repository\n");
  expectResult(
    await submodules.run(env),
    "failed",
    "git submodule status failed: fatal: not a git repository",
  );

  fake.handlers[status] = out("-abc tmux/plugins/x\n");
  fake.handlers[update] = fail("ssh: permission denied");
  expectResult(
    await submodules.run(env),
    "failed",
    "git submodule update failed: ssh: permission denied",
  );
});
