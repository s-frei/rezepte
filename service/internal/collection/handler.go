package collection

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/danielgtaylor/huma/v2"

	"github.com/s-frei/rezepte/service/internal/auth"
	"github.com/s-frei/rezepte/service/internal/image"
	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/recipe"
)

type listInput struct {
	Query   string `query:"q" maxLength:"100" doc:"Every word must occur in the title or the description"`
	Members bool   `query:"members" doc:"Add every card's recipeIds, in order"`
	Page    int    `query:"page" minimum:"1" default:"1" doc:"1-based page number"`
	Limit   int    `query:"limit" minimum:"1" maximum:"100" default:"24" doc:"Page size"`
}

type pageOutput struct{ Body CollectionPage }

type idInput struct {
	ID string `path:"id"`
}

type slugInput struct {
	Slug string `path:"slug"`
}

type collectionOutput struct{ Body Collection }

type createInput struct{ Body CollectionInput }

type updateInput struct {
	ID   string `path:"id"`
	Body CollectionInput
}

type memberInput struct {
	ID       string `path:"id"`
	RecipeID string `path:"recipeId"`
}

type addMemberInput struct {
	ID       string `path:"id"`
	RecipeID string `path:"recipeId"`
	// The default is MaxRecipes, which no index reaches.
	Position int `query:"position" minimum:"0" default:"500" doc:"The recipe's 0-based index in the collection's recipes; the ones from there on move back by one. Absent or past the last: the end."`
}

type pictureForm struct {
	File huma.FormFile `form:"file" contentType:"image/jpeg,image/png,image/webp" required:"true"`
}

type pictureInput struct {
	ID      string `path:"id"`
	RawBody huma.MultipartFormFiles[pictureForm]
}

type focusInput struct {
	ID   string `path:"id"`
	Body image.FocusInput
}

type fileInput struct {
	CollectionID string `path:"collectionId"`
	PictureID    string `path:"pictureId"`
	File         string `path:"file" doc:"thumb.jpg, detail.jpg or original.jpg; anything else is a 404"`
}

type noContent struct{}

