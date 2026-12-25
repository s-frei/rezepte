package httpserver

import (
	"bytes"
	"context"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"testing/fstest"

	"github.com/danielgtaylor/huma/v2"

	"github.com/s-frei/rezepte/service/internal/config"
)

// net/http deletes the parts an upload spooled to disk only for the request
// it handed out. A middleware that attaches a value, as auth.Middleware does,
// passes a copy on, and the form is parsed on that copy.
func TestUploadLeavesNoSpooledParts(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("TMPDIR", dir)
	type key struct{}
	srv := New(config.Config{}, slog.New(slog.DiscardHandler), fstest.MapFS{}, Options{
		APIMiddleware: func(huma.API) func(huma.Context, func(huma.Context)) {
			return func(ctx huma.Context, next func(huma.Context)) { next(huma.WithValue(ctx, key{}, 1)) }
		},
	})
	huma.Register(srv.API(), huma.Operation{OperationID: "upload", Method: http.MethodPost, Path: "/upload"},
		func(context.Context, *struct{ RawBody multipart.Form }) (*struct{}, error) { return nil, nil })
	server := httptest.NewServer(srv.Handler())
	defer server.Close()

	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	part, err := mw.CreateFormFile("file", "big.bin")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(make([]byte, 64*1024)); err != nil {
		t.Fatal(err)
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	resp, err := http.Post(server.URL+"/upload", mw.FormDataContentType(), &body)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("status %d", resp.StatusCode)
	}
	server.Close() // every request has finished
	left, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(left) != 0 {
		t.Errorf("upload left %d spooled file(s) behind, first %s", len(left), left[0].Name())
	}
}
