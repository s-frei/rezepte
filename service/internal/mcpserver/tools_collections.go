package mcpserver

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/danielgtaylor/huma/v2"
	"github.com/google/jsonschema-go/jsonschema"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/s-frei/rezepte/service/internal/auth"
	"github.com/s-frei/rezepte/service/internal/collection"
)

func init() {
	inputs["list_collections"] = input[listCollectionsIn](collectionListBounds)
	inputs["create_collection"] = func(api huma.API) (*jsonschema.Schema, error) { return collectionSchema(api, false) }
	inputs["update_collection"] = func(api huma.API) (*jsonschema.Schema, error) { return collectionSchema(api, true) }
	tools = append(tools,
		tool{auth.ScopeRecipesRead, addListCollections},
		tool{auth.ScopeRecipesRead, addGetCollection},
		tool{auth.ScopeRecipesWrite, addCreateCollection},
		tool{auth.ScopeRecipesWrite, addUpdateCollection},
		tool{auth.ScopeRecipesWrite, addRecipeToCollection},
		tool{auth.ScopeRecipesWrite, addRemoveRecipeFromCollection},
		tool{auth.ScopeRecipesDelete, addDeleteCollection},
	)
}

type listCollectionsIn struct {
	Query string `json:"query,omitempty" jsonschema:"Every word must occur in the collection's title or description, max 100 characters; the titles of the recipes inside are not searched"`
	Page  int    `json:"page,omitempty" jsonschema:"1-based page, default 1"`
	Limit int    `json:"limit,omitempty" jsonschema:"Page size, 1-100, default 24"`
}

// collectionListBounds holds list_collections to the bounds REST's
// listInput in collection/handler.go declares, as searchBounds does for
// the recipe search.
func collectionListBounds(p map[string]*jsonschema.Schema) {
	p["query"].MaxLength = new(100)
	p["page"].Minimum, p["page"].Maximum = new(1.0), new(float64(maxSearchPage))
	p["limit"].Minimum, p["limit"].Maximum = new(1.0), new(100.0)
}

func addListCollections(s *mcp.Server, c caller) {
	mcp.AddTool(s, &mcp.Tool{
		Name: "list_collections",
		Description: "List the collections, hand-kept ordered lists of recipes, newest created first. Returns one page of cards " +
			"(id, slug, title, description, recipeCount, the first recipes as preview, locked, canEdit) and the total. " +
			"Use get_collection for every recipe of one, or search_recipes with collection to filter them.",
		InputSchema: c.in["list_collections"],
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true, OpenWorldHint: new(false)},
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in listCollectionsIn) (*mcp.CallToolResult, any, error) {
		page, err := c.collections.List(ctx, c.user, collection.ListParams{Query: in.Query, Page: in.Page, Limit: in.Limit})
		if err != nil {
			return nil, nil, toolError(ctx, fmt.Errorf("list collections: %w", err))
		}
		return nil, page, nil
	})
}

type getCollectionIn struct {
	ID   string `json:"id,omitempty" jsonschema:"The collection's id"`
	Slug string `json:"slug,omitempty" jsonschema:"The collection's slug, as in its URL"`
}

func addGetCollection(s *mcp.Server, c caller) {
	mcp.AddTool(s, &mcp.Tool{
		Name: "get_collection",
		Description: "Read one collection: title, description, picture, every recipe in the collection's order " +
			"(id, slug, title), its lock and whether the token owner may edit or delete it. Pass exactly one of id or slug.",
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true, OpenWorldHint: new(false)},
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in getCollectionIn) (*mcp.CallToolResult, any, error) {
		if (in.ID == "") == (in.Slug == "") {
			return nil, nil, errors.New("pass exactly one of id or slug")
		}
		var (
			col collection.Collection
			err error
		)
		if in.ID != "" {
			col, err = c.collections.ByID(ctx, c.user, in.ID)
		} else {
			col, err = c.collections.BySlug(ctx, c.user, in.Slug)
		}
		if err != nil {
			return nil, nil, toolError(ctx, fmt.Errorf("get collection: %w", err))
		}
		return nil, col, nil
	})
}

func addCreateCollection(s *mcp.Server, c caller) {
	mcp.AddTool(s, &mcp.Tool{
		Name: "create_collection",
		Description: "Create a collection as the token's owner and return it: a title, a description and recipe ids in the order " +
			"the collection shows them (from search_recipes or get_recipe; ids, not slugs, and an unknown one refuses the call). The slug comes from the title and never changes. " +
			"A collection may start empty.",
		InputSchema: c.in["create_collection"],
		Annotations: &mcp.ToolAnnotations{DestructiveHint: new(false), OpenWorldHint: new(false)},
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in collection.CollectionInput) (*mcp.CallToolResult, any, error) {
		if err := c.refuseUnknownRecipes(ctx, in.RecipeIDs); err != nil {
			return nil, nil, err
		}
		col, err := c.collections.Create(ctx, c.user, in)
		if err != nil {
			return nil, nil, toolError(ctx, fmt.Errorf("create collection: %w", err))
		}
		return nil, col, nil
	})
}

// refuseUnknownRecipes names the ids no recipe has before a write that would
// drop them without a word.
func (c caller) refuseUnknownRecipes(ctx context.Context, ids []string) error {
	unknown, err := c.collections.UnknownRecipes(ctx, ids)
	if err != nil {
		return toolError(ctx, err)
	}
	if len(unknown) > 0 {
		return fmt.Errorf("no recipe has these ids: %s; nothing was changed. Pass recipe ids, not slugs", strings.Join(unknown, ", "))
	}
	return nil
}

