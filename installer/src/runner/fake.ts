import type { Output, Runner } from "./runner.js";

export type Handler = (dir: string) => Output | Promise<Output>;

/**
 * A Runner for tests. Handlers are keyed by the command line (cmd and args
 * joined by spaces); a key may end in "*" to match a prefix. calls records
 * every command line run.
 */
export class FakeRunner implements Runner {
  calls: string[] = [];

  constructor(
    public handlers: Record<string, Handler> = {},
    public paths: Record<string, string> = {}, // for lookPath
  ) {}

  async run(dir: string, cmd: string, args: string[]): Promise<Output> {
    const line = [cmd, ...args].join(" ");
    this.calls.push(line);
    const handler =
      this.handlers[line] ??
      Object.entries(this.handlers).find(
        ([key]) => key.endsWith("*") && line.startsWith(key.slice(0, -1)),
      )?.[1];
    if (!handler) return { out: `fake: unexpected command: ${line}`, ok: false };
    return handler(dir);
  }

  lookPath(name: string): string | null {
    return this.paths[name] ?? null;
  }
}

/** A handler that prints s and succeeds. */
export const out =
  (s: string): Handler =>
  () => ({ out: s, ok: true });

/** A handler that prints s and fails. */
export const fail =
  (s: string): Handler =>
  () => ({ out: s, ok: false });
