package userapi_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/s-frei/rezepte/service/internal/db/dbtest"
)

// Creating people waits out a stalled writer. When the stall outlasts the
// wait, the answer is a 503 to repeat, with nothing written, never a 500.
// The clock is synctest's, so neither stall costs time.
func TestCreateUsersBehindAStalledWriter(t *testing.T) {
	for _, tt := range []struct {
		name  string
		stall time.Duration
		want  int
	}{
		{"served after the stall", 20 * time.Second, http.StatusCreated},
		{"refused when it does not end", time.Minute, http.StatusServiceUnavailable},
	} {
		t.Run(tt.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				conn := dbtest.Open(t)
				h, _ := newStackOn(t, conn, map[string]string{}, &fakeMailer{}, nil, nil)
				c := loginAs(t, h, "sam", "pw")
				create := func(i, want int) {
					w := doReq(h, http.MethodPost, "/api/v1/users", fmt.Sprintf(`{"username":"guest%d","role":"user"}`, i), c)
					if w.Code != want {
						t.Errorf("guest %d: status %d: %s, want %d", i, w.Code, w.Body, want)
					}
					if busy := w.Code == http.StatusServiceUnavailable; busy != (w.Header().Get("Retry-After") == "1") ||
						busy && !strings.Contains(w.Body.String(), "try again") {
						t.Errorf("guest %d: status %d with Retry-After %q: %s", i, w.Code, w.Header().Get("Retry-After"), w.Body)
					}
				}

				release := dbtest.HoldWrites(t, conn)
				var wg sync.WaitGroup
				for i := range 12 {
					wg.Go(func() { create(i, tt.want) })
				}
				time.Sleep(tt.stall)
				release()
				wg.Wait()
				if tt.want != http.StatusCreated {
					create(0, http.StatusCreated) // the same request, repeated
				}
			})
		})
	}
}

// An account and its setup link are one write: a writer that stalls right
// behind the account cannot leave it without a link, taking its own name.
func TestCreateUserLeavesNoAccountWithoutLink(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		conn := dbtest.Open(t)
		h, _ := newStackOn(t, conn, map[string]string{}, &fakeMailer{}, nil, nil)
		c := loginAs(t, h, "sam", "pw")
		create := func() *httptest.ResponseRecorder {
			return doReq(h, http.MethodPost, "/api/v1/users", `{"username":"guest","role":"user"}`, c)
		}
		var w *httptest.ResponseRecorder
		dbtest.StallAfterWrite(t, conn, func() { w = create() })
		if w.Code == http.StatusServiceUnavailable {
			w = create() // the same request, repeated
		}
		if w.Code != http.StatusCreated || !strings.Contains(w.Body.String(), `"setupLink"`) {
			t.Fatalf("status %d: %s, want the account with its link", w.Code, w.Body)
		}
	})
}
