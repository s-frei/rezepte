package httpserver

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/s-frei/rezepte/service/internal/config"
	"github.com/s-frei/rezepte/service/internal/sse"
)

// bigJSON is a body well above gzipMin that gzip shrinks.
var bigJSON = []byte(`{"items":[` + strings.Repeat(`{"name":"flour","amount":"500 g"},`, 200) + `{}]}`)

// serves answers every request with body as contentType through
// http.ServeContent, as the downloads and pictures do, after setting header.
func serves(contentType string, body []byte, header map[string]string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", contentType)
		for k, v := range header {
			w.Header().Set(k, v)
		}
		http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(body))
	})
}

// fetch asks a real server, so the headers are the ones a client gets; the
// transport is told not to add or undo gzip by itself.
func fetch(t *testing.T, h http.Handler, method string, header map[string]string) (*http.Response, []byte) {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	req, err := http.NewRequestWithContext(t.Context(), method, srv.URL+"/", nil)
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range header {
		req.Header.Set(k, v)
	}
	res, err := (&http.Client{Transport: &http.Transport{DisableCompression: true}}).Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return res, body
}

func gunzip(t *testing.T, b []byte) []byte {
	t.Helper()
	zr, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		t.Fatalf("not gzip: %v", err)
	}
	plain, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	return plain
}

var takesGzip = map[string]string{"Accept-Encoding": "gzip, deflate, br"}

func TestAcceptsGzip(t *testing.T) {
	for header, want := range map[string]bool{
		"gzip": true, "gzip, deflate, br": true, "br;q=1.0, gzip;q=0.5": true, "GZIP": true,
		"": false, "identity": false, "deflate, br": false, "gzip;q=0": false, "gzip; q=0.0": false,
	} {
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		r.Header.Set("Accept-Encoding", header)
		if got := acceptsGzip(r); got != want {
			t.Errorf("acceptsGzip(%q) = %v, want %v", header, got, want)
		}
	}
}

func TestCompressGzipsALargeJSONBody(t *testing.T) {
	// Written in pieces without a Content-Length, as huma writes JSON.
	h := compress(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		for i := 0; i < len(bigJSON); i += 100 {
			_, _ = w.Write(bigJSON[i:min(i+100, len(bigJSON))])
		}
	}))
	res, body := fetch(t, h, http.MethodGet, takesGzip)
	if res.StatusCode != http.StatusCreated || res.Header.Get("Content-Encoding") != "gzip" || res.Header.Get("Vary") != "Accept-Encoding" {
		t.Fatalf("status %d, headers %v", res.StatusCode, res.Header)
	}
	if !bytes.Equal(gunzip(t, body), bigJSON) {
		t.Fatal("the body does not unpack to what the handler wrote")
	}
	if len(body) > len(bigJSON)/5 {
		t.Fatalf("%d bytes for %d: hardly compressed", len(body), len(bigJSON))
	}

	// The same answer, plain, for a client that does not take gzip; a cache
	// learns from Vary that there are two.
	res, body = fetch(t, h, http.MethodGet, nil)
	if res.Header.Get("Content-Encoding") != "" || res.Header.Get("Vary") != "Accept-Encoding" || !bytes.Equal(body, bigJSON) {
		t.Fatalf("without Accept-Encoding: headers %v, %d bytes", res.Header, len(body))
	}
}

func TestCompressLeavesASmallBodyAlone(t *testing.T) {
	small := []byte(`{"status":"ok"}`)
	h := compress(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(small)
	}))
	res, body := fetch(t, h, http.MethodGet, takesGzip)
	if res.Header.Get("Content-Encoding") != "" || res.ContentLength != int64(len(small)) || !bytes.Equal(body, small) {
		t.Fatalf("headers %v, length %d, body %q", res.Header, res.ContentLength, body)
	}
}

