package share

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"reflect"
	"strconv"
	"strings"

	"github.com/danielgtaylor/huma/v2"

	"github.com/s-frei/rezepte/service/internal/avatar"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/httpserver"
	"github.com/s-frei/rezepte/service/internal/image"
	"github.com/s-frei/rezepte/service/internal/preview"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/user"
)

// notAvailable is the one answer every public route gives for a link that
// serves nothing - unknown, revoked, paused, limited or expired alike - so a
// stranger holding a token learns nothing about why.
const notAvailable = "not available"

// errNotAvailable is every public route's 404, so no answer tells a
// stranger which case they hit.
func errNotAvailable() error { return httpserver.PublicNotFound(notAvailable) }

// PublicImage is a photo of a publicly shared recipe or of one it links. Its files are served at
// /public-images/{token}/{id}/{thumb|detail|original}.jpg.
type PublicImage struct {
	ID     string            `json:"id"`
	Width  int               `json:"width" doc:"Width of the original variant in pixels"`
	Height int               `json:"height" doc:"Height of the original variant in pixels"`
	Focus  recipe.ImageFocus `json:"focus"`
}

// PublicIngredient is an ingredient line as a stranger reads it. A line that
// links a recipe names it by its key among the shown ones.
type PublicIngredient struct {
	Quantity       *float64        `json:"quantity" nullable:"true"`
	Unit           *string         `json:"unit" nullable:"true"`
	Name           string          `json:"name"`
	Note           *string         `json:"note" nullable:"true"`
	LinkedRecipeID *string         `json:"linkedRecipeId,omitempty" required:"false" nullable:"true" doc:"A key into linkedRecipes, not a recipe id. Absent with linkedAs set, the linked recipe is not shown here."`
	LinkedAs       recipe.LinkForm `json:"linkedAs,omitempty" required:"false" enum:"recipes,servings" doc:"What the quantity of a linked line counts: whole recipes or servings"`
}

// PublicIngredientGroup is a named (or unnamed) group of PublicIngredients.
type PublicIngredientGroup struct {
	Name        *string            `json:"name" nullable:"true"`
	Ingredients []PublicIngredient `json:"ingredients" nullable:"false"`
}

// PublicLinkedRecipe is a recipe the shared one links, as much of it as the
// page unfolds. Its own links carry no key: a stranger gets one level.
type PublicLinkedRecipe struct {
	ID               string                  `json:"id" doc:"The key ingredient lines name it by, not a recipe id"`
	Title            string                  `json:"title"`
	Servings         int                     `json:"servings"`
	TotalMinutes     *int                    `json:"totalMinutes" nullable:"true"`
	IngredientGroups []PublicIngredientGroup `json:"ingredientGroups" nullable:"false"`
	Steps            []recipe.Step           `json:"steps" nullable:"false"`
	Images           []PublicImage           `json:"images" nullable:"false"`
}

// PublicRecipe is what a public link shows: the recipe's content and nothing
// about the instance it lives in - no ids, people, permissions, favorites or
// timestamps - plus whether the owner wants Rezepte named at the page's foot,
// and the sharer's name, color and picture only while the owner lets the
// page name them, since the page has no session to read the settings with. It is its own type, built field by field, never recipe.Recipe:
// a field added there must not reach a stranger by accident.
type PublicRecipe struct {
	Title            string                  `json:"title"`
	Description      string                  `json:"description"`
	Servings         int                     `json:"servings"`
	PrepMinutes      *int                    `json:"prepMinutes" nullable:"true"`
	CookMinutes      *int                    `json:"cookMinutes" nullable:"true"`
	SourceURL        *string                 `json:"sourceUrl" nullable:"true"`
	SourceName       *string                 `json:"sourceName" nullable:"true"`
	Tags             []string                `json:"tags" nullable:"false"`
	IngredientGroups []PublicIngredientGroup `json:"ingredientGroups" nullable:"false"`
	Steps            []recipe.Step           `json:"steps" nullable:"false"`
	Images           []PublicImage           `json:"images" nullable:"false"`
	CoverImageID     *string                 `json:"coverImageId" nullable:"true"`
	LinkedRecipes    []PublicLinkedRecipe    `json:"linkedRecipes" nullable:"false" doc:"The recipes its ingredient lines link, each once, one level deep"`
	Attribution      bool                    `json:"attribution" doc:"Whether the page names Rezepte, with a link to the project, at its foot"`
	SharedBy         *Sharer                 `json:"sharedBy,omitempty" required:"false" doc:"The member who shared the recipe, only while the owner lets public pages name them (publicShareSharer)"`
}

