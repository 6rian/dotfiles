// Package engine runs the install: it builds the ordered list of sections
// (bootstrap steps, the manifest's groups, post-install steps) and runs
// them, telling a Reporter about progress. It has no UI code; the TUI and
// the plain renderer are both Reporters.
package engine

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/6rian/dotfiles/installer/internal/manifest"
	"github.com/6rian/dotfiles/installer/internal/ops"
	"github.com/6rian/dotfiles/installer/internal/result"
	"github.com/6rian/dotfiles/installer/internal/runner"
	"github.com/6rian/dotfiles/installer/internal/steps"
)

// Config is everything a run needs.
type Config struct {
	Repo, Home          string
	StateHome, DataHome string
	DryRun              bool
	Overwrite           bool // -o: replace copy-guarded files without asking
	Mac                 bool // --mac: install what the Brewfile lists that's missing
	Upgrade             bool // --upgrade: with Mac, also upgrade outdated entries
	Manifest            manifest.Manifest
	Runner              runner.Runner
	Decide              ops.Decider
}

// Item is one thing to put in place: a manifest entry or a step.
type Item struct {
	Label string
	// KeepGoing: a failure here is reported and fails the run, but the
	// items after it still run.
	KeepGoing bool
	run       func(ctx context.Context) []result.Result
}

// Section is a titled list of items.
type Section struct {
	Name  string
	Items []Item
}

// Reporter hears about progress. Calls come from the goroutine running Run,
// in order.
type Reporter interface {
	Start(section, item int)
	Finish(section, item int, results []result.Result)
}

// Summary is the outcome of a run.
type Summary struct {
	result.Tally
	Elapsed time.Duration
	Err     error // nil, ErrAborted, or what failed
}

// ErrAborted means the run was cancelled (Ctrl-C) between steps.
var ErrAborted = errors.New("aborted")

// Plan lists the sections a run of cfg will go through, in order.
func Plan(cfg Config) []Section {
	senv := steps.Env{Repo: cfg.Repo, Home: cfg.Home, StateHome: cfg.StateHome,
		DataHome: cfg.DataHome, DryRun: cfg.DryRun, Upgrade: cfg.Upgrade, Run: cfg.Runner}
	step := func(s steps.Step) Item {
		return Item{Label: s.Name, run: func(ctx context.Context) []result.Result {
			return []result.Result{s.Do(ctx, senv)}
		}}
	}

	plan := []Section{{Name: "Bootstrap", Items: []Item{step(steps.Submodules)}}}

	oenv := ops.Env{Repo: cfg.Repo, Home: cfg.Home, DryRun: cfg.DryRun,
		Overwrite: cfg.Overwrite, Decide: cfg.Decide}
	for _, g := range cfg.Manifest.Groups {
		sec := Section{Name: g.Name}
		for _, e := range g.Entries {
			sec.Items = append(sec.Items, Item{Label: e.Dest, run: func(context.Context) []result.Result {
				return ops.Apply(oenv, e)
			}})
		}
		plan = append(plan, sec)
	}

	// Homebrew runs after the config files, so a cask that fails to
	// download doesn't leave them unlinked, and before the nvim step, so a
	// Neovim the Brewfile installs is there for it. Its failure doesn't stop
	// the run.
	if cfg.Mac {
		brew := step(steps.Homebrew)
		brew.KeepGoing = true
		plan = append(plan, Section{Name: "Homebrew", Items: []Item{brew}})
	}

	return append(plan, Section{Name: "Post-install", Items: []Item{
		step(steps.ThemeVariant),
		step(steps.NvimPlugins),
	}})
}

// Run goes through the plan in order and stops at the first failure,
// except after an item marked KeepGoing; then Summary.Err is still set.
// Cancelling ctx stops it before the next item.
func Run(ctx context.Context, plan []Section, rep Reporter) Summary {
	start := time.Now()
	var sum Summary
	for si, sec := range plan {
		for ii, item := range sec.Items {
			if ctx.Err() != nil {
				sum.Err = ErrAborted
				sum.Elapsed = time.Since(start)
				return sum
			}
			rep.Start(si, ii)
			rs := item.run(ctx)
			rep.Finish(si, ii, rs)
			failedHere := false
			for _, r := range rs {
				sum.Add(r)
				if r.Status == result.Failed {
					failedHere = true
					if sum.Err == nil {
						sum.Err = fmt.Errorf("%s: %s", r.Name, r.Detail)
					}
				}
			}
			if failedHere && (!item.KeepGoing || ctx.Err() != nil) {
				if ctx.Err() != nil {
					sum.Err = ErrAborted
				}
				sum.Elapsed = time.Since(start)
				return sum
			}
		}
	}
	sum.Elapsed = time.Since(start)
	return sum
}
