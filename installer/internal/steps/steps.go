// Package steps holds the install steps that aren't manifest entries:
// git submodules, Homebrew, the first-run theme and nvim plugin versions.
package steps

import (
	"context"
	"os"
	"path/filepath"

	"github.com/6rian/dotfiles/installer/internal/result"
	"github.com/6rian/dotfiles/installer/internal/runner"
)

// Env is what the steps need.
type Env struct {
	Repo      string
	Home      string
	StateHome string // $XDG_STATE_HOME, or ~/.local/state
	DataHome  string // $XDG_DATA_HOME, or ~/.local/share
	DryRun    bool
	Upgrade   bool // Homebrew: also upgrade outdated Brewfile entries
	Run       runner.Runner
}

// Step is one named step.
type Step struct {
	Name string
	Do   func(ctx context.Context, env Env) result.Result
}

func ok(name, detail string) result.Result {
	return result.Result{Name: name, Status: result.OK, Detail: detail}
}

func failed(name, detail string) result.Result {
	return result.Result{Name: name, Status: result.Failed, Detail: detail}
}

// writeLog saves a command's output where the user can read it after a
// failure.
func writeLog(path string, out []byte) {
	_ = os.MkdirAll(filepath.Dir(path), 0o755)
	_ = os.WriteFile(path, out, 0o644)
}

// tilde shortens a path under home for display.
func tilde(home, path string) string {
	if rel, err := filepath.Rel(home, path); err == nil && !filepath.IsAbs(rel) && rel != ".." && (len(rel) < 3 || rel[:3] != "../") {
		return "~/" + rel
	}
	return path
}
