package steps

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/6rian/dotfiles/installer/internal/result"
)

// Homebrew installs whatever the repo's Brewfile lists that's missing
// (`--mac` only). Outdated entries are left alone unless env.Upgrade
// (`--upgrade`) is set: brew bundle would otherwise upgrade them too. Additive only, like the Ansible path: it never runs
// `brew bundle cleanup`, so nothing that isn't listed is ever uninstalled.
// Casks that need an interactive sudo prompt are deliberately not in the
// Brewfile (see README.md).
//
// A failure here doesn't stop the run (see engine.Plan): the rest of the
// install still happens, and the run still fails at the end.
var Homebrew = Step{Name: "homebrew (Brewfile)", Do: homebrew}

func homebrew(ctx context.Context, env Env) result.Result {
	const name = "homebrew (Brewfile)"
	brew := findBrew(env)
	if brew == "" {
		return failed(name, "Homebrew isn't installed -- install it first (https://brew.sh), then re-run")
	}
	brewfile := filepath.Join(env.Repo, "Brewfile")
	logPath := filepath.Join(env.StateHome, "dotfiles-brew-bundle.log")

	args := func(cmd string, extra ...string) []string {
		a := append([]string{"bundle", cmd}, extra...)
		if !env.Upgrade {
			a = append(a, "--no-upgrade")
		}
		return append(a, "--file="+brewfile)
	}
	wouldDo, did := "would install", "installed"
	if env.Upgrade {
		wouldDo, did = "would install or upgrade", "installed or upgraded"
	}

	out, err := env.Run.Run(ctx, env.Repo, brew, args("check", "--verbose")...)
	if err == nil {
		if env.Upgrade {
			return ok(name, "everything in the Brewfile is installed and up to date")
		}
		return ok(name, "everything in the Brewfile is installed")
	}
	missing := missingFromCheck(string(out))
	if len(missing) == 0 {
		writeLog(logPath, out)
		return failed(name, "brew bundle check failed, see "+tilde(env.Home, logPath))
	}
	if env.DryRun {
		return result.Result{Name: name, Status: result.Updated,
			Detail: fmt.Sprintf("%s %d", wouldDo, len(missing)), Lines: missing}
	}
	out, err = env.Run.Run(ctx, env.Repo, brew, args("install")...)
	writeLog(logPath, out)
	if err != nil {
		// Show brew's own reasons, so the cause is visible without the log
		// (e.g. in Ansible output); fall back to what was missing.
		lines := failuresFromInstall(string(out))
		if len(lines) == 0 {
			lines = missing
		}
		return result.Result{Name: name, Status: result.Failed,
			Detail: "brew bundle failed, full output in " + tilde(env.Home, logPath), Lines: lines}
	}
	return result.Result{Name: name, Status: result.Updated,
		Detail: fmt.Sprintf("%s %d", did, len(missing)), Lines: missing}
}

// findBrew finds brew on PATH or at its default prefixes (Ansible and
// fresh shells may not have it on PATH).
func findBrew(env Env) string {
	if p, err := env.Run.LookPath("brew"); err == nil {
		return p
	}
	for _, p := range []string{"/opt/homebrew/bin/brew", "/usr/local/bin/brew"} {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return ""
}

// missingFromCheck pulls the entries out of `brew bundle check --verbose`
// lines like "→ Formula bat needs to be installed or updated.".
func missingFromCheck(out string) []string {
	var missing []string
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(line), "→"))
		if i := strings.Index(line, " needs to be"); i > 0 {
			missing = append(missing, strings.TrimSpace(line[:i]))
		}
	}
	return missing
}

// failuresFromInstall pulls brew's failure lines out of `brew bundle
// install` output: "Error: ..." and "Installing X has failed!", plus the
// closing "N Brewfile dependencies failed to install" count.
func failuresFromInstall(out string) []string {
	var lines []string
	seen := map[string]bool{}
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || seen[line] {
			continue
		}
		if strings.HasPrefix(line, "Error:") || strings.Contains(line, "has failed!") ||
			strings.Contains(line, "failed to install") {
			seen[line] = true
			lines = append(lines, line)
		}
	}
	return lines
}