// Sharer is the member behind a public link as a stranger may see them: a
// name, a color for an initial and, when they have one, their picture at a
// share-scoped address - never an id.
type Sharer struct {
	DisplayName string `json:"displayName"`
	Color       string `json:"color" enum:"amber,clay,rose,plum,sage,olive,teal,slate"`
	AvatarURL   string `json:"avatarUrl,omitempty" required:"false" doc:"The sharer's picture, served at /public-images/{token}/sharer.jpg; absent when they have none"`
}

// toPublic copies the content of the recipe and of those it links into a
// PublicRecipe. The linked ones get keys instead of their ids.
func toPublic(r recipe.Recipe) PublicRecipe {
	tags := r.Tags
	if tags == nil {
		tags = []string{}
	}
	keys := make(map[string]string, len(r.LinkedRecipes))
	linked := make([]PublicLinkedRecipe, len(r.LinkedRecipes))
	for i, l := range r.LinkedRecipes {
		keys[l.ID] = strconv.Itoa(i + 1)
		linked[i] = PublicLinkedRecipe{
			ID:               keys[l.ID],
			Title:            l.Title,
			Servings:         l.Servings,
			TotalMinutes:     l.TotalMinutes,
			IngredientGroups: publicGroups(l.IngredientGroups, nil),
			Steps:            l.Steps,
			Images:           publicImages(l.Images),
		}
	}
	return PublicRecipe{
		Title:            r.Title,
		Description:      r.Description,
		Servings:         r.Servings,
		PrepMinutes:      r.PrepMinutes,
		CookMinutes:      r.CookMinutes,
		SourceURL:        r.SourceURL,
		SourceName:       r.SourceName,
		Tags:             tags,
		IngredientGroups: publicGroups(r.IngredientGroups, keys),
		Steps:            r.Steps,
		Images:           publicImages(r.Images),
		CoverImageID:     r.CoverImageID,
		LinkedRecipes:    linked,
	}
}

// publicGroups copies the lines, naming a linked recipe by its key in keys.
// One without a key keeps its form, which words its amount, and no more: a
// stranger does not learn whether it was deleted or is one level too deep.
func publicGroups(groups []recipe.IngredientGroup, keys map[string]string) []PublicIngredientGroup {
	out := make([]PublicIngredientGroup, len(groups))
	for g, group := range groups {
		lines := make([]PublicIngredient, len(group.Ingredients))
		for i, ing := range group.Ingredients {
			lines[i] = PublicIngredient{Quantity: ing.Quantity, Unit: ing.Unit, Name: ing.Name, Note: ing.Note, LinkedAs: ing.LinkedAs}
			if key, ok := keys[recipe.Deref(ing.LinkedRecipeID)]; ok {
				lines[i].LinkedRecipeID = &key
			}
		}
		out[g] = PublicIngredientGroup{Name: group.Name, Ingredients: lines}
	}
	return out
}

func publicImages(images []recipe.Image) []PublicImage {
	out := make([]PublicImage, len(images))
	for i, im := range images {
		out[i] = PublicImage{ID: im.ID, Width: im.Width, Height: im.Height, Focus: im.Focus}
	}
	return out
}

type publicInput struct {
	Token string `path:"token" doc:"The token of the public link, the last segment of /s/{token}"`
}

type publicImageInput struct {
	Token   string `path:"token" doc:"The token of the public link, the last segment of /s/{token}"`
	ImageID string `path:"imageId"`
	File    string `path:"file" doc:"thumb.jpg, detail.jpg or original.jpg"`
}

type publicOutput struct {
	Body PublicRecipe
}

// publicHeaders is what every public route answers with, success or not: no
// Referer leaves the page (the token is in its address), search engines do
// not index it, and nothing caches it without asking again - a revoked link
// must stop showing the recipe at once.
var publicHeaders = [...][2]string{
	{"Referrer-Policy", "no-referrer"},
	{"X-Robots-Tag", "noindex"},
	{"Cache-Control", "private, no-cache"},
}

func setPublicHeaders(h http.Header) {
	for _, kv := range publicHeaders {
		h.Set(kv[0], kv[1])
	}
}

// ShellHeaders is the httpserver.ShellHeaderFunc for the pages whose address
// holds a token: the app shell for /s/... and /unsubscribe gets the public
// headers.
func ShellHeaders(r *http.Request, h http.Header) {
	if r.URL.Path == "/s" || strings.HasPrefix(r.URL.Path, "/s/") || r.URL.Path == "/unsubscribe" {
		setPublicHeaders(h)
	}
}

