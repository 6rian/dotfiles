package steps

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/6rian/dotfiles/installer/internal/result"
)

// NvimPlugins puts every lazy.nvim plugin on the commit nvim/lazy-lock.json
// pins, so all machines run the same plugin versions. Plugins are updated
// on one machine (`:Lazy update`) and the lockfile committed; everywhere
// else, pulling and re-running the installer catches up (nvim/README.md,
// "Plugin updates"). Skipped without a lockfile: `Lazy restore` would then
// move every plugin to its latest commit.
//
// Trap: when nvim starts and lazy installs a missing plugin (a new machine,
// or a pull that added one), lazy rewrites the whole lockfile with the
// commits currently installed *before* `Lazy! restore` runs, so the restore
// then has nothing to do. So the lockfile is saved first; if lazy rewrote
// it, it's put back and the restore runs again (the plugin is installed by
// then). The result is checked against the lockfile itself.
var NvimPlugins = Step{Name: "nvim plugins", Do: nvimPlugins}

func nvimPlugins(ctx context.Context, env Env) result.Result {
	const name = "nvim plugins"
	if _, err := env.Run.LookPath("nvim"); err != nil {
		return result.Result{Name: name, Status: result.Skipped, Detail: "nvim not installed"}
	}
	lockfile := filepath.Join(env.Repo, "nvim", "lazy-lock.json")
	saved, err := os.ReadFile(lockfile)
	if err != nil {
		return result.Result{Name: name, Status: result.Skipped, Detail: "no nvim/lazy-lock.json"}
	}
	pins, err := parseLock(saved)
	if err != nil {
		return failed(name, "can't read nvim/lazy-lock.json: "+err.Error())
	}
	lazyDir := filepath.Join(env.DataHome, "nvim", "lazy")
	logPath := filepath.Join(env.StateHome, "dotfiles-lazy-restore.log")
	before := pluginRevs(ctx, env, lazyDir)

	if env.DryRun {
		off := mismatches(pins, before)
		if len(off) == 0 {
			return ok(name, "match nvim/lazy-lock.json")
		}
		return result.Result{Name: name, Status: result.Updated,
			Detail: fmt.Sprintf("would restore %d to nvim/lazy-lock.json", len(off)), Lines: off}
	}

	restore := func() error {
		out, err := env.Run.Run(ctx, env.Home, "nvim", "--headless", "+Lazy! restore", "+qa")
		writeLog(logPath, out)
		return err
	}
	rewritten := func() bool {
		now, err := os.ReadFile(lockfile)
		return err != nil || string(now) != string(saved)
	}
	putBack := func() { _ = os.WriteFile(lockfile, saved, 0o644) }

	if err := restore(); err != nil {
		putBack()
		return failed(name, "Lazy restore failed, see "+tilde(env.Home, logPath))
	}
	if rewritten() {
		putBack()
		if err := restore(); err != nil {
			putBack()
			return failed(name, "Lazy restore failed, see "+tilde(env.Home, logPath))
		}
	}
	if rewritten() {
		putBack()
	}

	after := pluginRevs(ctx, env, lazyDir)
	if off := mismatches(pins, after); len(off) > 0 {
		return result.Result{Name: name, Status: result.Failed,
			Detail: "not on nvim/lazy-lock.json's commits (see " + tilde(env.Home, logPath) + ")", Lines: off}
	}
	var moved []string
	for p, sha := range after {
		if before[p] != sha {
			moved = append(moved, p)
		}
	}
	if len(moved) == 0 {
		return ok(name, "match nvim/lazy-lock.json")
	}
	sort.Strings(moved)
	return result.Result{Name: name, Status: result.Updated,
		Detail: fmt.Sprintf("restored %d to nvim/lazy-lock.json", len(moved)), Lines: moved}
}

// parseLock reads lazy-lock.json: {"plugin": {"branch": ..., "commit": ...}}.
func parseLock(data []byte) (map[string]string, error) {
	var lock map[string]struct {
		Commit string `json:"commit"`
	}
	if err := json.Unmarshal(data, &lock); err != nil {
		return nil, err
	}
	pins := map[string]string{}
	for name, p := range lock {
		if p.Commit != "" {
			pins[name] = p.Commit
		}
	}
	return pins, nil
}

// pluginRevs is the checked-out commit of each plugin under lazyDir.
func pluginRevs(ctx context.Context, env Env, lazyDir string) map[string]string {
	revs := map[string]string{}
	entries, _ := os.ReadDir(lazyDir)
	for _, e := range entries {
		dir := filepath.Join(lazyDir, e.Name())
		if _, err := os.Stat(filepath.Join(dir, ".git")); err != nil {
			continue
		}
		out, err := env.Run.Run(ctx, dir, "git", "-C", dir, "rev-parse", "HEAD")
		if err == nil {
			revs[e.Name()] = strings.TrimSpace(string(out))
		}
	}
	return revs
}

// mismatches lists pinned plugins not on their pinned commit, sorted, as
// "name (have abc1234, want def5678)".
func mismatches(pins, revs map[string]string) []string {
	var off []string
	for name, want := range pins {
		have, ok := revs[name]
		switch {
		case !ok:
			off = append(off, name+" (not installed)")
		case have != want:
			off = append(off, fmt.Sprintf("%s (have %s, want %s)", name, short(have), short(want)))
		}
	}
	sort.Strings(off)
	return off
}

func short(sha string) string {
	if len(sha) > 7 {
		return sha[:7]
	}
	return sha
}
