// Command install puts this dotfiles repo in place: it symlinks and copies
// what manifest.yaml lists into $HOME, initializes submodules, sets the
// first-run theme, pins nvim plugins to the lockfile, and (with --mac)
// installs the Brewfile. Run it through ../install.sh, which builds it.
//
// In a terminal it shows a TUI. Without one (Ansible, the NixOS login
// service) or with --plain, it prints one line per result and a final
// `changed=N unchanged=M` line. Exit status: 0 done, 1 failed, 130 aborted.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"

	flag "github.com/spf13/pflag"
	"golang.org/x/term"

	"github.com/6rian/dotfiles/installer/internal/engine"
	"github.com/6rian/dotfiles/installer/internal/manifest"
	"github.com/6rian/dotfiles/installer/internal/runner"
	"github.com/6rian/dotfiles/installer/internal/ui/plain"
	"github.com/6rian/dotfiles/installer/internal/ui/tui"
)

const usage = `Usage: install.sh [options]

Puts this dotfiles repo in place. Safe to re-run: a clean run changes nothing.

Options:
  -n, --dry-run     show what would change, and change nothing
  -o, --overwrite   replace copy-guarded files (~/.claude/settings.json)
                    with the repo's version instead of asking which local
                    changes to keep
      --mac         also install what the Brewfile lists that's missing
                    (never upgrades or uninstalls anything)
      --upgrade     with --mac, also upgrade outdated Brewfile entries
      --plain       print plain lines instead of the TUI (automatic
                    without a terminal)
  -h, --help        show this help
`

func main() { os.Exit(run()) }

func run() int {
	fs := flag.NewFlagSet("installer", flag.ContinueOnError)
	fs.SetOutput(io.Discard) // errors are printed below, once
	fs.Usage = func() { fmt.Fprint(os.Stderr, usage) }
	dryRun := fs.BoolP("dry-run", "n", false, "")
	overwrite := fs.BoolP("overwrite", "o", false, "")
	mac := fs.Bool("mac", false, "")
	upgrade := fs.Bool("upgrade", false, "")
	plainOut := fs.Bool("plain", false, "")
	repoFlag := fs.String("repo", "", "")
	_ = fs.MarkHidden("repo")
	if err := fs.Parse(os.Args[1:]); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		fmt.Fprintln(os.Stderr, "installer: "+err.Error())
		return 2
	}
	if fs.NArg() > 0 {
		fs.Usage()
		return 2
	}

	cfg, err := config(*repoFlag)
	if err != nil {
		fmt.Fprintln(os.Stderr, "[error] "+err.Error())
		return 1
	}
	cfg.DryRun, cfg.Overwrite, cfg.Mac, cfg.Upgrade = *dryRun, *overwrite, *mac, *upgrade
	if cfg.Upgrade && !cfg.Mac {
		fmt.Fprintln(os.Stderr, "[error] --upgrade only works with --mac")
		return 2
	}
	if cfg.Mac && runtime.GOOS != "darwin" {
		fmt.Fprintln(os.Stderr, "[error] --mac only works on macOS")
		return 1
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	stdinTTY := term.IsTerminal(int(os.Stdin.Fd()))
	usePlain := *plainOut || !stdinTTY || !term.IsTerminal(int(os.Stdout.Fd()))

	var sum engine.Summary
	if usePlain {
		cfg.Runner = runner.Exec{}
		if stdinTTY {
			cfg.Decide = plain.Decider(os.Stdin, os.Stdout)
		}
		plain.Header(os.Stdout, cfg.DryRun, cfg.Overwrite)
		sum = engine.Run(ctx, engine.Plan(cfg), plain.Reporter{W: os.Stdout})
		plain.Footer(os.Stdout, sum)
	} else {
		cfg.Runner = runner.Exec{Detach: true}
		sum, err = tui.Run(ctx, cfg, headerInfo(cfg))
		if err != nil {
			fmt.Fprintln(os.Stderr, "[error] "+err.Error())
			return 1
		}
	}

	switch {
	case sum.Err == nil:
		return 0
	case errors.Is(sum.Err, engine.ErrAborted):
		return 130
	default:
		return 1
	}
}

// config finds the repo and home, and loads the manifest.
func config(repo string) (engine.Config, error) {
	if repo == "" {
		// The binary lives at <repo>/installer/bin/installer.
		exe, err := os.Executable()
		if err != nil {
			return engine.Config{}, err
		}
		exe, _ = filepath.EvalSymlinks(exe)
		repo = filepath.Dir(filepath.Dir(filepath.Dir(exe)))
	}
	repo, err := filepath.Abs(repo)
	if err != nil {
		return engine.Config{}, err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return engine.Config{}, err
	}
	m, err := manifest.Load(filepath.Join(repo, "installer", "manifest.yaml"))
	if err != nil {
		return engine.Config{}, err
	}
	return engine.Config{
		Repo: repo, Home: home, Manifest: m,
		StateHome: xdg("XDG_STATE_HOME", filepath.Join(home, ".local", "state")),
		DataHome:  xdg("XDG_DATA_HOME", filepath.Join(home, ".local", "share")),
	}, nil
}

func xdg(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

// headerInfo gathers what the TUI header shows.
func headerInfo(cfg engine.Config) tui.Info {
	host, _ := os.Hostname()
	host, _, _ = strings.Cut(host, ".")
	git := func(args ...string) string {
		out, err := exec.Command("git", append([]string{"-C", cfg.Repo}, args...)...).Output()
		if err != nil {
			return "?"
		}
		return strings.TrimSpace(string(out))
	}
	repo := cfg.Repo
	if rel, err := filepath.Rel(cfg.Home, repo); err == nil && !strings.HasPrefix(rel, "..") {
		repo = "~/" + rel
	}
	return tui.Info{
		Host: host, Platform: runtime.GOOS + "/" + runtime.GOARCH,
		Branch: git("rev-parse", "--abbrev-ref", "HEAD"), Commit: git("rev-parse", "--short", "HEAD"),
		Repo: repo, DryRun: cfg.DryRun, Overwrite: cfg.Overwrite, Mac: cfg.Mac, Upgrade: cfg.Upgrade,
	}
}
