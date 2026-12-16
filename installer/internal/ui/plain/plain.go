// Package plain prints a run as one line per result, for Ansible, the
// NixOS login service, and anything else without a terminal. The format
// matches the old install.sh: `[tag] dest (detail)` lines and a final
// `changed=N unchanged=M` line, which Ansible's changed_when and the NixOS
// bootstrap service parse.
package plain

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/6rian/dotfiles/installer/internal/engine"
	"github.com/6rian/dotfiles/installer/internal/jsonmerge"
	"github.com/6rian/dotfiles/installer/internal/ops"
	"github.com/6rian/dotfiles/installer/internal/result"
)

// Reporter writes results to W as they finish.
type Reporter struct{ W io.Writer }

func (Reporter) Start(int, int) {}

func (p Reporter) Finish(_, _ int, rs []result.Result) {
	for _, r := range rs {
		Line(p.W, r)
	}
}

// Line writes one result.
func Line(w io.Writer, r result.Result) {
	line := fmt.Sprintf("[%s] %s", r.Status.Tag(), r.Name)
	if r.Detail != "" {
		line += " (" + r.Detail + ")"
	}
	fmt.Fprintln(w, line)
	for _, l := range r.Lines {
		fmt.Fprintln(w, "  "+l)
	}
}

// Header writes what kind of run this is, if it's not a normal one.
func Header(w io.Writer, dryRun, overwrite bool) {
	if dryRun {
		fmt.Fprintln(w, "[dry-run] nothing will be changed")
	}
	if overwrite {
		fmt.Fprintln(w, "[overwrite] copy-guarded files are replaced without asking")
	}
}

// Footer writes the summary line (always last).
func Footer(w io.Writer, sum engine.Summary) {
	if errors.Is(sum.Err, engine.ErrAborted) {
		fmt.Fprintln(w, "[error] aborted")
	}
	fmt.Fprintf(w, "changed=%d unchanged=%d\n", sum.Changed, sum.Unchanged)
}

// Decider asks about each change on in/out with a Y/n prompt (default:
// keep). It's for --plain runs in a terminal.
func Decider(in io.Reader, out io.Writer) ops.Decider {
	scanner := bufio.NewScanner(in)
	return func(dest string, changes []jsonmerge.Change) ([]jsonmerge.Change, error) {
		fmt.Fprintf(out, "%s has local changes not in the repo:\n", dest)
		var kept []jsonmerge.Change
		for _, c := range changes {
			fmt.Fprintf(out, "  %s\n    Keep this change? [Y/n] ", c.Summary())
			answer := ""
			if scanner.Scan() {
				answer = strings.ToLower(strings.TrimSpace(scanner.Text()))
			} else if err := scanner.Err(); err != nil {
				return nil, err
			} else {
				return nil, engine.ErrAborted // stdin closed mid-prompt
			}
			if answer != "n" && answer != "no" {
				kept = append(kept, c)
			}
		}
		return kept, nil
	}
}
