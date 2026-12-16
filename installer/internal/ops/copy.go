package ops

import (
	"bytes"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/6rian/dotfiles/installer/internal/result"
)

// Copy copies src to dest, one way. This is for files an app rewrites in
// place: Claude Code reorders ~/.claude/settings.json just by running, and
// if that file were a symlink into this repo the rewrite would land in the
// working tree and block the next pull. A copy re-applies the repo's
// version on every run instead, so no drift builds up to conflict with git.
//
// A directory src is copied file by file. Files in dest that aren't in src
// are left alone.
func Copy(env Env, src, dest string) []result.Result {
	s := env.src(src)
	fi, err := os.Stat(s)
	if err != nil {
		return one(failed(dest, fmt.Errorf("source %s is missing from the repo", src)))
	}
	if fi.IsDir() {
		return copyDir(env, src, dest)
	}
	return one(copyFile(env, src, dest, false))
}

// copyDir copies a directory's files. A dest that's still a symlink from
// the old `link` layout points back into this repo, so copying into it
// would write into the working tree: it's replaced with a real directory
// first.
func copyDir(env Env, src, dest string) []result.Result {
	var out []result.Result
	d := env.dest(dest)
	fresh := !exists(d) // in a dry run, nothing inside exists yet either

	if link, current := isSymlink(d); link {
		if err := env.do(func() error { return os.Remove(d) }); err != nil {
			return append(out, failed(dest, err))
		}
		fresh = true
		out = append(out, result.Result{Name: dest, Status: result.Relinked,
			Detail: fmt.Sprintf("was a symlink -> %s, now a real directory", current)})
	}
	if err := env.do(func() error { return os.MkdirAll(d, 0o755) }); err != nil {
		return append(out, failed(dest, err))
	}

	root := env.src(src)
	err := filepath.WalkDir(root, func(path string, de fs.DirEntry, err error) error {
		if err != nil || de.IsDir() {
			return err
		}
		rel, _ := filepath.Rel(root, path)
		r := copyFile(env, filepath.Join(src, rel), filepath.Join(dest, rel), fresh)
		out = append(out, r)
		if r.Status == result.Failed {
			return fs.SkipAll
		}
		return nil
	})
	if err != nil {
		out = append(out, failed(dest, err))
	}
	return out
}

// copyFile copies one file. assumeMissing is for dry runs, where dest's
// directory would have been created fresh.
func copyFile(env Env, src, dest string, assumeMissing bool) result.Result {
	s, d := env.src(src), env.dest(dest)
	data, err := os.ReadFile(s)
	if err != nil {
		return failed(dest, err)
	}
	fi, err := os.Stat(s)
	if err != nil {
		return failed(dest, err)
	}
	if err := env.ensureParent(d); err != nil {
		return failed(dest, err)
	}

	if link, current := isSymlink(d); link && !assumeMissing {
		if err := env.do(func() error { return replaceFile(d, data, fi.Mode().Perm()) }); err != nil {
			return failed(dest, err)
		}
		return result.Result{Name: dest, Status: result.Migrated, Detail: "was a symlink -> " + current}
	}

	status, detail := result.Created, "copied"
	if !assumeMissing && exists(d) {
		if current, err := os.ReadFile(d); err == nil && bytes.Equal(current, data) {
			return ok(dest, "")
		}
		status, detail = result.Updated, "replaced with the repo's version"
	}
	if err := env.do(func() error { return replaceFile(d, data, fi.Mode().Perm()) }); err != nil {
		return failed(dest, err)
	}
	return result.Result{Name: dest, Status: status, Detail: detail}
}

// replaceFile writes data to path through a temporary file and a rename, so
// an interrupted run never leaves a half-written file. Whatever was at path
// (including a symlink) is replaced, not written through.
func replaceFile(path string, data []byte, perm os.FileMode) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), "."+filepath.Base(path)+".*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name()) // no-op after a successful rename
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Chmod(tmp.Name(), perm); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}