// RegisterPublic installs get-public-recipe, the recipe behind a public link.
// It declares no Security, so auth.Middleware lets it through without a
// session; the token is the whole authorization.
func RegisterPublic(api huma.API, svc *Service, recipes *recipe.Service, images *image.Service, avatars *avatar.Service) {
	// The body schema is given inline rather than as a $ref: huma's schema
	// link transformer adds a "$schema" field and a Link header to every
	// response whose schema is a $ref, which would put a key into the public
	// response that PublicRecipe does not declare, pointing at a schema
	// route that needs a session.
	body := api.OpenAPI().Components.Schemas.Schema(reflect.TypeFor[PublicRecipe](), false, "")
	huma.Register(api, huma.Operation{
		OperationID: "get-public-recipe",
		Method:      http.MethodGet,
		Path:        "/api/v1/public/shares/{token}",
		Summary:     "Read the recipe behind a public link",
		Description: "No session needed. A link that is unknown, revoked, paused, limited by the maximum lifetime or expired answers 404 alike.",
		Tags:        []string{"public"},
		Errors:      []int{404},
		Responses: map[string]*huma.Response{
			"200": {Content: map[string]*huma.MediaType{"application/json": {Schema: body}}},
		},
		Middlewares: huma.Middlewares{withPublicHeaders},
	}, func(ctx context.Context, in *publicInput) (*publicOutput, error) {
		recipeID, ok, err := svc.Resolve(ctx, in.Token)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, errNotAvailable()
		}
		r, err := recipes.PageByID(ctx, recipeID)
		if errors.Is(err, recipe.ErrNotFound) {
			return nil, errNotAvailable()
		}
		if err != nil {
			return nil, err
		}
		st, err := svc.settings.Get(ctx)
		if err != nil {
			return nil, fmt.Errorf("get settings: %w", err)
		}
		body := toPublic(r)
		body.Attribution = st.PublicShareAttribution
		if st.PublicShareSharer {
			if body.SharedBy, err = svc.sharer(ctx, in.Token); err != nil {
				return nil, err
			}
		}
		return &publicOutput{Body: body}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "get-public-image-file",
		Method:      http.MethodGet,
		Path:        "/public-images/{token}/{imageId}/{file}",
		Summary:     "Read a photo of the recipe behind a public link, or of one it links",
		Description: "No session needed, like get-public-recipe. A photo of a recipe the shared one does not link itself, one removed from its recipe, an unknown size and a link that serves nothing answer 404 alike.",
		Tags:        []string{"public"},
		Errors:      []int{404},
		Responses:   image.JPEGResponses,
		Middlewares: huma.Middlewares{withPublicHeaders},
	}, func(ctx context.Context, in *publicImageInput) (*huma.StreamResponse, error) {
		f, err := svc.openPublicImage(ctx, images, in.Token, in.ImageID, in.File)
		if err != nil {
			if !errors.Is(err, errNotServed) {
				svc.logger.Warn("share: public image failed", "err", err)
			}
			return nil, errNotAvailable()
		}
		// Cache-Control is publicHeaders' own.
		return image.JPEG(f, ""), nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "get-public-sharer-avatar",
		Method:      http.MethodGet,
		Path:        "/public-images/{token}/sharer.jpg",
		Summary:     "Read the picture of who shared the recipe behind a public link",
		Description: "No session needed, like get-public-recipe. Only while the owner lets public pages name the sharer (publicShareSharer) and the sharer has a picture; otherwise, and for a link that serves nothing, 404 alike.",
		Tags:        []string{"public"},
		Errors:      []int{404},
		Responses:   image.JPEGResponses,
		Middlewares: huma.Middlewares{withPublicHeaders},
	}, func(ctx context.Context, in *publicInput) (*huma.StreamResponse, error) {
		f, err := svc.openSharerAvatar(ctx, avatars, in.Token)
		if err != nil {
			if !errors.Is(err, errNotServed) {
				svc.logger.Warn("share: public sharer picture failed", "err", err)
			}
			return nil, errNotAvailable()
		}
		// Cache-Control is publicHeaders' own: revalidated on every use, so
		// a revoke or the switch going off stops the picture at once.
		return image.JPEG(f, ""), nil
	})
}

// sharer is the member who created the link token; nil when the link is
// gone by now.
func (s *Service) sharer(ctx context.Context, token string) (*Sharer, error) {
	u, err := s.sharerUser(ctx, token)
	if u == nil || err != nil {
		return nil, err
	}
	sh := &Sharer{DisplayName: u.DisplayName, Color: string(u.Color)}
	if u.AvatarID != nil {
		sh.AvatarURL = "/public-images/" + url.PathEscape(token) + "/sharer.jpg"
	}
	return sh, nil
}

