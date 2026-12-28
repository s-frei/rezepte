package transfer

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	stdimage "image"
	_ "image/jpeg" // registers the decoder DecodeConfig uses
	"io"
	"maps"
	"path"
	"slices"
	"strings"

	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/wholeword"
)

// folder is one recipe of an import that passed every check.
type folder struct {
	name   string
	file   File
	photos map[string]*zip.File
}

const unexpectedEntry = "unexpected entry; a folder per recipe with recipe.json and .jpg photos is expected"

// createdName is the closing request's file: which recipe each folder of
// collections.json became, and which collections to write.
const createdName = "created.json"

// createdFile is created.json, written by the browser after its
// one-recipe imports.
type createdFile struct {
	// Recipes maps a folder name to the id of the recipe it stands for: the
	// one imported from it, or one that was here already.
	Recipes map[string]string `json:"recipes"`
	// Selected are the slugs of the collections to write.
	Selected []string `json:"selected"`
}

// archiveEntry is one collection of collections.json that passed every
// check.
type archiveEntry struct {
	ArchiveCollection
	// picture is the root file the entry names, nil without one.
	picture *zip.File
	// index is the entry's place in the file, for the answer's location.
	index int
}

// checked is an archive that passed check.
type checked struct {
	folders []folder
	// collections are the ones to write: all of a whole archive's, those
	// created.json selects of a closing request's.
	collections []archiveEntry
	// created is nil for a whole archive.
	created *createdFile
}

// check validates the whole zip without writing anything. Its errors are
// *Error, located by the path inside the zip.
func (s *Service) check(zr *zip.Reader) (checked, error) {
	jsons := map[string]*zip.File{}
	photos := map[string]map[string]*zip.File{}
	root := map[string]*zip.File{}
	var order []string
	folders := map[string]bool{} // the names in order
	seen := map[string]bool{}
	for _, zf := range zr.File {
		name := zf.Name
		// macOS Finder adds __MACOSX/ and dot files when it zips a folder.
		if strings.HasPrefix(name, "__MACOSX/") || strings.HasPrefix(path.Base(name), ".") || strings.HasSuffix(name, "/") {
			continue
		}
		if seen[name] {
			return checked{}, &Error{Location: name, Msg: "appears twice in the file"}
		}
		seen[name] = true
		dir, base, ok := strings.Cut(name, "/")
		if !ok && (name == collectionsName || name == createdName || strings.HasPrefix(name, "collection-") && strings.HasSuffix(name, ".jpg")) {
			// Which pictures belong is known once collections.json is read.
			root[name] = zf
			continue
		}
		if !ok || dir == "" || dir == "." || dir == ".." || strings.Contains(base, "/") || path.Clean(name) != name {
			return checked{}, &Error{Location: name, Msg: unexpectedEntry}
		}
		switch {
		case base == "recipe.json":
			jsons[dir] = zf
		case strings.HasSuffix(base, ".jpg"):
			if photos[dir] == nil {
				photos[dir] = map[string]*zip.File{}
			}
			photos[dir][base] = zf
		default:
			return checked{}, &Error{Location: name, Msg: unexpectedEntry}
		}
		if !folders[dir] {
			folders[dir] = true
			order = append(order, dir)
		}
	}
	var out checked
	if cf, ok := root[createdName]; ok {
		if root[collectionsName] == nil {
			return checked{}, &Error{Location: createdName, Msg: "needs collections.json beside it"}
		}
		if len(order) > 0 {
			return checked{}, &Error{Location: createdName, Msg: "a closing request holds no recipe folder"}
		}
		raw, err := readLimited(cf, maxJSONBytes)
		if err != nil {
			return checked{}, &Error{Location: createdName, Msg: err.Error()}
		}
		out.created = &createdFile{}
		if json.Unmarshal(raw, out.created) != nil {
			return checked{}, &Error{Location: createdName, Msg: "not valid JSON"}
		}
	} else if len(order) == 0 {
		return checked{}, &Error{Msg: "no recipes in this file"}
	}
	for _, dir := range order {
		jf, ok := jsons[dir]
		if !ok {
			return checked{}, &Error{Location: dir + "/recipe.json", Msg: "missing"}
		}
		file, err := s.readFile(dir, jf)
		if err != nil {
			return checked{}, err
		}
		if err := checkPhotos(dir, file, photos[dir]); err != nil {
			return checked{}, err
		}
		out.folders = append(out.folders, folder{name: dir, file: file, photos: photos[dir]})
	}
	if cf, ok := root[collectionsName]; ok {
		cols, err := s.readCollections(cf, root, out.created, func(name string) bool {
			// A whole archive must hold every folder it lists; the closing
			// request resolves them through created.json later.
			return out.created != nil || folders[name]
		})
		if err != nil {
			return checked{}, err
		}
		out.collections = cols
	}
	pictures := map[string]bool{}
	for _, e := range out.collections {
		pictures[e.Picture] = true
	}
	for name := range root {
		// A closing request may carry pictures of entries it does not select.
		if out.created == nil && name != collectionsName && !pictures[name] {
			return checked{}, &Error{Location: name, Msg: unexpectedEntry}
		}
	}
	return out, nil
}

