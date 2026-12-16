---
name: host-sync
description: Keep Brian's machines in sync. Use whenever he asks to install, upgrade, downgrade, remove, or reconfigure a package, tool, or setting on any one host (a Mac, devbox, skullbocks, nixstage, the NixOS desktop, a manually managed machine). Before finishing, find where that same thing is declared for his other hosts (Ansible roles, the NixOS flake, the Brewfile, dotfiles), show a per-host table, and ask whether to make the same change on the others.
---

# host-sync

Brian runs several machines, each managed differently:
- **Ansible:** roles in the `cyberdelia.lab` repo.
- **The NixOS flake:** `infra/nix-desktop/` in the same repo.
- **Homebrew:** the `Brewfile` in dotfiles.
- **By hand:** hosts that only run dotfiles' `install.sh`.

A change made on one host tends to be forgotten on the others. This skill makes sure he gets asked about each of them.

**The rule:** do what was asked on the host that was named. Then, before calling the task done, check the other hosts and **ask**. Never change another host without his explicit yes.

## 1. Find the two repos

- **`cyberdelia.lab`** (private) holds the host inventory, the Ansible roles and the NixOS flake.
- **`dotfiles`** (public) holds `install.sh`, the `Brewfile` and all configs.

Look in `~/repos/` first, then `~/working/repos/`. If you're in a git worktree of either, use the main checkout's path for reading. If `cyberdelia.lab` isn't on this machine (a work laptop, say), say so. Then work from dotfiles alone, and ask Brian which hosts matter.

Never write private hostnames or host details into the dotfiles repo. It is public.

## 2. Build the host list from the source, not from memory

Read these fresh every time; hosts get added:
- `cyberdelia.lab/infra/ansible/inventory/hosts.yaml`: the Ansible-managed hosts.
- `cyberdelia.lab/infra/ansible/playbooks/*.yml`: which roles each host gets.
- `cyberdelia.lab/.claude/skills/ansible/SKILL.md`: how to run each playbook, and which hosts need a sudo password.
- `cyberdelia.lab/infra/nix-desktop/`: the NixOS desktop. It's built and tested as a VM on nixstage.
- `cyberdelia.lab/CLAUDE.md` and `context/tasks/status.md`: anything else, including hand-managed hosts.

Then sort every host by how it's managed:

| Kind | Where a package or tool change goes |
|---|---|
| Ubuntu via Ansible (`base_linux`, plus host roles such as `skullbocks` and `nixstage`) | `roles/base_linux/tasks/packages.yml` (the apt list) or `cli_tools.yml` (tools installed from GitHub releases or curl). Host-only changes go in that host's role. |
| Mac via Ansible (`base_mac`) | dotfiles' `Brewfile` for formulae and casks. `base_mac/tasks/*.yml` for anything else. |
| Shared by every Ansible host | the `dotfiles` and `ai` roles |
| NixOS desktop | `infra/nix-desktop/modules/dev-tools.nix` or `desktop-environment.nix` (nixpkgs packages), `pkgs/default.nix` (tools not in nixpkgs), `home/brian.nix` (per-user config), `flake.lock` (versions) |
| By hand (dotfiles only) | Nothing declarative. Give Brian the exact commands or a small script. |
| Config files on any host | dotfiles, put in place by `install.sh` from `installer/manifest.yaml` |

## 3. Find where the thing already lives

Search both repos for the package and its likely aliases. Ubuntu renames some: `bat` is `batcat` and `fd` is `fd-find`. nixpkgs uses different names for others: `dwt1-shell-color-scripts`, `nerd-fonts.*`.

```bash
grep -rn -i '<name>' <cyberdelia.lab>/infra <dotfiles>/Brewfile <dotfiles>/installer/manifest.yaml <dotfiles>/.zshrc*
```

For each host, record:
- **Declared:** yes or no, and in which file.
- **Version:** where you can find it (the latest-release lookup in a task, `flake.lock`, a pinned version in `pkgs/default.nix`).
- **Installed:** what the host actually has, if you can reach it (`ssh <host> '<tool> --version'`). Run that through a login shell (`bash -lc`) on Nix hosts.
- **Where the change would go.**

## 4. Ask

Show a short table, then ask with AskUserQuestion (multiSelect: true) which other hosts should get the same change. One option per host, plus "None, just this one".

Note anything that differs per host, for example:
- "nixpkgs 26.05 only has 0.12.4; unstable has 0.12.6"
- "apt's version is too old, so base_linux builds it from source"
- "the Brewfile change triggers `brew bundle`; see below"

## 5. Apply, the safe way

- **Edit the declaration, not just the live machine.** A by-hand install on an Ansible- or Nix-managed host gets lost the next time someone rebuilds that host. If Brian wants a quick by-hand install first, do it, then still update the declaration.
- **Read the task that will consume your edit,** including its `when:` guard. Adding a list entry can wake a task that hasn't run in months. Check what that task actually does: install only the new item, or upgrade everything? `brew bundle` without `--no-upgrade` upgraded ~20 casks on Brian's Mac once. See `cyberdelia.lab/docs/agent-lessons-learned.md`.
- **Ansible:** follow `cyberdelia.lab`'s `/ansible` skill. Ask which hosts, offer `--check --diff` first, and hand Brian the command for any host that needs a sudo password.
- **NixOS:** verify any package name against the pinned nixpkgs before writing it (`nix eval` on nixstage). Then build and boot the `build-vm` on nixstage, as described in `infra/nix-desktop/README.md`.
- **Dotfiles:**
  - Edits land on a branch and open a PR, unless Brian says otherwise.
  - Say which machine reads each changed file. Terminal-emulator config is read on the machine running the terminal; tmux and nvim over SSH are read on the remote.
  - Remind Brian which checkouts need a pull before he tests.
- **Hosts managed by hand:** give one copy-pasteable script, not a long chained one-liner.

## 6. Record it

- In `cyberdelia.lab`: add a line to `context/tasks/status.md` naming the hosts changed and the hosts skipped (and why).
- Anything Brian deferred for a host goes into that task's `followups.md`.
