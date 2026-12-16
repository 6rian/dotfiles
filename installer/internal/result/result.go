// Package result is the outcome of putting one thing in place, shared by
// every kind of step so the UIs can show them all the same way.
package result

// Status is what happened (or, in a dry run, what would happen).
type Status int

const (
	OK       Status = iota // already right; nothing done
	Created                // made from nothing
	Relinked               // a symlink pointed somewhere else; fixed
	Replaced               // a real file or directory was in the way; replaced
	Migrated               // a symlink from the old layout became a copy
	Seeded                 // a per-machine file was created from its template
	Updated                // existing content was brought in line with the repo
	Skipped                // not applicable on this host
	Failed                 // stopped the run
)

// Tag is the label in plain output. The tags match the old install.sh, so
// anything reading its log keeps working.
func (s Status) Tag() string {
	switch s {
	case OK:
		return "ok"
	case Created, Updated:
		return "changed"
	case Relinked:
		return "removed-stale"
	case Replaced:
		return "replaced-non-symlink"
	case Migrated:
		return "migrated-from-symlink"
	case Seeded:
		return "seeded"
	case Skipped:
		return "skip"
	default:
		return "error"
	}
}

// Verb is the word the TUI shows for the status.
func (s Status) Verb() string {
	switch s {
	case OK:
		return "ok"
	case Created:
		return "created"
	case Relinked:
		return "relinked"
	case Replaced:
		return "replaced"
	case Migrated:
		return "migrated"
	case Seeded:
		return "seeded"
	case Updated:
		return "updated"
	case Skipped:
		return "skipped"
	default:
		return "error"
	}
}

// Changed reports whether the status counts toward `changed=`.
func (s Status) Changed() bool { return s != OK && s != Skipped && s != Failed }

// Result is one outcome.
type Result struct {
	Name   string   // what it's about: a $HOME-relative dest, or a step name
	Status Status   // what happened
	Detail string   // short note shown after the name, e.g. "was -> /old/path"
	Lines  []string // longer detail shown under it, one item per line
}

// Tally counts results the way the summary line does.
type Tally struct {
	Changed, Unchanged, Skipped, Failed int
}

// Add counts r.
func (t *Tally) Add(r Result) {
	switch {
	case r.Status == Failed:
		t.Failed++
	case r.Status == Skipped:
		t.Skipped++
	case r.Status.Changed():
		t.Changed++
	default:
		t.Unchanged++
	}
}
