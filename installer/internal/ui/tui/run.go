package tui

import (
	"context"
	"fmt"

	tea "github.com/charmbracelet/bubbletea"

	"github.com/6rian/dotfiles/installer/internal/engine"
	"github.com/6rian/dotfiles/installer/internal/jsonmerge"
	"github.com/6rian/dotfiles/installer/internal/result"
)

// Run builds the plan from cfg and runs it with the TUI. cfg.Decide is set
// to the checklist.
func Run(ctx context.Context, cfg engine.Config, info Info) (engine.Summary, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	var p *tea.Program
	cfg.Decide = func(dest string, changes []jsonmerge.Change) ([]jsonmerge.Change, error) {
		reply := make(chan decision, 1)
		p.Send(promptMsg{dest: dest, changes: changes, reply: reply})
		select {
		case d := <-reply:
			return d.kept, d.err
		case <-ctx.Done():
			return nil, engine.ErrAborted
		}
	}
	plan := engine.Plan(cfg)
	p = tea.NewProgram(newModel(info, plan, cancel))

	sums := make(chan engine.Summary, 1)
	go func() {
		sum := engine.Run(ctx, plan, reporter{p})
		sums <- sum
		p.Send(doneMsg{sum: sum})
	}()

	if _, err := p.Run(); err != nil {
		return engine.Summary{}, fmt.Errorf("tui: %w", err)
	}
	cancel() // a second Ctrl-C quits the UI before the engine finishes
	return <-sums, nil
}

type reporter struct{ p *tea.Program }

func (r reporter) Start(s, i int) { r.p.Send(startMsg{s, i}) }
func (r reporter) Finish(s, i int, rs []result.Result) {
	r.p.Send(finishMsg{s, i, rs})
}
