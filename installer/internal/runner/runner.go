// Package runner runs external commands (git, nvim, brew, theme/switch.sh)
// behind an interface, so steps can be tested with a fake.
package runner

import (
	"bytes"
	"context"
	"os/exec"
)

// Runner runs commands.
type Runner interface {
	// Run runs name with args in dir and returns its combined output.
	Run(ctx context.Context, dir, name string, args ...string) ([]byte, error)
	// LookPath finds name on PATH.
	LookPath(name string) (string, error)
}

// Exec runs real commands with no stdin. With Detach, each command also
// runs in its own session, without a controlling terminal: anything that
// would prompt on /dev/tty (sudo, an ssh passphrase) fails instead of
// writing over the TUI and waiting for input that never comes.
type Exec struct {
	Detach bool
}

func (e Exec) Run(ctx context.Context, dir, name string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Dir = dir
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = &out
	if e.Detach {
		detach(cmd)
	}
	err := cmd.Run()
	return out.Bytes(), err
}

func (Exec) LookPath(name string) (string, error) { return exec.LookPath(name) }
