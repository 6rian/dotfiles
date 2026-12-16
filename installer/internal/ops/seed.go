package ops

import (
	"fmt"
	"os"

	"github.com/6rian/dotfiles/installer/internal/result"
)

// Seed creates dest from a template only if dest doesn't exist. It's for
// per-machine files this repo must never track (e.g. ~/.config/sesh/
// local.toml, which can name work repos) but that something else fails
// without (sesh errors on a missing import). An existing dest is never
// compared or overwritten.
func Seed(env Env, src, dest string) result.Result {
	s, d := env.src(src), env.dest(dest)
	if exists(d) {
		return ok(dest, "")
	}
	data, err := os.ReadFile(s)
	if err != nil {
		return failed(dest, fmt.Errorf("template %s is missing from the repo", src))
	}
	fi, _ := os.Stat(s)
	if err := env.ensureParent(d); err != nil {
		return failed(dest, err)
	}
	if err := env.do(func() error { return replaceFile(d, data, fi.Mode().Perm()) }); err != nil {
		return failed(dest, err)
	}
	return result.Result{Name: dest, Status: result.Seeded, Detail: "from " + src}
}