func (s *Service) sharerUser(ctx context.Context, token string) (*user.User, error) {
	row, err := s.q.GetShareByToken(ctx, token)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get share by token: %w", err)
	}
	u, err := s.users.ByID(ctx, row.CreatedBy)
	if errors.Is(err, user.ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get sharer: %w", err)
	}
	return &u, nil
}

// openSharerAvatar opens the sharer's picture while the link serves, the
// owner lets public pages name the sharer and the sharer has a picture -
// the one way a face reaches a stranger.
func (s *Service) openSharerAvatar(ctx context.Context, avatars *avatar.Service, token string) (*os.File, error) {
	_, ok, err := s.Resolve(ctx, token)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, errNotServed
	}
	st, err := s.settings.Get(ctx)
	if err != nil {
		return nil, fmt.Errorf("get settings: %w", err)
	}
	if !st.PublicShareSharer {
		return nil, errNotServed
	}
	u, err := s.sharerUser(ctx, token)
	if err != nil {
		return nil, err
	}
	if u == nil || u.AvatarID == nil {
		return nil, errNotServed
	}
	f, err := avatars.Open(u.ID, *u.AvatarID)
	if errors.Is(err, os.ErrNotExist) {
		return nil, errNotServed
	}
	return f, err
}

// withPublicHeaders sets publicHeaders on every answer of a public
// operation. A middleware rather than output headers, so the 404 carries
// them too.
func withPublicHeaders(ctx huma.Context, next func(huma.Context)) {
	for _, kv := range publicHeaders {
		ctx.SetHeader(kv[0], kv[1])
	}
	next(ctx)
}

// errNotServed is openPublicImage's answer for every request the link does
// not cover, as opposed to a failure worth logging.
var errNotServed = errors.New("not served")

func (s *Service) openPublicImage(ctx context.Context, images *image.Service, token, imageID, file string) (*os.File, error) {
	variant, ok := strings.CutSuffix(file, ".jpg")
	if !ok {
		return nil, errNotServed
	}
	recipeID, ok, err := s.Resolve(ctx, token)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, errNotServed
	}
	// The row, not only the file: a photo removed from the recipe is gone
	// from the link even if its files have not been cleaned up yet, and so
	// are those of a recipe it no longer links.
	img, err := s.q.GetPublicImage(ctx, sqlc.GetPublicImageParams{RecipeID: recipeID, ID: imageID})
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, errNotServed
		}
		return nil, fmt.Errorf("get image %s: %w", imageID, err)
	}
	f, err := images.Open(img.RecipeID, img.ID, variant)
	if errors.Is(err, image.ErrNotFound) {
		return nil, errNotServed
	}
	if err != nil {
		return nil, err
	}
	return f, nil
}

// ForRequest returns the link preview for the public share page /s/{token},
// or nil for any other page and for a link that serves nothing. It is the
// httpserver.PreviewFunc main.go puts ahead of the internal link previews; a
// failure falls back to the app's own preview and is logged.
func (s *Service) ForRequest(r *http.Request) *httpserver.LinkPreview {
	token, ok := strings.CutPrefix(r.URL.Path, "/s/")
	if !ok || token == "" || strings.Contains(token, "/") {
		return nil
	}
	p, err := s.previewFor(r.Context(), token)
	if err != nil {
		s.logger.Warn("share: link preview failed", "err", err)
		return nil
	}
	return p
}

func (s *Service) previewFor(ctx context.Context, token string) (*httpserver.LinkPreview, error) {
	recipeID, ok, err := s.Resolve(ctx, token)
	if err != nil || !ok {
		return nil, err
	}
	rec, err := s.q.GetRecipe(ctx, recipeID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get recipe %s: %w", recipeID, err)
	}
	p := &httpserver.LinkPreview{
		URL:         "/s/" + url.PathEscape(token),
		Title:       rec.Title,
		Description: preview.Summary(rec.Description),
	}
	if rec.CoverImageID == nil {
		return p, nil
	}
	img, err := s.q.GetImage(ctx, sqlc.GetImageParams{RecipeID: rec.ID, ID: *rec.CoverImageID})
	if err != nil {
		return nil, fmt.Errorf("get cover of %s: %w", rec.ID, err)
	}
	p.Image = "/public-images/" + url.PathEscape(token) + "/" + url.PathEscape(img.ID) + "/thumb.jpg"
	p.ImageWidth, p.ImageHeight = image.ThumbSize(int(img.Width), int(img.Height))
	p.ImageType = "image/jpeg"
	p.ImageAlt = rec.Title
	return p, nil
}