// readHead refuses a file of another format or a version this Rezepte
// does not read.
func readHead(raw []byte, loc, format string, version int) error {
	var head struct {
		Format  string `json:"format"`
		Version any    `json:"version"`
	}
	if err := json.Unmarshal(raw, &head); err != nil {
		return &Error{Location: loc, Msg: "not valid JSON"}
	}
	if head.Format != format {
		return &Error{Location: loc, Msg: fmt.Sprintf("unknown format %q", head.Format)}
	}
	// A missing or non-number version decodes as nil or a non-float64.
	v, ok := head.Version.(float64)
	if !ok || v < 1 {
		return &Error{Location: loc, Msg: fmt.Sprintf("unsupported version %v", head.Version)}
	}
	if v > float64(version) {
		return &Error{Location: loc, Msg: fmt.Sprintf("newer version %v than this Rezepte reads (%d); update Rezepte", v, version)}
	}
	return nil
}

// readCollections reads and checks collections.json; known tells whether
// a folder a collection lists may stand there. With created, a closing
// request, only the entries it selects are checked and returned, so a bad
// one nobody asked for cannot refuse the rest. No file path is ever built
// from a slug before collection.ValidSlug passed it.
func (s *Service) readCollections(zf *zip.File, root map[string]*zip.File, created *createdFile, known func(string) bool) ([]archiveEntry, error) {
	raw, err := readLimited(zf, maxCollectionsBytes)
	if err != nil {
		return nil, &Error{Location: collectionsName, Msg: err.Error()}
	}
	if err := readHead(raw, collectionsName, CollectionsFormat, CollectionsVersion); err != nil {
		return nil, err
	}
	var file struct {
		Collections []json.RawMessage `json:"collections"`
	}
	if err := json.Unmarshal(raw, &file); err != nil {
		return nil, &Error{Location: collectionsName, Msg: "not valid JSON"}
	}
	if len(file.Collections) > maxCollections {
		return nil, &Error{Location: collectionsName, Msg: fmt.Sprintf("more than %d collections", maxCollections)}
	}
	out := make([]archiveEntry, 0, len(file.Collections))
	slugs := map[string]bool{} // those in out
	selected := map[string]bool{}
	if created != nil {
		for _, slug := range created.Selected {
			selected[slug] = true
		}
	}
	for i, rawEntry := range file.Collections {
		if created != nil {
			var head struct {
				Slug string `json:"slug"`
			}
			// An entry whose slug cannot be read is one nobody selected.
			if json.Unmarshal(rawEntry, &head) != nil || !selected[head.Slug] {
				continue
			}
		}
		loc := fmt.Sprintf("%s: collections[%d]", collectionsName, i)
		e, err := s.readCollection(rawEntry, loc)
		if err != nil {
			return nil, err
		}
		if slugs[e.Slug] {
			return nil, &Error{Location: loc, Msg: fmt.Sprintf("slug %q appears twice", e.Slug)}
		}
		slugs[e.Slug] = true
		for _, name := range e.Recipes {
			if !known(name) {
				return nil, &Error{Location: loc, Msg: fmt.Sprintf("recipe folder %q is not in this file", name)}
			}
		}
		if e.Picture != "" {
			pf, ok := root[e.Picture]
			if !ok {
				return nil, &Error{Location: e.Picture, Msg: "missing"}
			}
			if _, err := readLimited(pf, maxPhotoBytes); err != nil {
				return nil, &Error{Location: e.Picture, Msg: err.Error()}
			}
			e.picture = pf
		}
		e.index = i
		out = append(out, e)
	}
	return out, nil
}