// A zip or PDF download reports its Content-Length (the frontend's
// postForFile shows progress against it), and it and a picture answer Range.
func TestCompressLeavesFilesAndPicturesAlone(t *testing.T) {
	body := bytes.Repeat([]byte("0123456789"), 500)
	for _, contentType := range []string{"application/zip", "application/pdf", "image/png", "image/jpeg", "image/webp", "text/event-stream"} {
		h := compress(serves(contentType, body, nil))
		res, got := fetch(t, h, http.MethodGet, takesGzip)
		if res.Header.Get("Content-Encoding") != "" || res.Header.Get("Vary") != "" || res.ContentLength != int64(len(body)) || !bytes.Equal(got, body) {
			t.Errorf("%s: headers %v, length %d", contentType, res.Header, res.ContentLength)
		}
		res, got = fetch(t, h, http.MethodGet, map[string]string{"Accept-Encoding": "gzip", "Range": "bytes=10-19"})
		if res.StatusCode != http.StatusPartialContent || res.Header.Get("Content-Range") != "bytes 10-19/5000" || string(got) != "0123456789" {
			t.Errorf("%s: Range got %d %v %q", contentType, res.StatusCode, res.Header, got)
		}
	}
}

func TestCompressLeavesAPartAlone(t *testing.T) {
	res, got := fetch(t, compress(serves("application/json", bigJSON, nil)), http.MethodGet,
		map[string]string{"Accept-Encoding": "gzip", "Range": "bytes=0-9"})
	if res.StatusCode != http.StatusPartialContent || res.Header.Get("Content-Encoding") != "" || !bytes.Equal(got, bigJSON[:10]) {
		t.Fatalf("got %d %v %q", res.StatusCode, res.Header, got)
	}
}

func TestCompressLeavesAnEncodedBodyAlone(t *testing.T) {
	h := compress(serves("application/json", bigJSON, map[string]string{"Content-Encoding": "br"}))
	res, got := fetch(t, h, http.MethodGet, takesGzip)
	if res.Header.Get("Content-Encoding") != "br" || !bytes.Equal(got, bigJSON) {
		t.Fatalf("headers %v, %d bytes", res.Header, len(got))
	}
}

func TestCompressKeepsConditionalRequests(t *testing.T) {
	h := compress(serves("application/json", bigJSON, map[string]string{"ETag": `"v1"`}))
	res, body := fetch(t, h, http.MethodGet, takesGzip)
	if res.Header.Get("ETag") != `"v1"` || res.Header.Get("Content-Encoding") != "gzip" || !bytes.Equal(gunzip(t, body), bigJSON) {
		t.Fatalf("first: headers %v", res.Header)
	}
	res, body = fetch(t, h, http.MethodGet, map[string]string{"Accept-Encoding": "gzip", "If-None-Match": `"v1"`})
	if res.StatusCode != http.StatusNotModified || len(body) != 0 || res.Header.Get("Content-Encoding") != "" {
		t.Fatalf("revalidation: %d, %d bytes, headers %v", res.StatusCode, len(body), res.Header)
	}
}

func TestCompressLeavesHeadAlone(t *testing.T) {
	res, body := fetch(t, compress(serves("application/json", bigJSON, nil)), http.MethodHead, takesGzip)
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Encoding") != "" || res.ContentLength != int64(len(bigJSON)) || len(body) != 0 {
		t.Fatalf("got %d, length %d, headers %v", res.StatusCode, res.ContentLength, res.Header)
	}
}

// An event must reach the client while the handler is still running: the
// stream is neither compressed nor held back.
func TestCompressPassesAnEventStreamThrough(t *testing.T) {
	read := make(chan struct{})
	srv := httptest.NewServer(compress(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		send := sse.Open(w)
		if !send("data: one\n\n") {
			t.Error("send failed")
		}
		select {
		case <-read:
		case <-time.After(10 * time.Second):
			t.Error("the client never saw the event while the stream was open")
		}
	})))
	defer srv.Close()
	req, _ := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL, nil)
	req.Header.Set("Accept-Encoding", "gzip")
	res, err := (&http.Client{Transport: &http.Transport{DisableCompression: true}}).Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.Header.Get("Content-Encoding") != "" || res.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatalf("headers %v", res.Header)
	}
	line, err := bufio.NewReader(res.Body).ReadString('\n')
	close(read)
	if err != nil || line != "data: one\n" {
		t.Fatalf("read %q, %v", line, err)
	}
}

