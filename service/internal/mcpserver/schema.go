package mcpserver

import (
	"encoding/json"
	"fmt"
	"maps"
	"strings"

	"github.com/danielgtaylor/huma/v2"
	"github.com/google/jsonschema-go/jsonschema"
)

// recipeDefs are the huma component schemas a recipe document is built from.
var recipeDefs = []string{"Input", "IngredientGroup", "Ingredient", "Step", "IngredientRef", "StepTime", "StepPhoto"}

// recipeSchema is create_recipe's input schema, {"recipe": Input}, and with
// withID update_recipe's, {"id", "recipe": Input}.
//
// The constraints on recipe.Input live only in its huma struct tags -
// recipe.Service validates none of them - so the tool schema is taken from
// the same registry REST validates against rather than inferred again. The
// SDK validates every call against it, which is what keeps a 10,000-character
// title or a javascript: source URL out through MCP as well.
func recipeSchema(api huma.API, withID bool) (*jsonschema.Schema, error) {
	defs, err := componentDefs(api, recipeDefs)
	if err != nil {
		return nil, err
	}
	requireStepLists(defs)
	delete(prop(defs, "Input"), "$schema")

	props := map[string]any{
		"recipe": map[string]any{
			"$ref":        "#/components/schemas/Input",
			"description": "The recipe document as a JSON object, not a string",
		},
	}
	required := []string{"recipe"}
	if withID {
		props["id"] = map[string]any{"type": "string", "minLength": 1, "description": "The recipe's id, as get_recipe returns it"}
		required = []string{"id", "recipe"}
	}
	doc := map[string]any{
		"type": "object",
		// Inlined, not referenced: a client that does not follow a $ref
		// shows the model a field with no shape, and the model then sends
		// the document as a string. No component is recursive and each is
		// used once, so inlining duplicates nothing.
		"properties":           inline(props, defs),
		"required":             required,
		"additionalProperties": false,
	}
	return toSchema(doc)
}

// collectionHelp describes the fields of collection.CollectionInput, whose
// huma schema carries the bounds but no descriptions.
var collectionHelp = map[string]string{
	"title":       "The collection's title, 1-200 characters",
	"description": `What the collection is about, up to 2000 characters; "" when none`,
	"recipeIds":   "Recipe ids in the collection's order, at most 500; repeated ids are dropped; an id no recipe has, such as a slug, refuses the call",
	"editPolicy": "Optional: default follows the general setting for collections, open lets every member edit, " +
		"locked keeps the collection to its creator and admins; left out on update, the stored policy stays",
}

// collectionSchema is create_collection's input schema, the fields of
// collection.CollectionInput, and with withID update_collection's, the
// same fields and "id". It is taken from the huma registry for the reason
// recipeSchema is: the collection service checks no length or count bound
// but the 500 recipes.
func collectionSchema(api huma.API, withID bool) (*jsonschema.Schema, error) {
	defs, err := componentDefs(api, []string{"CollectionInput"})
	if err != nil {
		return nil, err
	}
	doc := defs["CollectionInput"].(map[string]any)
	props := prop(defs, "CollectionInput")
	delete(props, "$schema")
	for name, help := range collectionHelp {
		props[name].(map[string]any)["description"] = help
	}
	if withID {
		props["id"] = map[string]any{"type": "string", "minLength": 1, "description": "The collection's id, as list_collections and get_collection return it"}
		doc["required"] = append(doc["required"].([]any), "id")
	}
	return toSchema(doc)
}

func toSchema(doc map[string]any) (*jsonschema.Schema, error) {
	raw, err := json.Marshal(doc)
	if err != nil {
		return nil, fmt.Errorf("marshal schema: %w", err)
	}
	var s jsonschema.Schema
	if err := json.Unmarshal(raw, &s); err != nil {
		return nil, fmt.Errorf("unmarshal schema: %w", err)
	}
	return &s, nil
}

// componentDefs copies the named components out of the huma registry as
// plain JSON maps; inline replaces their $refs.
func componentDefs(api huma.API, names []string) (map[string]any, error) {
	all := api.OpenAPI().Components.Schemas.Map()
	defs := make(map[string]any, len(names))
	for _, name := range names {
		s, ok := all[name]
		if !ok {
			return nil, fmt.Errorf("schema %q not registered; call recipe.Register and collection.Register first", name)
		}
		raw, err := json.Marshal(s)
		if err != nil {
			return nil, fmt.Errorf("marshal %s: %w", name, err)
		}
		var m map[string]any
		if err := json.Unmarshal(raw, &m); err != nil {
			return nil, fmt.Errorf("unmarshal %s: %w", name, err)
		}
		defs[name] = m
	}
	return defs, nil
}

// requireStepLists makes every step state its references, times and photos.
// REST leaves the fields optional, so a client that drops one silently deletes
// every ingredient link, step time or photo link in the recipe; a model rewriting a step
// is exactly such a client, so over MCP it has to send them, or an explicit [].
func requireStepLists(defs map[string]any) {
	step := defs["Step"].(map[string]any)
	req, _ := step["required"].([]any)
	for _, f := range []string{"references", "times", "photos"} {
		req = append(req, f)
		prop(defs, "Step")[f].(map[string]any)["type"] = "array"
	}
	step["required"] = req
}

// inline returns a deep copy of v with every {"$ref": "#/components/schemas/X"}
// replaced by an inlined copy of defs[X]; keys beside the $ref, such as a
// description, win over the component's own. A $ref to a component defs lacks
// stays, so resolving the schema at boot fails naming it.
func inline(v any, defs map[string]any) any {
	switch n := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(n))
		ref, _ := n["$ref"].(string)
		def, found := defs[strings.TrimPrefix(ref, "#/components/schemas/")]
		if found {
			maps.Copy(out, inline(def, defs).(map[string]any))
		}
		for k, e := range n {
			if k != "$ref" || !found {
				out[k] = inline(e, defs)
			}
		}
		return out
	case []any:
		out := make([]any, len(n))
		for i, e := range n {
			out[i] = inline(e, defs)
		}
		return out
	default:
		return n
	}
}

func prop(defs map[string]any, name string) map[string]any {
	return defs[name].(map[string]any)["properties"].(map[string]any)
}
