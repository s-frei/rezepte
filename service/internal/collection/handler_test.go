package collection_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/s-frei/rezepte/service/internal/auth"
	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/config"
	"github.com/s-frei/rezepte/service/internal/db/dbtest"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/httpserver"
	"github.com/s-frei/rezepte/service/internal/image"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/user"
)

// api is the collection operations behind the real server and auth, with
// an admin "sam", the members "mila" and "jonas" and two recipes a and b.
type api struct {
	h      http.Handler
	q      *sqlc.Queries
	svc    *collection.Service
	tokens *auth.TokenService
	sam    user.User
	a, b   string
}

func newAPI(t *testing.T) api {
	t.Helper()
	ctx := context.Background()
	conn := dbtest.Open(t)
	users := user.NewService(conn, "")
	var sam user.User
	for name, role := range map[string]user.Role{"sam": user.RoleAdmin, "mila": user.RoleUser, "jonas": user.RoleUser} {
		u, err := users.Create(ctx, user.CreateParams{Username: name, Password: "pw", Role: role})
		if err != nil {
			t.Fatal(err)
		}
		if name == "sam" {
			sam = u
		}
	}
	recipes := recipe.NewService(conn, "")
	samples, err := recipe.Samples("de")
	if err != nil {
		t.Fatal(err)
	}
	ids := make([]string, 2)
	for i := range ids {
		r, err := recipes.Create(ctx, sam.ID, samples[i])
		if err != nil {
			t.Fatal(err)
		}
		ids[i] = r.ID
	}
	cfg, _ := config.LoadFrom(map[string]string{})
	sessions := auth.NewService(conn, users)
	tokens := auth.NewTokenService(conn, users)
	srv := httpserver.New(cfg, slog.New(slog.DiscardHandler), fstest.MapFS{}, httpserver.Options{
		APIMiddleware: auth.Middleware(sessions, tokens, false),
	})
	auth.Register(srv.API(), sessions, auth.NewDevice(make([]byte, 32)), false)
	dir := t.TempDir()
	svc := collection.NewService(conn, filepath.Join(dir, "collections"), image.NewService(conn, dir))
	collection.Register(srv.API(), svc)
	return api{h: srv.Handler(), q: sqlc.New(conn), svc: svc, tokens: tokens, sam: sam, a: ids[0], b: ids[1]}
}

func send(h http.Handler, method, path string, body []byte, contentType string, auth func(*http.Request)) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, bytes.NewReader(body))
	req.Header.Set("Content-Type", contentType)
	req.Host = "localhost:8060"
	req.Header.Set("Origin", "http://localhost:8060")
	if auth != nil {
		auth(req)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// as logs username in and returns a request decorator with the cookie.
func (a api) as(t *testing.T, username string) func(*http.Request) {
	t.Helper()
	rec := send(a.h, http.MethodPost, "/api/v1/auth/login", []byte(`{"username":"`+username+`","password":"pw"}`), "application/json", nil)
	for _, c := range rec.Result().Cookies() {
		if c.Name == auth.CookieName {
			return func(r *http.Request) { r.AddCookie(c) }
		}
	}
	t.Fatalf("login %s: %d %s", username, rec.Code, rec.Body.String())
	return nil
}

func (a api) token(t *testing.T, scopes ...string) func(*http.Request) {
	t.Helper()
	raw, _, err := a.tokens.Create(context.Background(), a.sam.ID, "t", scopes, nil)
	if err != nil {
		t.Fatal(err)
	}
	return func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+raw) }
}

func (a api) do(method, path, body string, who func(*http.Request)) *httptest.ResponseRecorder {
	return send(a.h, method, path, []byte(body), "application/json", who)
}

func decode[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("%d %s: %v", rec.Code, rec.Body.String(), err)
	}
	return v
}

// post creates a collection over the API and returns it.
func (a api) post(t *testing.T, who func(*http.Request), body string) collection.Collection {
	t.Helper()
	rec := a.do(http.MethodPost, "/api/v1/collections", body, who)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", rec.Code, rec.Body.String())
	}
	return decode[collection.Collection](t, rec)
}

