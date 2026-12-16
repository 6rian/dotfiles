package ops

import (
	"bytes"
	"errors"
	"fmt"
	"os"

	"github.com/6rian/dotfiles/installer/internal/jsonmerge"
	"github.com/6rian/dotfiles/installer/internal/jsonv"
	"github.com/6rian/dotfiles/installer/internal/result"
)

// CopyGuarded is Copy for a JSON file whose live version may hold local
// changes worth keeping (e.g. work-only plugins enabled on one machine).
//
// The repo's version is always the base. The live file is compared with it
// by jsonmerge's rules; if they differ only in key order or formatting,
// nothing is done. Otherwise env.Decide picks which changes to keep, and
// the repo's version is written with those applied on top. With nobody to
// ask, the changes are listed and the run fails without writing anything.
// env.Overwrite skips all of this and copies the repo's version.
func CopyGuarded(env Env, src, dest string) []result.Result {
	s, d := env.src(src), env.dest(dest)
	if env.Overwrite || !exists(d) {
		return Copy(env, src, dest)
	}
	if link, _ := isSymlink(d); link {
		return Copy(env, src, dest)
	}
	repoData, err := os.ReadFile(s)
	if err != nil {
		return one(failed(dest, fmt.Errorf("source %s is missing from the repo", src)))
	}
	liveData, err := os.ReadFile(d)
	if err != nil {
		return one(failed(dest, err))
	}
	if bytes.Equal(repoData, liveData) {
		return one(ok(dest, ""))
	}

	repo, err := jsonv.Parse(repoData)
	if err != nil {
		return one(failed(dest, fmt.Errorf("the repo's %s isn't valid JSON: %w", src, err)))
	}
	live, err := jsonv.Parse(liveData)
	if err != nil {
		return one(failed(dest, fmt.Errorf("isn't valid JSON (%v) -- fix it, or pass -o/--overwrite to replace it", err)))
	}

	changes := jsonmerge.Diff(repo, live)
	if len(changes) == 0 {
		return one(ok(dest, "differs only in key order or formatting"))
	}
	lines := make([]string, len(changes))
	for i, c := range changes {
		lines[i] = c.Summary()
	}

	if env.DryRun {
		return one(result.Result{Name: dest, Status: result.Updated,
			Detail: fmt.Sprintf("would ask which of %d local changes to keep", len(changes)), Lines: lines})
	}

	decide := env.Decide
	if decide == nil {
		decide = func(string, []jsonmerge.Change) ([]jsonmerge.Change, error) { return nil, ErrNoTerminal }
	}
	kept, err := decide(dest, changes)
	if errors.Is(err, ErrNoTerminal) {
		return one(result.Result{Name: dest, Status: result.Failed,
			Detail: fmt.Sprintf("has local changes not in the repo's %s -- run install.sh in a terminal to choose which to keep, or pass -o/--overwrite to replace it", src),
			Lines:  lines})
	}
	if err != nil {
		return one(failed(dest, err))
	}

	merged := jsonmerge.Apply(repo, kept)
	if jsonmerge.Same(merged, live) {
		return one(ok(dest, fmt.Sprintf("kept all %d local changes", len(changes))))
	}
	fi, _ := os.Stat(d)
	if err := replaceFile(d, jsonv.Marshal(merged), fi.Mode().Perm()); err != nil {
		return one(failed(dest, err))
	}
	return one(result.Result{Name: dest, Status: result.Updated,
		Detail: fmt.Sprintf("repo's %s + %d of %d local changes kept", src, len(kept), len(changes))})
}
