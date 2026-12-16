// Helpers for the steps tests (not part of the build).

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import type { Result, Status } from "../result/result.js";
import type { FakeRunner } from "../runner/fake.js";
import { tempDir } from "../testutil.js";
import type { Env } from "./steps.js";

/** An Env with a temp repo and home, running commands with fake. */
export function newEnv(fake: FakeRunner): Env {
  const root = tempDir();
  const env: Env = {
    repo: path.join(root, "repo"),
    home: path.join(root, "home"),
    stateHome: path.join(root, "home/.local/state"),
    dataHome: path.join(root, "home/.local/share"),
    run: fake,
    toolDirs: [], // only what the fake's lookPath knows, never this machine's
  };
  mkdirSync(env.repo, { recursive: true });
  mkdirSync(env.home, { recursive: true });
  return env;
}

export function expectResult(r: Result, status: Status, detail: string): void {
  expect(r.status).toBe(status);
  expect(r.detail ?? "").toContain(detail);
}
