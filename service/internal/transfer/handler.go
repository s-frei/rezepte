package transfer

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"reflect"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"

	"github.com/s-frei/rezepte/service/internal/auth"
	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/user"
)

type exportInput struct {
	Body struct {
		RecipeIDs []string `json:"recipeIds" minItems:"1" maxItems:"500" uniqueItems:"true" nullable:"false"`
		// CollectionIDs absent and [] differ: absent carries every
		// collection holding an exported recipe, [] none.
		CollectionIDs *[]string `json:"collectionIds,omitempty" required:"false" maxItems:"100" uniqueItems:"true" doc:"The collections to carry; those holding none of the recipes are left out. Absent: every collection holding one of them, refused above 100. Empty: none."`
	}
}

type importInput struct {
	Linked []string `query:"linked,explode" doc:"A recipe here that stands for a folder of the export the zip lacks, such as one an earlier request imported: the folder, a colon and the recipe's id (yeast-dough:0190…), one parameter each. A line that links its folder then links that recipe; a line that links a folder neither named here nor in the zip arrives without the link and is listed in unlinked, as does one whose recipe was deleted since."`
}

// outside are the recipes the request names for the export's other folders. An
// id holds no colon, a folder may.
func (in *importInput) outside() (map[string]string, error) {
	out := make(map[string]string, len(in.Linked))
	for _, l := range in.Linked {
		i := strings.LastIndex(l, ":")
		if i < 1 || i == len(l)-1 {
			return nil, huma.Error422UnprocessableEntity("validation failed", problem.At("query.linked", problem.Invalid, "expected <folder>:<recipe id>"))
		}
		out[l[:i]] = l[i+1:]
	}
	return out, nil
}

type importOutput struct {
	Body struct {
		Created []CreatedRecipe `json:"created" nullable:"false"`
		// Collections is empty for an archive without collections.json.
		Collections []ImportCollection `json:"collections" nullable:"false"`
	}
}

type spooledKey struct{}

// InputValidator validates against the schema huma registered for
// recipe.Input, so an import enforces the same rules as POST /recipes.
// It must be called after recipe.Register, which registers that schema.
func InputValidator(api huma.API) Validator { return validator[recipe.Input](api) }

// CollectionValidator is InputValidator for collection.CollectionInput,
// the rules of POST /collections; call it after collection.Register.
func CollectionValidator(api huma.API) Validator {
	return validator[collection.CollectionInput](api)
}

func validator[T any](api huma.API) Validator {
	registry := api.OpenAPI().Components.Schemas
	schema := registry.Schema(reflect.TypeFor[T](), true, "")
	return func(raw map[string]any) []*huma.ErrorDetail {
		res := &huma.ValidateResult{}
		huma.Validate(registry, schema, huma.NewPathBuffer([]byte("body"), len("body")), huma.ModeWriteToServer, raw, res)
		out := make([]*huma.ErrorDetail, 0, len(res.Errors))
		for _, e := range res.Errors {
			if d, ok := errors.AsType[*huma.ErrorDetail](e); ok {
				out = append(out, d)
			}
		}
		return out
	}
}