// readCollection checks one entry of collections.json at loc: its title
// and description against CollectionInput's schema, the rest by hand.
func (s *Service) readCollection(raw json.RawMessage, loc string) (archiveEntry, error) {
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		return archiveEntry{}, &Error{Location: loc, Msg: "not an object"}
	}
	// CollectionInput's keys the archive never carries: the schema would
	// take them, so they are refused here like any other unknown key.
	for _, k := range []string{"editPolicy", "recipeIds"} {
		if _, ok := m[k]; ok {
			return archiveEntry{}, &Error{Location: loc + ": body." + k, Msg: "unexpected property", Detail: problem.At("body."+k, problem.UnknownField, "unexpected property")}
		}
	}
	var e archiveEntry
	if err := json.Unmarshal(raw, &e.ArchiveCollection); err != nil {
		// The message stays fixed: the decoder's names Go types.
		return archiveEntry{}, &Error{Location: loc, Msg: "not valid: slug, title, description and picture are text, recipes a list of folder names"}
	}
	// The decoder and the schema both take "Title" for title, so the schema
	// checks the title the decoder took, trimmed, under its own name.
	e.Title = recipe.TrimText(e.Title)
	for _, k := range slices.Collect(maps.Keys(m)) {
		if strings.EqualFold(k, "title") {
			delete(m, k)
			m["title"] = e.Title
		}
	}
	if !collection.ValidSlug(e.Slug) {
		return archiveEntry{}, &Error{Location: loc, Msg: fmt.Sprintf("invalid slug %q: lower-case letters and digits joined by single hyphens, at most 90 characters, not new", e.Slug)}
	}
	if len(e.Recipes) > collection.MaxRecipes {
		return archiveEntry{}, &Error{Location: loc, Msg: fmt.Sprintf("at most %d recipes", collection.MaxRecipes)}
	}
	if e.Picture != "" && e.Picture != pictureName(e.Slug) {
		return archiveEntry{}, &Error{Location: loc, Msg: fmt.Sprintf("picture must be %s", pictureName(e.Slug))}
	}
	if _, ok := m["pictureFocus"]; ok && !isFocus(m["pictureFocus"]) {
		return archiveEntry{}, &Error{Location: loc, Msg: "pictureFocus must be {x, y}, two numbers"}
	}
	if e.PictureFocus != nil {
		e.PictureFocus = new(clampFocus(*e.PictureFocus))
	}
	for _, k := range []string{"slug", "picture", "pictureFocus", "recipes"} {
		delete(m, k)
	}
	m["recipeIds"] = []any{}
	if errs := s.validateCollection(m); len(errs) > 0 {
		return archiveEntry{}, &Error{Location: loc + ": " + errs[0].Location, Msg: errs[0].Message, Detail: problem.FromHuma(errs[0])}
	}
	return e, nil
}

// isFocus reports whether v is {"x": n, "y": n}.
func isFocus(v any) bool {
	p, ok := v.(map[string]any)
	if !ok || len(p) != 2 {
		return false
	}
	for _, k := range []string{"x", "y"} {
		if _, ok := p[k].(float64); !ok {
			return false
		}
	}
	return true
}

func (s *Service) readFile(dir string, zf *zip.File) (File, error) {
	loc := dir + "/recipe.json"
	raw, err := readLimited(zf, maxJSONBytes)
	if err != nil {
		return File{}, &Error{Location: loc, Msg: err.Error()}
	}
	if err := readHead(raw, loc, Format, Version); err != nil {
		return File{}, err
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		return File{}, &Error{Location: loc, Msg: "not valid JSON"}
	}
	dropBlanks(m)
	dropBuried(m)
	// The File below decodes what dropBlanks left, not the bytes as read.
	if raw, err = json.Marshal(m); err != nil {
		return File{}, &Error{Location: loc, Msg: err.Error()}
	}
	for _, k := range []string{"format", "version", "images", "cover", "imageFocus", "editPolicy"} {
		delete(m, k)
	}
	if errs := s.validate(m); len(errs) > 0 {
		return File{}, &Error{Location: loc + ": " + errs[0].Location, Msg: errs[0].Message, Detail: problem.FromHuma(errs[0])}
	}
	var file File
	if err := json.Unmarshal(raw, &file); err != nil {
		return File{}, &Error{Location: loc, Msg: "not valid JSON"}
	}
	file.EditPolicy = "" // the target's default applies
	if err := recipe.ResolveRefs(file.IngredientGroups, file.Steps); err != nil {
		if re, ok := errors.AsType[*recipe.RefError](err); ok {
			return File{}, &Error{Location: loc + ": " + re.Location(), Msg: re.Msg}
		}
		return File{}, &Error{Location: loc, Msg: err.Error()}
	}
	// The folder a line links need not be in this zip; Import decides that.
	if err := recipe.ValidateLinks(file.IngredientGroups); err != nil {
		if le, ok := errors.AsType[*recipe.LinkError](err); ok {
			return File{}, linkError(dir, le)
		}
		return File{}, &Error{Location: loc, Msg: err.Error()}
	}
	// Step photo links must name photos of this folder.
	listed := make(map[string]struct{}, len(file.Images))
	for _, name := range file.Images {
		listed[name] = struct{}{}
	}
	if err := recipe.ValidatePhotos(file.Steps, listed); err != nil {
		if re, ok := errors.AsType[*recipe.RefError](err); ok {
			return File{}, &Error{Location: loc + ": " + re.Location(), Msg: re.Msg}
		}
		return File{}, &Error{Location: loc, Msg: err.Error()}
	}
	return file, nil
}

