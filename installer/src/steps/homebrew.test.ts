import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { fail, FakeRunner, out } from "../runner/fake.js";
import { failuresFromInstall, findBrew, homebrew, missingFromCheck } from "./homebrew.js";
import { expectResult, newEnv } from "./testutil.js";

const checkOutput =
  "brew bundle can't satisfy your Brewfile's dependencies.\n→ Formula bat needs to be installed or updated.\n→ Cask ghostty needs to be installed or updated.\nSatisfy missing dependencies with `brew bundle install`.\n";

function setup(upgrade = false) {
  const fake = new FakeRunner({}, { brew: "/b/brew" });
  const env = { ...newEnv(fake), upgrade };
  const file = `--file=${path.join(env.repo, "Brewfile")}`;
  const flag = upgrade ? "" : " --no-upgrade";
  return {
    fake,
    env,
    check: `/b/brew bundle check --verbose${flag} ${file}`,
    install: `/b/brew bundle install${flag} ${file}`,
    log: path.join(env.stateHome, "dotfiles-brew-bundle.log"),
  };
}

describe("homebrew", () => {
  test("everything installed: ok, without installing", async () => {
    const { fake, env, check } = setup();
    fake.handlers[check] = out("The Brewfile's dependencies are satisfied.");
    expectResult(await homebrew.run(env), "ok", "everything in the Brewfile is installed");
    expect(fake.calls).toEqual([check]);
  });

  test("installs only what's missing by default", async () => {
    const { fake, env, check, install, log } = setup();
    fake.handlers[check] = fail(checkOutput);

    const dry = await homebrew.run({ ...env, dryRun: true });
    expectResult(dry, "updated", "would install 2");
    expect(dry.lines).toEqual(["Formula bat", "Cask ghostty"]);
    expect(fake.calls).toEqual([check]);

    fake.handlers[install] = out("Installing bat\n");
    const r = await homebrew.run(env);
    expectResult(r, "updated", "installed 2");
    expect(r.lines).toEqual(["Formula bat", "Cask ghostty"]);
    expect(readFileSync(log, "utf8")).toBe("Installing bat\n");
  });

  test("a failed install shows brew's reasons and points at the log", async () => {
    const { fake, env, check, install } = setup();
    fake.handlers[check] = fail(checkOutput);
    fake.handlers[install] = fail(
      "Installing bat\n==> Downloading ghostty\nError: Download failed on Cask 'ghostty'\nInstalling ghostty has failed!\n`brew bundle` failed! 1 Brewfile dependency failed to install\n",
    );
    const r = await homebrew.run(env);
    expectResult(
      r,
      "failed",
      "brew bundle failed, full output in ~/.local/state/dotfiles-brew-bundle.log",
    );
    expect(r.lines).toEqual([
      "Error: Download failed on Cask 'ghostty'",
      "Installing ghostty has failed!",
      "`brew bundle` failed! 1 Brewfile dependency failed to install",
    ]);
  });

  test("with no reasons in brew's output, lists what was missing", async () => {
    const { fake, env, check, install } = setup();
    fake.handlers[check] = fail(checkOutput);
    fake.handlers[install] = fail("something unexpected");
    expect((await homebrew.run(env)).lines).toEqual(["Formula bat", "Cask ghostty"]);
  });

  test("a check that fails without listing anything fails, and logs", async () => {
    const { fake, env, check, log } = setup();
    fake.handlers[check] = fail("Error: No Brewfile found");
    expectResult(
      await homebrew.run(env),
      "failed",
      "brew bundle check failed, see ~/.local/state/dotfiles-brew-bundle.log",
    );
    expect(readFileSync(log, "utf8")).toBe("Error: No Brewfile found");
  });

  test("--upgrade also upgrades", async () => {
    const { fake, env, check, install } = setup(true);
    fake.handlers[check] = out("satisfied");
    expectResult(await homebrew.run(env), "ok", "installed and up to date");

    fake.handlers[check] = fail("→ Formula tmux needs to be installed or updated.");
    fake.handlers[install] = out("Upgrading tmux");
    expectResult(
      await homebrew.run({ ...env, dryRun: true }),
      "updated",
      "would install or upgrade 1",
    );
    expectResult(await homebrew.run(env), "updated", "installed or upgraded 1");
    expect(fake.calls.filter((c) => c.includes("--no-upgrade"))).toEqual([]);
  });
});

test("findBrew looks on PATH, then at the default prefixes", () => {
  const fake = new FakeRunner();
  const env = newEnv(fake);
  expect(findBrew(env, ["/nonexistent/brew"])).toBeNull();
  expect(findBrew(env, ["/nonexistent/brew", "/bin/sh"])).toBe("/bin/sh");
  fake.paths.brew = "/on/path/brew";
  expect(findBrew(env, ["/bin/sh"])).toBe("/on/path/brew");
});

test("missingFromCheck pulls the entries out of brew bundle check", () => {
  expect(missingFromCheck(checkOutput)).toEqual(["Formula bat", "Cask ghostty"]);
  expect(missingFromCheck("  → Tap foo/bar needs to be tapped.\nunrelated\n")).toEqual([
    "Tap foo/bar",
  ]);
  expect(missingFromCheck("")).toEqual([]);
});

test("failuresFromInstall keeps brew's failure lines once each", () => {
  expect(
    failuresFromInstall(
      "Installing a\nError: one\n  Error: one\nInstalling b has failed!\nok\n2 Brewfile dependencies failed to install\n",
    ),
  ).toEqual([
    "Error: one",
    "Installing b has failed!",
    "2 Brewfile dependencies failed to install",
  ]);
  expect(failuresFromInstall("all good")).toEqual([]);
});