// Register adds the export and import operations. Both are for
// administrators only, whether the caller holds a session or a token.
func Register(api huma.API, svc *Service) {
	huma.Register(api, huma.Operation{
		OperationID: "export-recipes",
		Method:      http.MethodPost,
		Path:        "/api/v1/export",
		Summary:     "Export recipes with their photos and collections as a zip",
		Tags:        []string{"transfer"},
		Security:    auth.Protected(auth.ScopeRecipesRead),
		Errors:      []int{403, 404, 422},
		Responses: map[string]*huma.Response{"200": {
			Description: "The zip, one folder per recipe, and collections.json with the collections' pictures at the root when it carries any",
			Content:     map[string]*huma.MediaType{"application/zip": {Schema: &huma.Schema{Type: "string", Format: "binary"}}},
		}},
	}, func(ctx context.Context, in *exportInput) (*huma.StreamResponse, error) {
		u, err := auth.RequireRole(ctx, user.RoleAdmin)
		if err != nil {
			return nil, err
		}
		f, err := svc.Export(ctx, in.Body.RecipeIDs, in.Body.CollectionIDs, u.Locale)
		switch {
		case errors.Is(err, recipe.ErrNotFound):
			return nil, huma.Error404NotFound("recipe not found")
		case errors.Is(err, collection.ErrNotFound):
			return nil, huma.Error404NotFound("collection not found")
		case errors.Is(err, ErrTooManyCollections):
			msg := "the recipes are in more than 100 collections; choose them in collectionIds"
			return nil, huma.Error422UnprocessableEntity(msg, problem.Limited("body.collectionIds", problem.TooMany, maxCollections, msg))
		}
		if err != nil {
			return nil, err
		}
		return &huma.StreamResponse{Body: func(hctx huma.Context) {
			defer os.Remove(f.Name())
			defer f.Close()
			r, w := humago.Unwrap(hctx)
			w.Header().Set("Content-Type", "application/zip")
			w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="rezepte-%s.zip"`, time.Now().Format(time.DateOnly)))
			// ServeContent sets the exact Content-Length from the file.
			http.ServeContent(w, r, "", time.Time{}, f)
		}}, nil
	})

	// The import input has neither Body nor RawBody, and the request body's
	// schema is a binary string, so huma never reads the body (verified in
	// v2.40.0: processInputType leaves hasInputBody false). spoolBody streams
	// it to a temp file instead of holding up to 1 GiB in memory.
	huma.Register(api, huma.Operation{
		OperationID: "import-recipes",
		Method:      http.MethodPost,
		Path:        "/api/v1/import",
		Summary:     "Import recipes and collections from an export zip (at most 1 GiB)",
		Description: "Creates the recipes, all or none; then writes each collection of collections.json on its own and answers its outcome. " +
			"A collection whose slug exists gains the recipes it lacks at the end. A zip with created.json and no recipe folder writes only the collections it selects, " +
			"resolving folders through its recipes map.",
		Tags:          []string{"transfer"},
		Security:      auth.Protected(auth.ScopeRecipesWrite),
		DefaultStatus: http.StatusCreated,
		RequestBody: &huma.RequestBody{
			Required: true,
			Content:  map[string]*huma.MediaType{"application/zip": {Schema: &huma.Schema{Type: "string", Format: "binary"}}},
		},
		Middlewares: huma.Middlewares{spoolBody(api, svc.tmpDir)},
		Errors:      []int{403, 413, 422},
	}, func(ctx context.Context, in *importInput) (*importOutput, error) {
		u, err := auth.RequireRole(ctx, user.RoleAdmin)
		if err != nil {
			return nil, err
		}
		outside, err := in.outside()
		if err != nil {
			return nil, err
		}
		f, ok := ctx.Value(spooledKey{}).(*os.File)
		if !ok {
			return nil, problem.Refuse(problem.Required, "empty body")
		}
		info, err := f.Stat()
		if err != nil {
			return nil, fmt.Errorf("stat import: %w", err)
		}
		res, err := svc.Import(ctx, u, f, info.Size(), outside)
		// errors.As, not a type switch: a failed rollback joins its delete
		// error to the *Error, and the file is still what was wrong.
		if te, ok := errors.AsType[*Error](err); ok {
			d := problem.At(te.Location, problem.UnreadableFile, te.Msg)
			if te.Detail != nil {
				// A schema error or a refused link keeps its code and limit;
				// the location is the path inside the zip, then the field.
				d.Code, d.Limit = te.Detail.Code, te.Detail.Limit
			}
			return nil, huma.Error422UnprocessableEntity("the file cannot be imported", d)
		}
		if err != nil {
			return nil, err
		}
		out := &importOutput{}
		out.Body.Created, out.Body.Collections = res.Created, res.Collections
		return out, nil
	})
}

// spoolBody copies the request body into a temp file, which archive/zip
// needs to seek in, and removes it after the operation. A declared length
// above the cap is refused before reading; http.MaxBytesReader stops a
// chunked or lying client.
func spoolBody(api huma.API, dir string) func(ctx huma.Context, next func(huma.Context)) {
	return func(ctx huma.Context, next func(huma.Context)) {
		// Refuse a non-admin before reading a byte, so a member (or a
		// member's token) cannot make the server spool 1 GiB. The handler
		// checks again; this is the cheap early exit. The API middleware
		// (auth.Middleware) has already run and put the caller in the context.
		u, ok := auth.UserFrom(ctx.Context())
		if !ok {
			_ = huma.WriteErr(api, ctx, http.StatusUnauthorized, "authentication required")
			return
		}
		if !u.Role.IsAdmin() {
			_ = huma.WriteErr(api, ctx, http.StatusForbidden, "admin role required", problem.At("", problem.RoleRequired, "admin role required"))
			return
		}
		r, w := humago.Unwrap(ctx)
		if r.ContentLength > maxImportBytes {
			_ = huma.WriteErr(api, ctx, http.StatusRequestEntityTooLarge, "import larger than 1 GiB", problem.Limited("body", problem.FileTooLarge, maxImportBytes, "import larger than 1 GiB"))
			return
		}
		f, err := os.CreateTemp(dir, "import-*.zip")
		if err != nil {
			_ = huma.WriteErr(api, ctx, http.StatusInternalServerError, "cannot store the upload")
			return
		}
		defer os.Remove(f.Name())
		defer f.Close()
		_, err = io.Copy(f, http.MaxBytesReader(w, r.Body, maxImportBytes))
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
			_ = huma.WriteErr(api, ctx, http.StatusRequestEntityTooLarge, "import larger than 1 GiB", problem.Limited("body", problem.FileTooLarge, maxImportBytes, "import larger than 1 GiB"))
			return
		}
		if err != nil {
			_ = huma.WriteErr(api, ctx, http.StatusBadRequest, "cannot read the upload", problem.At("body", problem.UnreadableFile, "cannot read the upload"))
			return
		}
		next(huma.WithValue(ctx, spooledKey{}, f))
	}
}
