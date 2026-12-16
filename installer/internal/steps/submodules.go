package steps

import (
	"context"
	"strings"

	"github.com/6rian/dotfiles/installer/internal/result"
)

// Submodules initializes any git submodule that isn't yet (e.g. tmux
// plugins after a fresh clone without --recurse-submodules).
var Submodules = Step{Name: "git submodules", Do: submodules}

func submodules(ctx context.Context, env Env) result.Result {
	const name = "git submodules"
	out, err := env.Run.Run(ctx, env.Repo, "git", "-C", env.Repo, "submodule", "status")
	if err != nil {
		return failed(name, "git submodule status failed: "+strings.TrimSpace(string(out)))
	}
	status := strings.TrimSpace(string(out))
	if status == "" {
		return result.Result{Name: name, Status: result.Skipped, Detail: "none in this repo"}
	}
	var missing []string
	for _, line := range strings.Split(status, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "-") {
			if f := strings.Fields(line); len(f) > 1 {
				missing = append(missing, f[1])
			}
		}
	}
	if len(missing) == 0 {
		return ok(name, "")
	}
	if !env.DryRun {
		out, err := env.Run.Run(ctx, env.Repo, "git", "-C", env.Repo, "submodule", "update", "--init", "--recursive")
		if err != nil {
			return failed(name, "git submodule update failed: "+strings.TrimSpace(string(out)))
		}
	}
	return result.Result{Name: name, Status: result.Created, Detail: "initialized " + strings.Join(missing, ", ")}
}