func picturePart(t *testing.T, data []byte, contentType string) ([]byte, string) {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	part, err := mw.CreatePart(map[string][]string{
		"Content-Disposition": {`form-data; name="file"; filename="p.png"`},
		"Content-Type":        {contentType},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes(), mw.FormDataContentType()
}

func wantCode(t *testing.T, rec *httptest.ResponseRecorder, status int, contains string) {
	t.Helper()
	if rec.Code != status || !strings.Contains(rec.Body.String(), contains) {
		t.Fatalf("got %d %s, want %d with %q", rec.Code, rec.Body.String(), status, contains)
	}
}

const someID = "01940000-0000-7000-8000-000000000001"

func TestCollectionsRequireSession(t *testing.T) {
	a := newAPI(t)
	for _, r := range [][2]string{
		{http.MethodGet, "/api/v1/collections"},
		{http.MethodGet, "/api/v1/collections/" + someID},
		{http.MethodGet, "/api/v1/collections/by-slug/x"},
		{http.MethodPost, "/api/v1/collections"},
		{http.MethodPut, "/api/v1/collections/" + someID},
		{http.MethodDelete, "/api/v1/collections/" + someID},
		{http.MethodPut, "/api/v1/collections/" + someID + "/recipes/" + someID},
		{http.MethodDelete, "/api/v1/collections/" + someID + "/recipes/" + someID},
		{http.MethodPut, "/api/v1/collections/" + someID + "/picture"},
		{http.MethodPatch, "/api/v1/collections/" + someID + "/picture"},
		{http.MethodDelete, "/api/v1/collections/" + someID + "/picture"},
		{http.MethodGet, "/collection-pictures/" + someID + "/" + someID + "/thumb.jpg"},
	} {
		if rec := a.do(r[0], r[1], "", nil); rec.Code != http.StatusUnauthorized {
			t.Errorf("%s %s: %d", r[0], r[1], rec.Code)
		}
	}
}

func TestCollectionLifecycle(t *testing.T) {
	a := newAPI(t)
	mila := a.as(t, "mila")
	c := a.post(t, mila, fmt.Sprintf(`{"title":"Omas Plätzchen","description":"","recipeIds":[%q,%q]}`, a.a, a.b))
	if c.Slug != "omas-plaetzchen" || !c.CanEdit || c.RecipeCount != 2 {
		t.Fatalf("created = %+v", c)
	}
	byID := a.do(http.MethodGet, "/api/v1/collections/"+c.ID, "", mila)
	bySlug := a.do(http.MethodGet, "/api/v1/collections/by-slug/"+c.Slug, "", mila)
	if byID.Code != http.StatusOK || byID.Body.String() != bySlug.Body.String() {
		t.Fatalf("by id %d %s\nby slug %d %s", byID.Code, byID.Body.String(), bySlug.Code, bySlug.Body.String())
	}
	rec := a.do(http.MethodPut, "/api/v1/collections/"+c.ID, fmt.Sprintf(`{"title":"Omas Plätzchen","description":"","recipeIds":[%q,%q]}`, a.b, a.a), mila)
	if got := decode[collection.Collection](t, rec); rec.Code != http.StatusOK || got.Recipes[0].ID != a.b {
		t.Fatalf("reorder: %d %s", rec.Code, rec.Body.String())
	}
	wantCode(t, a.do(http.MethodDelete, "/api/v1/collections/"+c.ID, "", mila), http.StatusNoContent, "")
	wantCode(t, a.do(http.MethodGet, "/api/v1/collections/"+c.ID, "", mila), http.StatusNotFound, "")
}

func TestListCollectionsQuery(t *testing.T) {
	a := newAPI(t)
	mila := a.as(t, "mila")
	a.post(t, mila, fmt.Sprintf(`{"title":"Kekse","description":"","recipeIds":[%q]}`, a.a))
	a.post(t, mila, `{"title":"Suppen","description":"","recipeIds":[]}`)
	page := decode[collection.CollectionPage](t, a.do(http.MethodGet, "/api/v1/collections?q=kekse", "", mila))
	if page.Total != 1 || page.Items[0].Title != "Kekse" {
		t.Fatalf("q: %+v", page)
	}
	page = decode[collection.CollectionPage](t, a.do(http.MethodGet, "/api/v1/collections?page=2&limit=1", "", mila))
	if page.Total != 2 || len(page.Items) != 1 || page.Items[0].Title != "Kekse" {
		t.Fatalf("page 2: %+v", page)
	}
	rec := a.do(http.MethodGet, "/api/v1/collections", "", mila)
	if strings.Contains(rec.Body.String(), "recipeIds") || !strings.Contains(rec.Body.String(), `"locked":false`) {
		t.Fatalf("without members: %s", rec.Body.String())
	}
	rec = a.do(http.MethodGet, "/api/v1/collections?members=true", "", mila)
	if !strings.Contains(rec.Body.String(), `"recipeIds":[]`) || !strings.Contains(rec.Body.String(), `"recipeIds":["`+a.a+`"]`) {
		t.Fatalf("members: %s", rec.Body.String())
	}
	for query, at := range map[string]string{
		"q=" + strings.Repeat("x", 101): "query.q",
		"page=0":                        "query.page",
		"limit=0":                       "query.limit",
		"limit=101":                     "query.limit",
	} {
		wantCode(t, a.do(http.MethodGet, "/api/v1/collections?"+query, "", mila), http.StatusUnprocessableEntity, `"location":"`+at+`"`)
	}
}

func TestInputValidation(t *testing.T) {
	a := newAPI(t)
	mila := a.as(t, "mila")
	c := a.post(t, mila, `{"title":"Kept","description":"","recipeIds":["`+a.a+`"]}`)
	ids := make([]string, 501)
	for i := range ids {
		ids[i] = fmt.Sprintf("%q", someID)
	}
	for _, tc := range []struct{ body, code, at string }{
		{`{"title":"","description":"","recipeIds":[]}`, "too_short", "body.title"},
		{`{"title":" ","description":"","recipeIds":[]}`, "blank", "body.title"},
		{`{"title":"X","description":"","recipeIds":[` + strings.Join(ids, ",") + `]}`, "too_many", "body.recipeIds"},
		{`{"title":"X","description":"","recipeIds":null}`, "", "body.recipeIds"},
		{`{"title":"X","description":"","recipeIds":[],"editPolicy":"x"}`, "not_one_of", "body.editPolicy"},
		{`{"title":"` + strings.Repeat("x", 201) + `","description":"","recipeIds":[]}`, "too_long", "body.title"},
		{`{"title":"X","description":"` + strings.Repeat("x", 2001) + `","recipeIds":[]}`, "too_long", "body.description"},
		{`{"title":"X","recipeIds":[]}`, "required", "body.description"},
		{`{"title":"X","description":"","recipeIds":[],"color":"red"}`, "", "body.color"},
	} {
		for _, r := range [][2]string{{http.MethodPost, "/api/v1/collections"}, {http.MethodPut, "/api/v1/collections/" + c.ID}} {
			rec := a.do(r[0], r[1], tc.body, mila)
			wantCode(t, rec, http.StatusUnprocessableEntity, `"location":"`+tc.at+`"`)
			if !strings.Contains(rec.Body.String(), `"code":"`+tc.code) {
				t.Errorf("%s %s: %s, want code %q", r[0], tc.body[:20], rec.Body.String(), tc.code)
			}
		}
	}
	if got, err := a.svc.ByID(context.Background(), a.sam, c.ID); err != nil || got.Title != "Kept" || got.RecipeCount != 1 {
		t.Fatalf("a refused save changed %+v, %v", got, err)
	}
}

func TestMissingCollectionAnswers404(t *testing.T) {
	a := newAPI(t)
	mila := a.as(t, "mila")
	base := "/api/v1/collections/" + someID
	for _, r := range [][3]string{
		{http.MethodGet, base, ""},
		{http.MethodGet, "/api/v1/collections/by-slug/nope", ""},
		{http.MethodPut, base, `{"title":"X","description":"","recipeIds":[]}`},
		{http.MethodDelete, base, ""},
		{http.MethodPut, base + "/recipes/" + a.a, ""},
		{http.MethodDelete, base + "/recipes/" + a.a, ""},
		{http.MethodPatch, base + "/picture", `{"focus":{"x":0.2,"y":0.2}}`},
		{http.MethodDelete, base + "/picture", ""},
	} {
		if rec := a.do(r[0], r[1], r[2], mila); rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), "collection not found") {
			t.Errorf("%s %s: %d %s", r[0], r[1], rec.Code, rec.Body.String())
		}
	}
}

