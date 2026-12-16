package steps

import (
	"context"
	"os"
	"path/filepath"
	"strings"

	"github.com/6rian/dotfiles/installer/internal/result"
)

// ThemeVariant runs only on the first install: it points fzf, lazygit, btop
// and Claude Code at the dark tokyonight variant until tmux sees the
// terminal's actual light/dark mode (theme/switch.sh). Later runs leave the
// current variant alone.
var ThemeVariant = Step{Name: "theme variant", Do: themeVariant}

func themeVariant(ctx context.Context, env Env) result.Result {
	const name = "theme variant"
	state := filepath.Join(env.StateHome, "tokyonight", "variant")
	if b, err := os.ReadFile(state); err == nil {
		return ok(name, strings.TrimSpace(string(b)))
	}
	if !env.DryRun {
		out, err := env.Run.Run(ctx, env.Repo, filepath.Join(env.Repo, "theme", "switch.sh"), "--init")
		if err != nil {
			return failed(name, "theme/switch.sh --init failed: "+strings.TrimSpace(string(out)))
		}
	}
	return result.Result{Name: name, Status: result.Created, Detail: "dark (first run)"}
}
