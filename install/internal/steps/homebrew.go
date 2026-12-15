package steps

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/6rian/dotfiles/install/internal/result"
)

// Homebrew installs whatever the repo's Brewfile lists that's missing
// (`--mac` only). Additive only, like the Ansible path: it never runs
// `brew bundle cleanup`, so nothing that isn't listed is ever uninstalled.
// Casks that need an interactive sudo prompt are deliberately not in the
// Brewfile (see README.md).
var Homebrew = Step{Name: "homebrew (Brewfile)", Do: homebrew}

func homebrew(ctx context.Context, env Env) result.Result {
	const name = "homebrew (Brewfile)"
	brew := findBrew(env)
	if brew == "" {
		return failed(name, "Homebrew isn't installed -- install it first (https://brew.sh), then re-run")
	}
	brewfile := filepath.Join(env.Repo, "Brewfile")
	logPath := filepath.Join(env.StateHome, "dotfiles-brew-bundle.log")

	out, err := env.Run.Run(ctx, env.Repo, brew, "bundle", "check", "--verbose", "--file="+brewfile)
	if err == nil {
		return ok(name, "everything in the Brewfile is installed")
	}
	missing := missingFromCheck(string(out))
	if len(missing) == 0 {
		writeLog(logPath, out)
		return failed(name, "brew bundle check failed, see "+tilde(env.Home, logPath))
	}
	if env.DryRun {
		return result.Result{Name: name, Status: result.Updated,
			Detail: fmt.Sprintf("would install %d", len(missing)), Lines: missing}
	}
	out, err = env.Run.Run(ctx, env.Repo, brew, "bundle", "install", "--file="+brewfile)
	writeLog(logPath, out)
	if err != nil {
		return result.Result{Name: name, Status: result.Failed,
			Detail: "brew bundle failed, see " + tilde(env.Home, logPath), Lines: missing}
	}
	return result.Result{Name: name, Status: result.Updated,
		Detail: fmt.Sprintf("installed %d", len(missing)), Lines: missing}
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