type updateCollectionIn struct {
	ID string `json:"id"`
	collection.CollectionInput
}

func addUpdateCollection(s *mcp.Server, c caller) {
	mcp.AddTool(s, &mcp.Tool{
		Name: "update_collection",
		Description: "Replace a collection's title, description and the whole ordered list of recipes, and return it. Take it from get_collection and send " +
			"title, description, the ids from its recipes as recipeIds and optionally editPolicy. " +
			"A recipe missing from recipeIds leaves the collection; an id no recipe has, such as a slug, refuses the call. To add or take out one recipe use add_recipe_to_collection or remove_recipe_from_collection. " +
			"The slug never changes.",
		InputSchema: c.in["update_collection"],
		// DestructiveHint stays at its default (true): the list replaces
		// the membership, so a short one takes recipes out.
		Annotations: &mcp.ToolAnnotations{IdempotentHint: true, OpenWorldHint: new(false)},
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in updateCollectionIn) (*mcp.CallToolResult, any, error) {
		if err := c.refuseUnknownRecipes(ctx, in.RecipeIDs); err != nil {
			return nil, nil, err
		}
		col, err := c.collections.Update(ctx, in.ID, c.user, in.CollectionInput)
		if err != nil {
			return nil, nil, toolError(ctx, fmt.Errorf("update collection: %w", err))
		}
		return nil, col, nil
	})
}

type addCollectionRecipeIn struct {
	CollectionID string `json:"collectionId" jsonschema:"The collection's id"`
	RecipeID     string `json:"recipeId,omitempty" jsonschema:"The recipe's id"`
	Slug         string `json:"slug,omitempty" jsonschema:"The recipe's slug, as in its URL"`
}

type removeCollectionRecipeIn struct {
	CollectionID string `json:"collectionId" jsonschema:"The collection's id"`
	RecipeID     string `json:"recipeId" jsonschema:"The recipe's id"`
}

func addRecipeToCollection(s *mcp.Server, c caller) {
	mcp.AddTool(s, &mcp.Tool{
		Name: "add_recipe_to_collection",
		Description: "Add one recipe at the end of a collection and return the collection. Pass exactly one of recipeId or slug. " +
			"A recipe already in it keeps its place. A collection holds at most 500 recipes.",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: new(false), IdempotentHint: true, OpenWorldHint: new(false)},
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in addCollectionRecipeIn) (*mcp.CallToolResult, any, error) {
		recipeID, err := c.recipeID(ctx, "recipeId", in.RecipeID, in.Slug)
		if err != nil {
			return nil, nil, err
		}
		if err := c.collections.AddRecipe(ctx, in.CollectionID, recipeID, c.user); err != nil {
			return nil, nil, toolError(ctx, fmt.Errorf("add recipe to collection: %w", err))
		}
		col, err := c.collections.ByID(ctx, c.user, in.CollectionID)
		if err != nil {
			return nil, nil, toolError(ctx, fmt.Errorf("get collection: %w", err))
		}
		return nil, col, nil
	})
}

func addRemoveRecipeFromCollection(s *mcp.Server, c caller) {
	mcp.AddTool(s, &mcp.Tool{
		Name: "remove_recipe_from_collection",
		Description: "Take one recipe out of a collection and return the collection. " +
			"The recipe itself is kept; one that is not in the collection changes nothing.",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: new(true), IdempotentHint: true, OpenWorldHint: new(false)},
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in removeCollectionRecipeIn) (*mcp.CallToolResult, any, error) {
		if err := c.collections.RemoveRecipe(ctx, in.CollectionID, in.RecipeID, c.user); err != nil {
			return nil, nil, toolError(ctx, fmt.Errorf("remove recipe from collection: %w", err))
		}
		col, err := c.collections.ByID(ctx, c.user, in.CollectionID)
		if err != nil {
			return nil, nil, toolError(ctx, fmt.Errorf("get collection: %w", err))
		}
		return nil, col, nil
	})
}

type collectionIDIn struct {
	ID string `json:"id" jsonschema:"The collection's id"`
}

func addDeleteCollection(s *mcp.Server, c caller) {
	mcp.AddTool(s, &mcp.Tool{
		Name:        "delete_collection",
		Description: "Delete a collection. Its recipes are kept; only the list is removed. This cannot be undone.",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: new(true), IdempotentHint: true, OpenWorldHint: new(false)},
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in collectionIDIn) (*mcp.CallToolResult, any, error) {
		if err := c.collections.Delete(ctx, in.ID, c.user); err != nil {
			return nil, nil, toolError(ctx, fmt.Errorf("delete collection: %w", err))
		}
		return nil, map[string]any{"deleted": in.ID}, nil
	})
}

// collectionError is toolError's part for the collection service's refusals;
// nil when err is none of them.
func collectionError(err error) error {
	switch {
	case errors.Is(err, collection.ErrNotFound):
		return errors.New("collection not found")
	case errors.Is(err, collection.ErrEditForbidden):
		return errors.New("you may not make this change: only the collection's creator and admins may edit a locked collection or change its editPolicy")
	case errors.Is(err, collection.ErrDeleteForbidden):
		return errors.New("only the collection's creator or an admin may delete it")
	case errors.Is(err, collection.ErrFull):
		return fmt.Errorf("a collection holds at most %d recipes", collection.MaxRecipes)
	case errors.Is(err, collection.ErrRecipeNotFound):
		return errors.New("recipe not found")
	}
	return nil
}
