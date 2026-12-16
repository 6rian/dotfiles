package ops

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/6rian/dotfiles/installer/internal/result"
)

// ReposCompat puts ~/working/repos in place on hosts that may still have
// a legacy ~/repos that other config hardcodes. If ~/repos is a real
// directory, dest becomes a symlink to it rather than a second, empty repos
// directory; otherwise dest is a plain real directory.
//
// TODO: once nothing refers to ~/repos any more, delete this and use a
// plain `dir` entry for working/repos.
func ReposCompat(env Env, dest string) result.Result {
	d := env.dest(dest)
	legacy := filepath.Join(env.Home, "repos")

	if link, _ := isSymlink(legacy); link || !isDir(legacy) {
		return RealDir(env, dest)
	}

	if link, current := isSymlink(d); link {
		if current == legacy {
			return ok(dest, "-> ~/repos")
		}
		err := env.do(func() error {
			if err := os.Remove(d); err != nil {
				return err
			}
			return os.Symlink(legacy, d)
		})
		if err != nil {
			return failed(dest, err)
		}
		return result.Result{Name: dest, Status: result.Relinked, Detail: "was -> " + current}
	}

	if isDir(d) {
		entries, err := os.ReadDir(d)
		if err != nil {
			return failed(dest, err)
		}
		if len(entries) > 0 {
			return failed(dest, fmt.Errorf("is a non-empty real directory but ~/repos also exists -- resolve manually"))
		}
		err = env.do(func() error {
			if err := os.Remove(d); err != nil {
				return err
			}
			return os.Symlink(legacy, d)
		})
		if err != nil {
			return failed(dest, err)
		}
		return result.Result{Name: dest, Status: result.Replaced, Detail: "empty dir replaced with symlink to ~/repos"}
	}

	if exists(d) {
		return failed(dest, fmt.Errorf("exists and is not a directory or symlink -- resolve manually"))
	}
	if err := env.ensureParent(d); err != nil {
		return failed(dest, err)
	}
	if err := env.do(func() error { return os.Symlink(legacy, d) }); err != nil {
		return failed(dest, err)
	}
	return result.Result{Name: dest, Status: result.Created, Detail: "symlinked to ~/repos"}
}