func TestOnlyTheCreatorChangesThePolicy(t *testing.T) {
	a := newAPI(t)
	c := a.post(t, a.as(t, "mila"), `{"title":"X","description":"","recipeIds":[],"editPolicy":"open"}`)
	jonas, path := a.as(t, "jonas"), "/api/v1/collections/"+c.ID
	wantCode(t, a.do(http.MethodPut, path, `{"title":"X","description":"","recipeIds":[],"editPolicy":"locked"}`, jonas), http.StatusForbidden, `"code":"locked"`)
	wantCode(t, a.do(http.MethodPut, path, `{"title":"Y","description":"","recipeIds":[],"editPolicy":"open"}`, jonas), http.StatusOK, `"editPolicy":"open"`)
}

func TestSmallWrites(t *testing.T) {
	a := newAPI(t)
	ctx := context.Background()
	mila := a.as(t, "mila")
	c := a.post(t, mila, `{"title":"X","description":"","recipeIds":[]}`)
	path := "/api/v1/collections/" + c.ID + "/recipes/"
	for range 2 {
		wantCode(t, a.do(http.MethodPut, path+a.a, "", mila), http.StatusNoContent, "")
	}
	wantCode(t, a.do(http.MethodPut, path+someID, "", mila), http.StatusNotFound, "")
	wantCode(t, a.do(http.MethodPut, "/api/v1/collections/"+someID+"/recipes/"+a.a, "", mila), http.StatusNotFound, "")
	for range 2 {
		wantCode(t, a.do(http.MethodDelete, path+a.a, "", mila), http.StatusNoContent, "")
	}

	ids := insertRecipes(t, a.q, a.sam.ID, collection.MaxRecipes)
	if _, err := a.svc.Update(ctx, c.ID, a.sam, collection.CollectionInput{Title: "X", RecipeIDs: ids}); err != nil {
		t.Fatal(err)
	}
	rec := a.do(http.MethodPut, path+a.a, "", mila)
	wantCode(t, rec, http.StatusUnprocessableEntity, `"code":"too_many"`)
	wantCode(t, rec, http.StatusUnprocessableEntity, `"location":"path.recipeId"`)
}