// A handler that flushes a text body gets it out compressed as far as it is
// written, however short.
func TestCompressFlushesACompressedBody(t *testing.T) {
	read := make(chan struct{})
	srv := httptest.NewServer(compress(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		_, _ = io.WriteString(w, "one\n")
		if err := http.NewResponseController(w).Flush(); err != nil {
			t.Errorf("Flush: %v", err)
		}
		select {
		case <-read:
		case <-time.After(10 * time.Second):
			t.Error("the flushed part never arrived")
		}
	})))
	defer srv.Close()
	res, err := srv.Client().Get(srv.URL) // this transport asks for gzip and unpacks it
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	line, err := bufio.NewReader(res.Body).ReadString('\n')
	close(read)
	if err != nil || line != "one\n" || !res.Uncompressed {
		t.Fatalf("read %q, %v, unpacked by the transport: %v", line, err, res.Uncompressed)
	}
}

// countingFS counts the whole-file reads, which is what packing a file costs.
type countingFS struct {
	fstest.MapFS
	reads int
}

func (c *countingFS) ReadFile(name string) ([]byte, error) {
	c.reads++
	return c.MapFS.ReadFile(name)
}

func TestSPAServesStaticTextGzippedAndPacksItOnce(t *testing.T) {
	script := []byte(strings.Repeat("export const answer = () => 42;\n", 200))
	picture := bytes.Repeat([]byte{0x89, 'P', 'N', 'G'}, 1000)
	fsys := &countingFS{MapFS: fstest.MapFS{
		"index.html":                    {Data: []byte("<html>app</html>")},
		"_app/immutable/chunks/big.js":  {Data: script},
		"_app/immutable/chunks/tiny.js": {Data: []byte("console.log(1)")},
		"icon-512.png":                  {Data: picture},
	}}
	h := compress(SPAHandler(fsys, false, nil, nil))
	ask := func(method, path string, header map[string]string) (*http.Response, []byte) {
		return fetch(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			r.URL.Path = path
			h.ServeHTTP(w, r)
		}), method, header)
	}

	var first []byte
	for range 3 {
		res, body := ask(http.MethodGet, "/_app/immutable/chunks/big.js", takesGzip)
		if res.Header.Get("Content-Encoding") != "gzip" || res.Header.Get("Vary") != "Accept-Encoding" ||
			res.Header.Get("Cache-Control") != immutableCache || res.ContentLength != int64(len(body)) ||
			!strings.HasPrefix(res.Header.Get("Content-Type"), "text/javascript") {
			t.Fatalf("headers %v, length %d for %d bytes", res.Header, res.ContentLength, len(body))
		}
		if !bytes.Equal(gunzip(t, body), script) {
			t.Fatal("the script does not unpack to the file")
		}
		if first == nil {
			first = body
		} else if !bytes.Equal(body, first) {
			t.Fatal("the packed file changed between requests")
		}
	}
	if fsys.reads != 1 {
		t.Fatalf("the file was read %d times for 3 requests, want 1: it is packed once", fsys.reads)
	}

	res, body := ask(http.MethodHead, "/_app/immutable/chunks/big.js", takesGzip)
	if res.Header.Get("Content-Encoding") != "gzip" || res.ContentLength != int64(len(first)) || len(body) != 0 {
		t.Fatalf("HEAD: headers %v, length %d", res.Header, res.ContentLength)
	}
	res, body = ask(http.MethodGet, "/_app/immutable/chunks/big.js", nil)
	if res.Header.Get("Content-Encoding") != "" || res.Header.Get("Vary") != "Accept-Encoding" ||
		res.Header.Get("Cache-Control") != immutableCache || res.ContentLength != int64(len(script)) || !bytes.Equal(body, script) {
		t.Fatalf("plain: headers %v", res.Header)
	}
	res, body = ask(http.MethodGet, "/_app/immutable/chunks/big.js", map[string]string{"Accept-Encoding": "gzip", "Range": "bytes=0-5"})
	if res.StatusCode != http.StatusPartialContent || res.Header.Get("Content-Encoding") != "" || string(body) != "export" {
		t.Fatalf("Range: %d %v %q", res.StatusCode, res.Header, body)
	}
	res, body = ask(http.MethodGet, "/_app/immutable/chunks/tiny.js", takesGzip)
	if res.Header.Get("Content-Encoding") != "" || string(body) != "console.log(1)" {
		t.Fatalf("tiny: headers %v, body %q", res.Header, body)
	}
	res, body = ask(http.MethodGet, "/icon-512.png", takesGzip)
	if res.Header.Get("Content-Encoding") != "" || res.Header.Get("Vary") != "" || res.ContentLength != int64(len(picture)) || !bytes.Equal(body, picture) {
		t.Fatalf("picture: headers %v", res.Header)
	}
}

