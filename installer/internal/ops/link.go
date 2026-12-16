package ops

import (
	"fmt"
	"os"

	"github.com/6rian/dotfiles/installer/internal/result"
)

// Link makes dest a symlink to src. A symlink pointing anywhere else is
// relinked; a real file or directory in the way is replaced.
func Link(env Env, src, dest string) result.Result {
	s, d := env.src(src), env.dest(dest)
	if !exists(s) {
		return failed(dest, fmt.Errorf("source %s is missing from the repo", src))
	}
	if err := env.ensureParent(d); err != nil {
		return failed(dest, err)
	}

	if link, current := isSymlink(d); link {
		if current == s {
			return ok(dest, "")
		}
		err := env.do(func() error {
			if err := os.Remove(d); err != nil {
				return err
			}
			return os.Symlink(s, d)
		})
		if err != nil {
			return failed(dest, err)
		}
		return result.Result{Name: dest, Status: result.Relinked, Detail: "was -> " + current}
	}

	if exists(d) {
		err := env.do(func() error {
			if err := os.RemoveAll(d); err != nil {
				return err
			}
			return os.Symlink(s, d)
		})
		if err != nil {
			return failed(dest, err)
		}
		return result.Result{Name: dest, Status: result.Replaced, Detail: "a real file or directory was in the way"}
	}

	if err := env.do(func() error { return os.Symlink(s, d) }); err != nil {
		return failed(dest, err)
	}
	return result.Result{Name: dest, Status: result.Created, Detail: "-> " + src}
}
