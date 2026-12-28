package recipe_test

import (
	"net/http"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/s-frei/rezepte/service/internal/db/dbtest"
)

// A burst of parallel creations is served even when the writer before it
// stalls for longer than busy_timeout. The clock is synctest's, so the stall
// costs no time and the machine's speed plays no part.
func TestCreateBurstBehindAStalledWriter(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h, conn := newRecipeHandlerWithConn(t)
		cookie := loginCookie(t, h)
		body := mustMarshal(t, loadFixtures(t)[0])

		release := dbtest.HoldWrites(t, conn)
		var wg sync.WaitGroup
		for i := range 24 {
			wg.Go(func() {
				if w := doReq(h, http.MethodPost, "/api/v1/recipes", body, cookie); w.Code != http.StatusCreated {
					t.Errorf("recipe %d: status %d: %s", i, w.Code, w.Body)
				}
			})
		}
		time.Sleep(20 * time.Second)
		release()
		wg.Wait()
	})
}