func TestHandlerCompressesTheShellAndTheAPI(t *testing.T) {
	cfg, err := config.LoadFrom(map[string]string{})
	if err != nil {
		t.Fatal(err)
	}
	shell := []byte("<html>" + strings.Repeat("<link rel=\"modulepreload\" href=\"/_app/immutable/chunks/a.js\">", 100) + "</html>")
	srv := New(cfg, slog.New(slog.DiscardHandler), fstest.MapFS{"index.html": {Data: shell}}, Options{})
	for _, path := range []string{"/recipes/some-slug", "/api/v1/openapi.json"} {
		res, body := fetch(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			r.URL.Path = path
			srv.Handler().ServeHTTP(w, r)
		}), http.MethodGet, takesGzip)
		if res.StatusCode != http.StatusOK || res.Header.Get("Content-Encoding") != "gzip" {
			t.Fatalf("%s: %d, headers %v", path, res.StatusCode, res.Header)
		}
		if plain := gunzip(t, body); len(plain) < gzipMin || (path != "/api/v1/openapi.json" && !bytes.Equal(plain, shell)) {
			t.Fatalf("%s: unpacked to %d bytes", path, len(plain))
		}
		if res.Header.Get("X-Content-Type-Options") != "nosniff" {
			t.Fatalf("%s: the other headers are gone: %v", path, res.Header)
		}
	}
	// /healthz stays the few plain bytes a probe reads.
	res, body := fetch(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.URL.Path = "/healthz"
		srv.Handler().ServeHTTP(w, r)
	}), http.MethodGet, takesGzip)
	if res.Header.Get("Content-Encoding") != "" || res.ContentLength != int64(len(body)) || !strings.Contains(string(body), `"status":"ok"`) {
		t.Fatalf("healthz: headers %v, body %q", res.Header, body)
	}
}

// The packed file would open the app at a path it has no page for, and without
// the shell's headers and link preview.
func TestSPASendsIndexHTMLToTheRootGzipOrNot(t *testing.T) {
	page := []byte("<html>" + strings.Repeat("<link rel=\"modulepreload\">", 100) + "</html>")
	h := compress(SPAHandler(fstest.MapFS{"index.html": {Data: page}}, false, nil, nil))
	for _, encoding := range []string{"", "gzip"} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/index.html", nil)
		req.Header.Set("Accept-Encoding", encoding)
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusMovedPermanently || rec.Header().Get("Location") != "./" {
			t.Fatalf("Accept-Encoding %q: %d to %q, want 301 to ./", encoding, rec.Code, rec.Header().Get("Location"))
		}
	}
}