func TestAddAtAPosition(t *testing.T) {
	a := newAPI(t)
	mila := a.as(t, "mila")
	r := insertRecipes(t, a.q, a.sam.ID, 4)
	c := a.post(t, mila, `{"title":"X","description":"","recipeIds":["`+a.a+`","`+a.b+`"]}`)
	path := "/api/v1/collections/" + c.ID + "/recipes/"
	for _, p := range []string{r[0] + "?position=1", r[1] + "?position=0", r[2] + "?position=999", r[3]} {
		wantCode(t, a.do(http.MethodPut, path+p, "", mila), http.StatusNoContent, "")
	}
	wantCode(t, a.do(http.MethodPut, path+a.a+"?position=-1", "", mila), http.StatusUnprocessableEntity, `"location":"query.position"`)
	got, err := a.svc.ByID(context.Background(), a.sam, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{r[1], a.a, r[0], a.b, r[2], r[3]}; !slices.Equal(recipeIDs(got), want) {
		t.Fatalf("got %v, want %v", recipeIDs(got), want)
	}
}

func TestLockedCollectionAnswers403(t *testing.T) {
	a := newAPI(t)
	c := a.post(t, a.as(t, "mila"), `{"title":"X","description":"","recipeIds":[],"editPolicy":"locked"}`)
	jonas := a.as(t, "jonas")
	base := "/api/v1/collections/" + c.ID
	for _, r := range [][3]string{
		{http.MethodPut, base, `{"title":"Y","description":"","recipeIds":[]}`},
		{http.MethodPut, base + "/recipes/" + a.a, ""},
		{http.MethodDelete, base + "/recipes/" + a.a, ""},
		{http.MethodPatch, base + "/picture", `{"focus":{"x":0.2,"y":0.2}}`},
		{http.MethodDelete, base + "/picture", ""},
		{http.MethodDelete, base, ""},
	} {
		wantCode(t, a.do(r[0], r[1], r[2], jonas), http.StatusForbidden, `"code":"locked"`)
	}
	// The guard answers before the body is read: this one is not even a form.
	rec := send(a.h, http.MethodPut, base+"/picture", []byte("garbage"), "multipart/form-data; boundary=x", jonas)
	wantCode(t, rec, http.StatusForbidden, `"code":"locked"`)
}

func TestPictureRoutes(t *testing.T) {
	a := newAPI(t)
	mila := a.as(t, "mila")
	c := a.post(t, mila, `{"title":"X","description":"","recipeIds":[]}`)
	path := "/api/v1/collections/" + c.ID + "/picture"
	wantCode(t, a.do(http.MethodPatch, path, `{"focus":{"x":0.2,"y":0.8}}`, mila), http.StatusNotFound, "")

	body, ct := picturePart(t, pngBytes(t, 300, 200), "image/png")
	rec := send(a.h, http.MethodPut, path, body, ct, mila)
	got := decode[collection.Collection](t, rec)
	if rec.Code != http.StatusOK || got.Picture.V == nil {
		t.Fatalf("upload: %d %s", rec.Code, rec.Body.String())
	}
	file := send(a.h, http.MethodGet, "/collection-pictures/"+c.ID+"/"+got.Picture.V.ID+"/thumb.jpg", nil, "", mila)
	if file.Code != http.StatusOK || file.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatalf("file: %d %s", file.Code, file.Header().Get("Content-Type"))
	}
	wantCode(t, send(a.h, http.MethodGet, "/collection-pictures/"+c.ID+"/"+got.Picture.V.ID+"/huge.jpg", nil, "", mila), http.StatusNotFound, "")
	wantCode(t, a.do(http.MethodPatch, path, `{"focus":{"x":0.2,"y":0.8}}`, mila), http.StatusOK, `"focus":{"x":0.2,"y":0.8}`)
	wantCode(t, a.do(http.MethodPatch, path, `{"focus":{"x":2,"y":0.5}}`, mila), http.StatusUnprocessableEntity, `"location":"body.focus.x"`)
	wantCode(t, a.do(http.MethodPatch, path, `{"x":0.2,"y":0.8}`, mila), http.StatusUnprocessableEntity, "focus")
	for range 2 {
		wantCode(t, a.do(http.MethodDelete, path, "", mila), http.StatusNoContent, "")
	}
	wantCode(t, send(a.h, http.MethodPut, "/api/v1/collections/"+someID+"/picture", body, ct, mila), http.StatusNotFound, "")
}

