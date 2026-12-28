package userapi_test

import (
	"fmt"
	"net/http"
	"regexp"
	"testing"
	"testing/synctest"

	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/db/dbtest"
)

// The writes of these requests are one transaction each: with a writer that
// stalled between two of them, the repeat a 503 asks for was refused (a used
// link, an old password that is no longer right).
func TestCredentialChangesCanBeRepeated(t *testing.T) {
	for _, tt := range []struct {
		name, as, method, path, body string
		want                         int
	}{
		{"own password", "kim", http.MethodPatch, "/api/v1/auth/me", `{"currentPassword":"pw","password":"new-password"}`, http.StatusNoContent},
		{"setup link", "", http.MethodPost, "/api/v1/auth/setup/password", `{"token":"%s","password":"new-password"}`, http.StatusOK},
	} {
		t.Run(tt.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				conn := dbtest.Open(t)
				h, _ := newStackOn(t, conn, map[string]string{}, &fakeMailer{}, nil, nil)
				var c *http.Cookie
				if tt.as != "" {
					c = loginAs(t, h, tt.as, "pw")
				} else {
					w := doReq(h, http.MethodPost, "/api/v1/users", `{"username":"guest","role":"user"}`, loginAs(t, h, "sam", "pw"))
					token := regexp.MustCompile(`"path":"[^"]*[#=/]([\w-]{43})"`).FindStringSubmatch(w.Body.String())
					if token == nil {
						t.Fatalf("no setup link: %s", w.Body)
					}
					tt.body = fmt.Sprintf(tt.body, token[1])
				}
				dbtest.Repeats(t, conn, func() error {
					w := doReq(h, tt.method, tt.path, tt.body, c)
					switch w.Code {
					case tt.want:
						return nil
					case http.StatusServiceUnavailable:
						return db.ErrNoTurn
					}
					return fmt.Errorf("status %d: %s", w.Code, w.Body)
				})
			})
		})
	}
}
