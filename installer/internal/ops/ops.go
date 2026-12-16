// Package ops puts manifest entries in place, one function per kind.
//
// Every op is idempotent: run twice, the second run reports OK for every
// entry. Ops also heal what an older repo layout left behind (a symlink
// pointing at a moved source, a symlink where a real directory now
// belongs), but they only ever touch the destination they're given; they
// never scan $HOME.
//
// In a dry run, ops report what they would do and change nothing.
package ops

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"github.com/6rian/dotfiles/installer/internal/jsonmerge"
	"github.com/6rian/dotfiles/installer/internal/manifest"
	"github.com/6rian/dotfiles/installer/internal/result"
)

// Decider asks which local changes to a copy-guarded file to keep, and
// returns the kept ones. It returns ErrNoTerminal when nobody can be asked.
type Decider func(dest string, changes []jsonmerge.Change) ([]jsonmerge.Change, error)

// ErrNoTerminal means a decision was needed but there's no terminal to ask on.
var ErrNoTerminal = errors.New("no terminal to ask on")

// Env is what every op needs.
type Env struct {
	Repo      string // repo root
	Home      string // target home directory
	DryRun    bool
	Overwrite bool    // copy-guarded: replace without comparing
	Decide    Decider // copy-guarded: nil acts like ErrNoTerminal
}

func (e Env) src(rel string) string  { return filepath.Join(e.Repo, rel) }
func (e Env) dest(rel string) string { return filepath.Join(e.Home, rel) }

// Apply puts one entry in place. Most kinds give one result; a copy of a
// directory gives one per file (plus one if a stale symlink was removed).
func Apply(env Env, e manifest.Entry) []result.Result {
	switch e.Kind {
	case manifest.Link:
		return one(Link(env, e.Src, e.Dest))
	case manifest.Dir:
		return one(RealDir(env, e.Dest))
	case manifest.Copy:
		return Copy(env, e.Src, e.Dest)
	case manifest.CopyGuarded:
		return CopyGuarded(env, e.Src, e.Dest)
	case manifest.Seed:
		return one(Seed(env, e.Src, e.Dest))
	case manifest.ReposCompat:
		return one(ReposCompat(env, e.Dest))
	}
	return one(failed(e.Dest, fmt.Errorf("unknown kind %q", e.Kind)))
}

func one(r result.Result) []result.Result { return []result.Result{r} }

func ok(name, detail string) result.Result {
	return result.Result{Name: name, Status: result.OK, Detail: detail}
}

func failed(name string, err error) result.Result {
	return result.Result{Name: name, Status: result.Failed, Detail: err.Error()}
}

// do runs fn unless this is a dry run.
func (e Env) do(fn func() error) error {
	if e.DryRun {
		return nil
	}
	return fn()
}

// ensureParent creates dest's parent directory.
func (e Env) ensureParent(dest string) error {
	return e.do(func() error { return os.MkdirAll(filepath.Dir(dest), 0o755) })
}

// isSymlink reports whether path is a symlink, and where it points.
func isSymlink(path string) (bool, string) {
	fi, err := os.Lstat(path)
	if err != nil || fi.Mode()&os.ModeSymlink == 0 {
		return false, ""
	}
	target, _ := os.Readlink(path)
	return true, target
}

// exists reports whether anything (even a dangling symlink) is at path.
func exists(path string) bool {
	_, err := os.Lstat(path)
	return err == nil
}

func isDir(path string) bool {
	fi, err := os.Stat(path)
	return err == nil && fi.IsDir()
}
