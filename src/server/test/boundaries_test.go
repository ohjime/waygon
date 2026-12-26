package server_test

import (
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path"
	"strconv"
	"strings"
	"testing"
)

// Each features/<name> is independent, including all its nested packages.
func boundary(dir string) string {
	top, rest, _ := strings.Cut(dir, "/")
	switch top {
	case "app", "core", "examples":
		return top
	case "features":
		if name, _, _ := strings.Cut(rest, "/"); name != "" && name != "examples" {
			return "features/" + name
		}
	}
	return ""
}

func allowedImport(dir, target string) bool {
	to := boundary(target)
	if to == "" {
		return false
	}
	if dir == "." {
		return to == "app"
	}
	from := boundary(dir)
	return from != "" && (from == "app" || from == to || to == "core")
}

func TestSourceBoundaries(t *testing.T) {
	const module = "github.com/ohjime/waygon/src/server/"
	src := os.DirFS("../src")
	for _, name := range []string{"app", "core", "features", "examples", "main.go"} {
		if info, err := fs.Stat(src, name); err != nil || info.IsDir() != (name != "main.go") {
			t.Errorf("expected src/%s", name)
		}
	}
	files := token.NewFileSet()
	err := fs.WalkDir(src, ".", func(file string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		dir := path.Dir(file)
		if entry.Type()&fs.ModeSymlink != 0 {
			t.Errorf("src/%s: source links can hide dependencies", file)
			return nil
		}
		if entry.IsDir() {
			if file != "." && file != "features" && boundary(file) == "" {
				t.Errorf("src/%s: place features under src/features/", file)
				return fs.SkipDir
			}
			return nil
		}
		if entry.Name() == ".DS_Store" {
			return nil
		}
		if file != "main.go" && (dir == "." || dir == "features") {
			t.Errorf("src/%s: place this file in app, core, examples or its own feature folder", file)
		}
		if !strings.HasSuffix(file, ".go") {
			return nil
		}
		data, err := fs.ReadFile(src, file)
		if err != nil {
			return err
		}
		parsed, err := parser.ParseFile(files, "src/"+file, data, parser.ImportsOnly)
		if err != nil {
			return err
		}
		for _, imp := range parsed.Imports {
			name, err := strconv.Unquote(imp.Path.Value)
			if err != nil {
				return err
			}
			local, ok := strings.CutPrefix(name, module)
			if !ok {
				continue
			}
			target, inSource := strings.CutPrefix(local, "src/")
			if !inSource || !allowedImport(dir, target) {
				t.Errorf("%s: cannot import %s. Connect features in app/", files.Position(imp.Pos()), local)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestImportRules(t *testing.T) {
	for _, tc := range []struct {
		from, to string
		want     bool
	}{
		{".", "app", true}, {".", "core", false}, {".", "features/auth", false},
		{"app", "core", true}, {"app", "features/auth", true}, {"app", "features", false},
		{"core", "core/db", true}, {"core", "features/auth", false}, {"core", "app", false},
		{"features/auth", "core/db", true}, {"features/auth/ui", "features/auth/data", true},
		{"app", "examples", true}, {"examples", "core", true}, {"examples", "features/auth", false},
		{"features/auth", "examples", false}, {"core", "examples", false}, {"app", "features/examples", false},
		{"features/home", "features/auth", false}, {"features/auth", "app", false},
	} {
		if allowedImport(tc.from, tc.to) != tc.want {
			t.Errorf("%s -> %s: expected allowed=%t", tc.from, tc.to, tc.want)
		}
	}
}
