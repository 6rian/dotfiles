// Runs external commands (git, nvim, brew, theme/switch.sh) behind an
// interface, so steps can be tested with a fake.

import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import path from "node:path";

/** A finished command: its combined stdout and stderr, and whether it exited 0. */
export interface Output {
  out: string;
  ok: boolean;
}

export interface Runner {
  /**
   * Runs cmd with args in dir. Aborting signal kills it. Never rejects: a
   * command that can't be started or is killed resolves with ok false.
   */
  run(dir: string, cmd: string, args: string[], signal?: AbortSignal): Promise<Output>;
  /** Finds name on PATH, or returns null. */
  lookPath(name: string): string | null;
}

/**
 * Runs real commands with no stdin. With detach, each command also runs in
 * its own session, without a controlling terminal: anything that would
 * prompt on /dev/tty (sudo, an ssh passphrase) fails instead of writing over
 * the TUI and waiting for input that never comes.
 *
 * An abort sends SIGTERM, then SIGKILL if the command is still running
 * after killAfterMs, and resolves once it has exited. Detached, that's the
 * command's whole process group, so what it started (brew's downloads,
 * lazy.nvim's git processes) stops too. Without detach the command shares
 * our process group, which a terminal's Ctrl-C already reaches.
 */
export class ExecRunner implements Runner {
  constructor(
    private readonly detach = false,
    private readonly killAfterMs = 5000,
  ) {}

  run(dir: string, cmd: string, args: string[], signal?: AbortSignal): Promise<Output> {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve({ out: "aborted", ok: false });
      let out = "";
      const child = spawn(cmd, args, {
        cwd: dir,
        stdio: ["ignore", "pipe", "pipe"],
        detached: this.detach, // setsid() on unix: the child leads its own group
      });
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (out += chunk));

      let timer: NodeJS.Timeout | undefined;
      const kill = (sig: NodeJS.Signals) => {
        try {
          // A negative pid signals the whole group the detached child leads.
          if (this.detach && child.pid) process.kill(-child.pid, sig);
          else child.kill(sig);
        } catch {
          // already gone
        }
      };
      const onAbort = () => {
        kill("SIGTERM");
        timer = setTimeout(() => kill("SIGKILL"), this.killAfterMs);
        timer.unref();
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      // "error" covers a command that can't be started; "close" may follow it.
      let done = false;
      const finish = (result: Output) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(result);
      };
      child.on("error", (err) => finish({ out: out + err.message, ok: false }));
      child.on("close", (code) => finish({ out, ok: code === 0 }));
    });
  }

  lookPath(name: string): string | null {
    for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
      if (!dir) continue;
      const candidate = path.join(dir, name);
      try {
        accessSync(candidate, constants.X_OK);
        return candidate;
      } catch {
        // not here
      }
    }
    return null;
  }
}
