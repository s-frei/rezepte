package collection_test

import (
	"bytes"
	"context"
	"errors"
	stdimage "image"
	"image/color"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/recipe"
)

// pngBytes renders a w×h PNG in a flat color, as the image tests do.
func pngBytes(t *testing.T, w, h int) []byte {
	t.Helper()
	img := stdimage.NewNRGBA(stdimage.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			img.Set(x, y, color.NRGBA{90, 120, 60, 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func (e env) setPicture(t *testing.T, id string) recipe.CollectionPicture {
	t.Helper()
	c, err := e.svc.SetPicture(context.Background(), id, e.mila, bytes.NewReader(pngBytes(t, 300, 200)))
	if err != nil {
		t.Fatal(err)
	}
	if c.Picture.V == nil {
		t.Fatal("no picture after SetPicture")
	}
	return *c.Picture.V
}

func pictureFiles(e env, collectionID, pictureID string) []string {
	var out []string
	for _, s := range []string{"", "_detail", "_thumb"} {
		out = append(out, filepath.Join(e.dir, collectionID, pictureID+s+".jpg"))
	}
	return out
}

func exist(t *testing.T, paths []string, want bool) {
	t.Helper()
	for _, p := range paths {
		if _, err := os.Stat(p); (err == nil) != want {
			t.Fatalf("%s: exists %v, want %v", p, err == nil, want)
		}
	}
}

func TestSetPictureWritesThreeVariants(t *testing.T) {
	e := setup(t)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	p := e.setPicture(t, c.ID)
	exist(t, pictureFiles(e, c.ID, p.ID), true)
	if p.Width != 300 || p.Height != 200 || p.Focus != (recipe.ImageFocus{X: 0.5, Y: 0.5}) {
		t.Fatalf("picture = %+v", p)
	}
}

func TestSetPictureReplacesAndResetsFocus(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	old := e.setPicture(t, c.ID)
	if _, err := e.svc.SetPictureFocus(ctx, c.ID, e.mila, recipe.ImageFocus{X: 0.2, Y: 0.8}); err != nil {
		t.Fatal(err)
	}
	p := e.setPicture(t, c.ID)
	if p.ID == old.ID || p.Focus != (recipe.ImageFocus{X: 0.5, Y: 0.5}) {
		t.Fatalf("new picture = %+v, old id %s", p, old.ID)
	}
	exist(t, pictureFiles(e, c.ID, old.ID), false)
	exist(t, pictureFiles(e, c.ID, p.ID), true)
}

// interrupted is an upload with something happening before its first byte.
type interrupted struct {
	before func()
	io.Reader
}

func (r *interrupted) Read(p []byte) (int, error) {
	if r.before != nil {
		r.before()
		r.before = nil
	}
	return r.Reader.Read(p)
}

func TestSetPictureOfOneDeletedMeanwhileLeavesNoDirectory(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	upload := &interrupted{Reader: bytes.NewReader(pngBytes(t, 300, 200)), before: func() {
		if err := e.svc.Delete(ctx, c.ID, e.mila); err != nil {
			t.Fatal(err)
		}
	}}
	if _, err := e.svc.SetPicture(ctx, c.ID, e.mila, upload); !errors.Is(err, collection.ErrNotFound) {
		t.Fatalf("err = %v, want ErrNotFound", err)
	}
	if _, err := os.Stat(filepath.Join(e.dir, c.ID)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("directory after the delete: %v, want none", err)
	}
}

func TestSetPictureKeepsTheOldOneOnFailure(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	old := e.setPicture(t, c.ID)
	if _, err := e.svc.SetPicture(ctx, c.ID, e.mila, strings.NewReader("not an image")); err == nil {
		t.Fatal("a text upload was taken")
	}
	if got := e.read(t, c.ID).Picture.V; got == nil || got.ID != old.ID {
		t.Fatalf("picture after the failure = %+v", got)
	}
	for _, v := range []string{"original", "detail", "thumb"} {
		f, err := e.svc.OpenPicture(c.ID, old.ID, v)
		if err != nil {
			t.Fatalf("open %s: %v", v, err)
		}
		_ = f.Close()
	}
	if entries, _ := os.ReadDir(filepath.Join(e.dir, c.ID)); len(entries) != 3 {
		t.Fatalf("files after the failure = %d, want 3", len(entries))
	}
}

func TestFocusWithoutPicture(t *testing.T) {
	e := setup(t)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	if _, err := e.svc.SetPictureFocus(context.Background(), c.ID, e.mila, recipe.ImageFocus{X: 0.2, Y: 0.2}); !errors.Is(err, collection.ErrNoPicture) {
		t.Fatalf("err = %v, want ErrNoPicture", err)
	}
}

func TestFocusIsStored(t *testing.T) {
	e := setup(t)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	e.setPicture(t, c.ID)
	want := recipe.ImageFocus{X: 0.25, Y: 0.75}
	if _, err := e.svc.SetPictureFocus(context.Background(), c.ID, e.mila, want); err != nil {
		t.Fatal(err)
	}
	if got := e.read(t, c.ID).Picture.V; got == nil || got.Focus != want {
		t.Fatalf("picture = %+v", got)
	}
}

func TestRemovePicture(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	p := e.setPicture(t, c.ID)
	for range 2 {
		if err := e.svc.RemovePicture(ctx, c.ID, e.mila); err != nil {
			t.Fatal(err)
		}
	}
	exist(t, pictureFiles(e, c.ID, p.ID), false)
	if got := e.read(t, c.ID).Picture.V; got != nil {
		t.Fatalf("picture = %+v, want null", got)
	}
}

func TestPictureNeedsEditRights(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X", EditPolicy: recipe.PolicyLocked})
	e.setPicture(t, c.ID)
	_, setErr := e.svc.SetPicture(ctx, c.ID, e.jon, bytes.NewReader(pngBytes(t, 300, 200)))
	_, focusErr := e.svc.SetPictureFocus(ctx, c.ID, e.jon, recipe.ImageFocus{X: 0.1, Y: 0.1})
	for name, err := range map[string]error{
		"set": setErr, "focus": focusErr,
		"remove": e.svc.RemovePicture(ctx, c.ID, e.jon), "guard": e.svc.GuardPicture(ctx, c.ID, e.jon),
	} {
		if !errors.Is(err, collection.ErrEditForbidden) {
			t.Errorf("%s: %v, want ErrEditForbidden", name, err)
		}
	}
	if entries, _ := os.ReadDir(filepath.Join(e.dir, c.ID)); len(entries) != 3 {
		t.Fatalf("files after the refusals = %d, want 3", len(entries))
	}
}

func TestDeleteRemovesThePictureDirectory(t *testing.T) {
	e := setup(t)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	e.setPicture(t, c.ID)
	if err := e.svc.Delete(context.Background(), c.ID, e.mila); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(e.dir, c.ID)); !os.IsNotExist(err) {
		t.Fatalf("picture directory after delete: %v", err)
	}
}

func TestOpenPictureRefusesForeignNames(t *testing.T) {
	e := setup(t)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	p := e.setPicture(t, c.ID)
	for _, tc := range [][3]string{{c.ID, "../x", "thumb"}, {c.ID, p.ID, "huge"}, {"../" + c.ID, p.ID, "thumb"}} {
		if _, err := e.svc.OpenPicture(tc[0], tc[1], tc[2]); !errors.Is(err, collection.ErrNotFound) {
			t.Errorf("OpenPicture(%q, %q, %q): %v", tc[0], tc[1], tc[2], err)
		}
	}
}
