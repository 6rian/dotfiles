package ops

import (
	"fmt"
	"os"

	"github.com/6rian/dotfiles/installer/internal/result"
)

// RealDir makes dest a real directory. These are places that hold both
// managed and unmanaged files (e.g. ~/.config/tmux, ~/.claude), so a
// symlink left there by an older layout, when the whole directory was
// linked, is replaced with a real directory.
func RealDir(env Env, dest string) result.Result {
	d := env.dest(dest)

	if link, current := isSymlink(d); link {
		err := env.do(func() error {
			if err := os.Remove(d); err != nil {
				return err
			}
			return os.MkdirAll(d, 0o755)
		})
		if err != nil {
			return failed(dest, err)
		}
		return result.Result{Name: dest, Status: result.Relinked,
			Detail: fmt.Sprintf("was a symlink -> %s, now a real directory", current)}
	}

	if isDir(d) {
		return ok(dest, "")
	}
	if exists(d) {
		return failed(dest, fmt.Errorf("exists and is not a directory -- resolve manually"))
	}
	if err := env.do(func() error { return os.MkdirAll(d, 0o755) }); err != nil {
		return failed(dest, err)
	}
	return result.Result{Name: dest, Status: result.Created, Detail: "directory"}
}