// Register installs the collection operations onto api: list, read by id
// or slug, create, update, delete, the one-recipe add and remove, the
// picture and its file route. Reads take a session or recipes:read, writes
// recipes:write, the delete recipes:delete.
func Register(api huma.API, svc *Service) {
	tags := []string{"collections"}
	read, write := auth.Protected(auth.ScopeRecipesRead), auth.Protected(auth.ScopeRecipesWrite)

	huma.Register(api, huma.Operation{
		OperationID: "list-collections", Method: http.MethodGet, Path: "/api/v1/collections",
		Summary: "List and search collections", Description: "Newest created first.",
		Tags: tags, Security: read,
	}, func(ctx context.Context, in *listInput) (*pageOutput, error) {
		u, _ := auth.UserFrom(ctx)
		page, err := svc.List(ctx, u, ListParams{Query: in.Query, Members: in.Members, Page: in.Page, Limit: in.Limit})
		if err != nil {
			return nil, err
		}
		return &pageOutput{Body: page}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "get-collection", Method: http.MethodGet, Path: "/api/v1/collections/{id}",
		Summary: "Get a collection by id", Tags: tags, Security: read, Errors: []int{404},
	}, func(ctx context.Context, in *idInput) (*collectionOutput, error) {
		u, _ := auth.UserFrom(ctx)
		return answer(svc.ByID(ctx, u, in.ID))
	})

	huma.Register(api, huma.Operation{
		OperationID: "get-collection-by-slug", Method: http.MethodGet, Path: "/api/v1/collections/by-slug/{slug}",
		Summary: "Get a collection by slug", Tags: tags, Security: read, Errors: []int{404},
	}, func(ctx context.Context, in *slugInput) (*collectionOutput, error) {
		u, _ := auth.UserFrom(ctx)
		return answer(svc.BySlug(ctx, u, in.Slug))
	})

	huma.Register(api, huma.Operation{
		OperationID: "create-collection", Method: http.MethodPost, Path: "/api/v1/collections",
		Summary:     "Create a collection",
		Description: "Repeated recipe ids and ids no recipe has are dropped; the answer shows what was kept.",
		Tags:        tags, Security: write, DefaultStatus: http.StatusCreated, Errors: []int{422},
	}, func(ctx context.Context, in *createInput) (*collectionOutput, error) {
		u, err := auth.CurrentUser(ctx)
		if err != nil {
			return nil, err
		}
		return answer(svc.Create(ctx, u, in.Body))
	})

	huma.Register(api, huma.Operation{
		OperationID: "update-collection", Method: http.MethodPut, Path: "/api/v1/collections/{id}",
		Summary:     "Update a collection",
		Description: "Replaces the title, the description and the recipes in their order; the slug stays. Without editPolicy the stored one stays.",
		Tags:        tags, Security: write, Errors: []int{403, 404, 422},
	}, func(ctx context.Context, in *updateInput) (*collectionOutput, error) {
		u, err := auth.CurrentUser(ctx)
		if err != nil {
			return nil, err
		}
		return answer(svc.Update(ctx, in.ID, u, in.Body))
	})

	huma.Register(api, huma.Operation{
		OperationID: "delete-collection", Method: http.MethodDelete, Path: "/api/v1/collections/{id}",
		Summary: "Delete a collection", Description: "Never deletes a recipe.",
		Tags: tags, Security: auth.Protected(auth.ScopeRecipesDelete), DefaultStatus: http.StatusNoContent, Errors: []int{403, 404},
	}, func(ctx context.Context, in *idInput) (*noContent, error) {
		u, err := auth.CurrentUser(ctx)
		if err != nil {
			return nil, err
		}
		return none(svc.Delete(ctx, in.ID, u), "")
	})

	huma.Register(api, huma.Operation{
		OperationID: "add-collection-recipe", Method: http.MethodPut, Path: "/api/v1/collections/{id}/recipes/{recipeId}",
		Summary:     "Add a recipe to a collection",
		Description: "Adds the recipe at the end, or at position; one already in the collection keeps its place.",
		Tags:        tags, Security: write, DefaultStatus: http.StatusNoContent, Errors: []int{403, 404, 422},
	}, func(ctx context.Context, in *addMemberInput) (*noContent, error) {
		u, err := auth.CurrentUser(ctx)
		if err != nil {
			return nil, err
		}
		return none(svc.AddRecipeAt(ctx, in.ID, in.RecipeID, in.Position, u), "path.recipeId")
	})

	huma.Register(api, huma.Operation{
		OperationID: "remove-collection-recipe", Method: http.MethodDelete, Path: "/api/v1/collections/{id}/recipes/{recipeId}",
		Summary: "Take a recipe out of a collection", Description: "A recipe that is not in the collection is not an error.",
		Tags: tags, Security: write, DefaultStatus: http.StatusNoContent, Errors: []int{403, 404},
	}, func(ctx context.Context, in *memberInput) (*noContent, error) {
		u, err := auth.CurrentUser(ctx)
		if err != nil {
			return nil, err
		}
		return none(svc.RemoveRecipe(ctx, in.ID, in.RecipeID, u), "")
	})

	huma.Register(api, huma.Operation{
		OperationID: "set-collection-picture", Method: http.MethodPut, Path: "/api/v1/collections/{id}/picture",
		Summary:     "Set a collection's picture (JPEG, PNG or WebP, at most 10 MiB)",
		Description: "Replaces the picture the collection had; the focus point starts on the center.",
		Tags:        tags, Security: write, MaxBodyBytes: image.MaxUploadBytes,
		Middlewares: huma.Middlewares{image.LimitUpload(api), guardPicture(api, svc)},
		Errors:      []int{403, 404, 413, 415, 422},
	}, func(ctx context.Context, in *pictureInput) (*collectionOutput, error) {
		u, err := auth.CurrentUser(ctx)
		if err != nil {
			return nil, err
		}
		file := in.RawBody.Data().File
		defer file.Close()
		return answer(svc.SetPicture(ctx, in.ID, u, file))
	})

	huma.Register(api, huma.Operation{
		OperationID: "set-collection-picture-focus", Method: http.MethodPatch, Path: "/api/v1/collections/{id}/picture",
		Summary:     "Set the picture's focus point",
		Description: "The point that stays in view wherever the picture is cropped, as fractions of the upright picture. A collection without a picture answers 404.",
		Tags:        tags, Security: write, Errors: []int{403, 404, 422},
	}, func(ctx context.Context, in *focusInput) (*collectionOutput, error) {
		u, err := auth.CurrentUser(ctx)
		if err != nil {
			return nil, err
		}
		return answer(svc.SetPictureFocus(ctx, in.ID, u, in.Body.Focus))
	})

	huma.Register(api, huma.Operation{
		OperationID: "delete-collection-picture", Method: http.MethodDelete, Path: "/api/v1/collections/{id}/picture",
		Summary: "Remove a collection's picture", Description: "A collection without a picture is not an error.",
		Tags: tags, Security: write, DefaultStatus: http.StatusNoContent, Errors: []int{403, 404},
	}, func(ctx context.Context, in *idInput) (*noContent, error) {
		u, err := auth.CurrentUser(ctx)
		if err != nil {
			return nil, err
		}
		return none(svc.RemovePicture(ctx, in.ID, u), "")
	})

	// Outside /api/v1 because <img> tags read it; not under /images, whose
	// first segment is a recipe id.
	huma.Register(api, huma.Operation{
		OperationID: "get-collection-picture-file", Method: http.MethodGet, Path: "/collection-pictures/{collectionId}/{pictureId}/{file}",
		Summary: "Read a collection's picture in one of its rendered sizes",
		Tags:    tags, Security: read, Errors: []int{403, 404}, Responses: image.JPEGResponses,
	}, func(_ context.Context, in *fileInput) (*huma.StreamResponse, error) {
		variant, ok := strings.CutSuffix(in.File, ".jpg")
		if !ok {
			return nil, huma.Error404NotFound("picture not found")
		}
		f, err := svc.OpenPicture(in.CollectionID, in.PictureID, variant)
		if errors.Is(err, ErrNotFound) {
			return nil, huma.Error404NotFound("picture not found")
		}
		if err != nil {
			return nil, err
		}
		return image.JPEG(f, image.ImmutableCache), nil
	})
}

