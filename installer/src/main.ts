// Puts this dotfiles repo in place: symlinks and copies what manifest.json
// lists into $HOME, initializes submodules, sets the first-run theme, pins
// nvim plugins to the lockfile, and (with --mac) installs the Brewfile. Run
// it through ../install.sh, which builds it.
//
// In a terminal it shows a TUI. Without one (Ansible, the NixOS login
// service) or with --plain, it prints one line per result and a final
// `changed=N unchanged=M` line. See cli.ts.

import os from "node:os";
import { main } from "./cli.js";

// A signal aborts the run instead of killing the process, so it ends
// cleanly: the command in flight is killed, nothing further starts, and the
// summary is still printed. (Under the TUI, Ctrl-C arrives as a key instead;
// see ui/tui/model.tsx.)
const controller = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => controller.abort());

// Exit explicitly, since an open stdin (the plain prompt) would keep Node
// running, but only once stdout is flushed: writes to a pipe are async on
// macOS, and the last line is the one Ansible reads.
function exit(code: number): void {
  process.stdout.write("", () => process.exit(code));
}

main({
  argv: process.argv.slice(2),
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
  env: process.env,
  home: os.homedir(),
  platform: process.platform,
  signal: controller.signal,
}).then(exit, (err) => {
  console.error(`[error] ${err instanceof Error ? (err.stack ?? err.message) : err}`);
  exit(1);
});
