package httpserver

import (
	"bytes"
	"compress/gzip"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync"
)

// gzipMin is the body size from which a response is compressed. Below it
// the answer fits one packet either way and gzip's framing eats the gain.
const gzipMin = 1024

var gzipWriters = sync.Pool{New: func() any { return gzip.NewWriter(io.Discard) }}

// acceptsGzip reports whether the request's Accept-Encoding takes gzip.
func acceptsGzip(r *http.Request) bool {
	for enc := range strings.SplitSeq(r.Header.Get("Accept-Encoding"), ",") {
		name, params, _ := strings.Cut(enc, ";")
		if !strings.EqualFold(strings.TrimSpace(name), "gzip") {
			continue
		}
		q, found := strings.CutPrefix(strings.TrimSpace(params), "q=")
		if !found {
			return true
		}
		weight, err := strconv.ParseFloat(q, 64)
		return err != nil || weight > 0
	}
	return false
}

// compressible reports whether a body of this Content-Type is text gzip
// shrinks. A list of what is, not of what is not: an event stream, a
// picture, a zip or a PDF must never be taken for one.
func compressible(contentType string) bool {
	t, _, _ := strings.Cut(contentType, ";")
	switch t = strings.ToLower(strings.TrimSpace(t)); t {
	case "application/json", "application/javascript", "image/svg+xml",
		"text/html", "text/css", "text/javascript", "text/plain", "text/calendar":
		return true
	}
	return strings.HasSuffix(t, "+json")
}

// compress gzips the text responses of next for a client that takes gzip:
// the JSON of the API and the app shell. Everything else passes through
// untouched, and so does a body below gzipMin, a part of one (206) and one
// that is encoded already, as the static files SPAHandler packs itself.
func compress(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// HEAD has no body to shrink and keeps the Content-Length it reports.
		cw := &compressWriter{ResponseWriter: w, accepts: r.Method != http.MethodHead && acceptsGzip(r)}
		defer cw.finish()
		next.ServeHTTP(cw, r)
	})
}

// compressWriter decides with the response's header whether the body is one
// to compress, and holds a body that is back until it reaches gzipMin.
type compressWriter struct {
	http.ResponseWriter
	accepts bool
	status  int          // 0 until the handler wrote its header
	pass    bool         // the response goes out as the handler wrote it
	held    []byte       // the body so far, while it is below gzipMin
	gz      *gzip.Writer // set once the body is being compressed
}

func (w *compressWriter) WriteHeader(status int) {
	if w.status != 0 {
		return
	}
	if status < http.StatusOK { // informational: the real header follows
		w.ResponseWriter.WriteHeader(status)
		return
	}
	w.status = status
	h := w.Header()
	if compressible(h.Get("Content-Type")) {
		// Also on the plain answer: a cache must not hand it to a client
		// that asked for gzip, nor the other way round.
		h.Add("Vary", "Accept-Encoding")
	} else {
		w.pass = true
	}
	if length, err := strconv.Atoi(h.Get("Content-Length")); err == nil && length < gzipMin {
		w.pass = true
	}
	if !w.accepts || status == http.StatusPartialContent || h.Get("Content-Encoding") != "" {
		w.pass = true
	}
	if w.pass {
		w.ResponseWriter.WriteHeader(status)
	}
}

func (w *compressWriter) Write(p []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	switch {
	case w.pass:
		return w.ResponseWriter.Write(p)
	case w.gz != nil:
		return w.gz.Write(p)
	}
	w.held = append(w.held, p...)
	if len(w.held) < gzipMin {
		return len(p), nil
	}
	if err := w.start(); err != nil {
		return 0, err
	}
	return len(p), nil
}

// start sends the header as a gzip response's and the held body through gzip.
func (w *compressWriter) start() error {
	h := w.Header()
	h.Del("Content-Length")
	h.Set("Content-Encoding", "gzip")
	w.ResponseWriter.WriteHeader(w.status)
	w.gz = gzipWriters.Get().(*gzip.Writer)
	w.gz.Reset(w.ResponseWriter)
	_, err := w.gz.Write(w.held)
	w.held = nil
	return err
}

// FlushError is what http.ResponseController calls: an event stream, which
// passes through, reaches the connection's own flush with it, and a
// compressed body that is flushed goes out as far as it is written.
func (w *compressWriter) FlushError() error {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	if !w.pass {
		if w.gz == nil {
			if err := w.start(); err != nil {
				return err
			}
		}
		if err := w.gz.Flush(); err != nil {
			return err
		}
	}
	return http.NewResponseController(w.ResponseWriter).Flush()
}

// Unwrap lets http.ResponseController reach the deadlines and Hijack.
func (w *compressWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// finish ends the gzip stream, or sends a body that stayed below gzipMin as
// it is.
func (w *compressWriter) finish() {
	switch {
	case w.gz != nil:
		_ = w.gz.Close()
		w.gz.Reset(io.Discard)
		gzipWriters.Put(w.gz)
	case !w.pass && w.status != 0:
		w.ResponseWriter.WriteHeader(w.status)
		_, _ = w.ResponseWriter.Write(w.held)
	}
}

// packed holds the gzip form of the static files, each made when it is
// first asked for: the embedded build never changes while the process runs.
// A file gzip does not help is kept as nil.
type packed struct {
	fsys  fs.FS
	files sync.Map // name → []byte
}

// serve answers a request for the file name with its gzip form and reports
// whether it did. It leaves a client that takes no gzip, a Range request
// and a file gzip does not help to the caller.
func (p *packed) serve(w http.ResponseWriter, r *http.Request, name string) bool {
	if (r.Method != http.MethodGet && r.Method != http.MethodHead) || r.Header.Get("Range") != "" || !acceptsGzip(r) {
		return false
	}
	contentType := mime.TypeByExtension(path.Ext(name))
	if !compressible(contentType) {
		return false
	}
	body, ok := p.files.Load(name)
	if !ok {
		body, _ = p.files.LoadOrStore(name, p.pack(name))
	}
	b := body.([]byte)
	if b == nil {
		return false
	}
	h := w.Header()
	h.Set("Content-Type", contentType)
	h.Set("Content-Encoding", "gzip")
	h.Set("Content-Length", strconv.Itoa(len(b)))
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodGet {
		_, _ = w.Write(b) //nolint:gosec // G705: a file of the embedded build, sent as the type its name gives
	}
	return true
}

// pack returns the file's gzip form, or nil when that is no smaller or the
// file is below gzipMin.
func (p *packed) pack(name string) []byte {
	plain, err := fs.ReadFile(p.fsys, name)
	if err != nil || len(plain) < gzipMin {
		return nil
	}
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	_, _ = gz.Write(plain)
	if gz.Close() != nil || buf.Len() >= len(plain) {
		return nil
	}
	return buf.Bytes()
}