// guardPicture refuses an upload the caller may not make before huma reads
// the body, so a refused upload is never parsed.
func guardPicture(api huma.API, svc *Service) func(ctx huma.Context, next func(huma.Context)) {
	return func(ctx huma.Context, next func(huma.Context)) {
		u, err := auth.CurrentUser(ctx.Context())
		if err == nil {
			err = svc.GuardPicture(ctx.Context(), ctx.Param("id"), u)
		}
		var refusal *problem.ErrorModel
		if err != nil && errors.As(apiError(err, ""), &refusal) {
			details := make([]error, len(refusal.Errors))
			for i, d := range refusal.Errors {
				details[i] = d
			}
			_ = huma.WriteErr(api, ctx, refusal.Status, refusal.Detail, details...)
			return
		}
		next(ctx)
	}
}

func answer(c Collection, err error) (*collectionOutput, error) {
	if err != nil {
		return nil, apiError(err, "")
	}
	return &collectionOutput{Body: c}, nil
}

func none(err error, fullAt string) (*noContent, error) {
	if err != nil {
		return nil, apiError(err, fullAt)
	}
	return &noContent{}, nil
}

// apiError maps the service's errors to their answers; fullAt is where a
// full collection is reported (body.recipeIds unless given). Anything else
// is returned as is and becomes a 500.
func apiError(err error, fullAt string) error {
	if fullAt == "" {
		fullAt = "body.recipeIds"
	}
	switch {
	case errors.Is(err, ErrNotFound), errors.Is(err, ErrRecipeNotFound), errors.Is(err, ErrNoPicture):
		return huma.Error404NotFound(err.Error())
	case errors.Is(err, ErrEditForbidden), errors.Is(err, ErrDeleteForbidden):
		return problem.Coded(http.StatusForbidden, problem.Locked, err.Error())
	case errors.Is(err, ErrFull):
		return huma.Error422UnprocessableEntity(err.Error(), problem.Limited(fullAt, problem.TooMany, MaxRecipes, err.Error()))
	}
	if blank, ok := errors.AsType[*recipe.BlankError](err); ok {
		return huma.Error422UnprocessableEntity("validation failed", problem.At(blank.Where, problem.Blank, blank.Error()))
	}
	if refusal := image.UploadRefusal(err); refusal != nil {
		return refusal
	}
	return err
}
