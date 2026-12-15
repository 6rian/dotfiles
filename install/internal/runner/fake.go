package runner

import (
	"context"
	"errors"
	"strings"
	"sync"
)

// Fake is a Runner for tests. Handlers are keyed by the command line
// (name and args joined by spaces); a key may end in "*" to match a prefix.
// Calls records every command line run.
type Fake struct {
	mu       sync.Mutex
	Handlers map[string]func(dir string) ([]byte, error)
	Paths    map[string]string // for LookPath
	Calls    []string
}

func (f *Fake) Run(_ context.Context, dir, name string, args ...string) ([]byte, error) {
	line := strings.Join(append([]string{name}, args...), " ")
	f.mu.Lock()
	f.Calls = append(f.Calls, line)
	f.mu.Unlock()
	if h, ok := f.Handlers[line]; ok {
		return h(dir)
	}
	for k, h := range f.Handlers {
		if strings.HasSuffix(k, "*") && strings.HasPrefix(line, strings.TrimSuffix(k, "*")) {
			return h(dir)
		}
	}
	return nil, errors.New("fake: unexpected command: " + line)
}

func (f *Fake) LookPath(name string) (string, error) {
	if p, ok := f.Paths[name]; ok {
		return p, nil
	}
	return "", errors.New("not found")
}

// Out is a handler that prints s and succeeds.
func Out(s string) func(string) ([]byte, error) {
	return func(string) ([]byte, error) { return []byte(s), nil }
}

// Fail is a handler that prints s and fails.
func Fail(s string) func(string) ([]byte, error) {
	return func(string) ([]byte, error) { return []byte(s), errors.New("exit status 1") }
}