func TestPictureUploadRejections(t *testing.T) {
	a := newAPI(t)
	mila := a.as(t, "mila")
	c := a.post(t, mila, `{"title":"X","description":"","recipeIds":[]}`)
	path := "/api/v1/collections/" + c.ID + "/picture"

	text, textCT := picturePart(t, []byte("not a picture"), "image/jpeg")
	declared, declaredCT := picturePart(t, pngBytes(t, 300, 200), "text/plain")
	var none bytes.Buffer
	mw := multipart.NewWriter(&none)
	_ = mw.WriteField("other", "x")
	_ = mw.Close()
	big := make([]byte, image.MaxUploadBytes+1)
	over, overCT := picturePart(t, big, "image/png")
	// Without a declared length, only the reader's own cut can refuse it.
	chunked := func(r *http.Request) {
		mila(r)
		r.ContentLength = -1
	}
	for _, tc := range []struct {
		name   string
		body   []byte
		ct     string
		who    func(*http.Request)
		status int
	}{
		{"text sent as JPEG", text, textCT, mila, http.StatusUnsupportedMediaType},
		{"declared as text", declared, declaredCT, mila, http.StatusUnprocessableEntity},
		{"no file part", none.Bytes(), mw.FormDataContentType(), mila, http.StatusUnprocessableEntity},
		{"declared length over the limit", big, overCT, mila, http.StatusRequestEntityTooLarge},
		{"chunked over the limit", over, overCT, chunked, http.StatusRequestEntityTooLarge},
	} {
		if rec := send(a.h, http.MethodPut, path, tc.body, tc.ct, tc.who); rec.Code != tc.status {
			t.Errorf("%s: %d %s, want %d", tc.name, rec.Code, rec.Body.String(), tc.status)
		}
	}
	if got, err := a.svc.ByID(context.Background(), a.sam, c.ID); err != nil || got.Picture.V != nil {
		t.Fatalf("a refused upload left %+v, %v", got.Picture.V, err)
	}
}