// dropBlanks trims the title, ingredient names and step texts the way the
// editor does before it saves, and drops an ingredient without a name and a
// step without text: an export from before blanks were refused may carry
// them, and they would fail the schema or roll back the whole import. A
// value of the wrong type, and a title left empty, is for the schema to
// refuse.
func dropBlanks(m map[string]any) {
	if t, ok := m["title"].(string); ok {
		m["title"] = recipe.TrimText(t)
	}
	if groups, ok := m["ingredientGroups"].([]any); ok {
		for _, g := range groups {
			if g, ok := g.(map[string]any); ok {
				if list, ok := g["ingredients"].([]any); ok {
					g["ingredients"] = keepFilled(list, "name")
				}
			}
		}
	}
	if steps, ok := m["steps"].([]any); ok {
		m["steps"] = keepFilled(steps, "text")
	}
}

// dropBuried drops a step's link, time or photo phrase whose word stands in
// its text only inside a longer word. An export from before a hyphen between
// letters joined a word may carry one ("Zucker" in "Vanillin-Zucker"), which
// would otherwise refuse the whole archive; migration 0041 cleared the same
// rows from installed databases. A word missing from the text altogether is
// still refused.
func dropBuried(m map[string]any) {
	steps, _ := m["steps"].([]any)
	for _, st := range steps {
		st, ok := st.(map[string]any)
		if !ok {
			continue
		}
		text, _ := st["text"].(string)
		for key, field := range map[string]string{"references": "word", "times": "phrase", "photos": "phrase"} {
			list, ok := st[key].([]any)
			if !ok {
				continue
			}
			kept := make([]any, 0, len(list))
			for _, item := range list {
				if o, ok := item.(map[string]any); ok {
					if w, ok := o[field].(string); ok {
						w = strings.TrimSpace(w)
						if w != "" && strings.Contains(text, w) && !wholeword.Contains(text, w) {
							continue
						}
					}
				}
				kept = append(kept, item)
			}
			st[key] = kept
		}
	}
}

// keepFilled trims key in each object of list and drops the objects left
// with an empty string there.
func keepFilled(list []any, key string) []any {
	out := make([]any, 0, len(list))
	for _, item := range list {
		if o, ok := item.(map[string]any); ok {
			if s, ok := o[key].(string); ok {
				if o[key] = recipe.TrimText(s); o[key] == "" {
					continue
				}
			}
		}
		out = append(out, item)
	}
	return out
}

func checkPhotos(dir string, file File, photos map[string]*zip.File) error {
	loc := dir + "/recipe.json"
	if len(file.Images) > maxPhotos {
		return &Error{Location: loc + ": images", Msg: fmt.Sprintf("at most %d photos", maxPhotos)}
	}
	if file.Cover != nil && !slices.Contains(file.Images, *file.Cover) {
		return &Error{Location: loc + ": cover", Msg: "not one of images"}
	}
	for _, name := range file.Images {
		zf, ok := photos[name]
		if !ok {
			return &Error{Location: dir + "/" + name, Msg: "missing"}
		}
		raw, err := readLimited(zf, maxPhotoBytes)
		if err != nil {
			return &Error{Location: dir + "/" + name, Msg: err.Error()}
		}
		if _, format, err := stdimage.DecodeConfig(bytes.NewReader(raw)); err != nil || format != "jpeg" {
			return &Error{Location: dir + "/" + name, Msg: "not a JPEG"}
		}
	}
	return nil
}

// readLimited reads an entry, trusting the bytes it inflates rather than
// the size its header claims, so a zip bomb stops at limit+1 bytes.
func readLimited(zf *zip.File, limit int64) ([]byte, error) {
	rc, err := zf.Open()
	if err != nil {
		return nil, errors.New("cannot be read")
	}
	defer func() { _ = rc.Close() }()
	raw, err := io.ReadAll(io.LimitReader(rc, limit+1))
	if err != nil {
		return nil, errors.New("cannot be read")
	}
	if int64(len(raw)) > limit {
		return nil, fmt.Errorf("larger than %d bytes", limit)
	}
	return raw, nil
}