func TestTokenScopes(t *testing.T) {
	a := newAPI(t)
	c := a.post(t, a.as(t, "mila"), `{"title":"X","description":"","recipeIds":[]}`)
	read, write, del := a.token(t, auth.ScopeRecipesRead), a.token(t, auth.ScopeRecipesWrite), a.token(t, auth.ScopeRecipesDelete)
	wantCode(t, a.do(http.MethodGet, "/api/v1/collections/"+c.ID, "", read), http.StatusOK, "")
	wantCode(t, a.do(http.MethodPost, "/api/v1/collections", `{"title":"Y","description":"","recipeIds":[]}`, read), http.StatusForbidden, "")
	wantCode(t, a.do(http.MethodPost, "/api/v1/collections", `{"title":"Y","description":"","recipeIds":[]}`, write), http.StatusCreated, "")

	base := "/api/v1/collections/" + c.ID
	picture, pictureCT := picturePart(t, pngBytes(t, 300, 200), "image/png")
	for _, r := range []struct {
		method, path, body, ct string
		status                 int
	}{
		{http.MethodPut, base, `{"title":"X","description":"","recipeIds":[]}`, "application/json", http.StatusOK},
		{http.MethodPut, base + "/recipes/" + a.a, "", "", http.StatusNoContent},
		{http.MethodDelete, base + "/recipes/" + a.a, "", "", http.StatusNoContent},
		{http.MethodPut, base + "/picture", string(picture), pictureCT, http.StatusOK},
		{http.MethodPatch, base + "/picture", `{"focus":{"x":0.2,"y":0.8}}`, "application/json", http.StatusOK},
	} {
		wantCode(t, send(a.h, r.method, r.path, []byte(r.body), r.ct, read), http.StatusForbidden, auth.ScopeRecipesWrite)
		wantCode(t, send(a.h, r.method, r.path, []byte(r.body), r.ct, write), r.status, "")
	}
	stored, err := a.svc.ByID(context.Background(), a.sam, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	file := "/collection-pictures/" + c.ID + "/" + stored.Picture.V.ID + "/thumb.jpg"
	wantCode(t, a.do(http.MethodGet, file, "", read), http.StatusOK, "")
	// Write alone does not read: neither the file nor the collection.
	wantCode(t, a.do(http.MethodGet, file, "", write), http.StatusForbidden, auth.ScopeRecipesRead)
	wantCode(t, a.do(http.MethodGet, base, "", write), http.StatusForbidden, auth.ScopeRecipesRead)
	wantCode(t, a.do(http.MethodDelete, base+"/picture", "", read), http.StatusForbidden, auth.ScopeRecipesWrite)
	wantCode(t, a.do(http.MethodDelete, base+"/picture", "", write), http.StatusNoContent, "")

	wantCode(t, a.do(http.MethodDelete, "/api/v1/collections/"+c.ID, "", write), http.StatusForbidden, "")
	wantCode(t, a.do(http.MethodDelete, "/api/v1/collections/"+c.ID, "", del), http.StatusNoContent, "")
}
