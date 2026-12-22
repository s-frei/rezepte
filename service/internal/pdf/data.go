// Package pdf renders recipes to PDF with Typst. data.go owns the data.json
// contract that templates read.
package pdf

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"reflect"
	"time"

	"github.com/danielgtaylor/huma/v2"
)

// SchemaVersion is bumped only when a field is removed or changes meaning.
const SchemaVersion = 1

// Bundle is part of the data.json contract.
type Bundle string

// Enum values of the data.json contract.
const (
	BundleSingle Bundle = "single"
	BundleBook   Bundle = "book"
	BundleZip    Bundle = "zip"
)

// Paper is part of the data.json contract.
type Paper string

// Enum values of the data.json contract.
const (
	PaperA4 Paper = "a4"
	PaperA5 Paper = "a5"
)

// Generator is part of the data.json contract.
type Generator struct {
	Name    string `json:"name"`
	Version string `json:"version"`
}

// Options is part of the data.json contract.
type Options struct {
	Bundle Bundle `json:"bundle" enum:"single,book,zip"`
	Paper  Paper  `json:"paper" enum:"a4,a5"`
	Photo  bool   `json:"photo" doc:"Whether to show the photo; recipes[].photo is sent either way"`
	Footer bool   `json:"footer" doc:"The QR code and the credit line; the source prints regardless"`
	// Linked is a pointer because huma would put the default in for a false.
	Linked *bool `json:"linked" required:"false" default:"true" nullable:"false" doc:"Append each linked recipe as a sheet of its own; off, its line only says the share"`
}

// Instance is part of the data.json contract.
type Instance struct {
	Product     string `json:"product" doc:"The product name for the credit line, never an operator's text"`
	URL         string `json:"url"`
	Attribution bool   `json:"attribution"`
}

// Labels are the captions printed by the template, in the UI language.
type Labels struct {
	Servings       string `json:"servings"`
	Prep           string `json:"prep"`
	Cook           string `json:"cook"`
	Total          string `json:"total"`
	Ingredients    string `json:"ingredients"`
	Steps          string `json:"steps"`
	Source         string `json:"source"`
	AddedBy        string `json:"addedBy"`
	Contents       string `json:"contents"`
	RecipeFallback string `json:"recipeFallback" doc:"The file name of a recipe without a title"`
	Continued      string `json:"continued"`
	NextPage       string `json:"nextPage"`
	OpenRecipe     string `json:"openRecipe"`
	// ScaledFrom and ScaledFromShort note servings printed at another count
	// than the recipe's ("scaled from {n}", "from {n}"); the template puts the
	// recipe's own servings in for {n}.
	ScaledFrom      string `json:"scaledFrom"`
	ScaledFromShort string `json:"scaledFromShort"`
	// Optional in a request, like every label added after the first release:
	// a browser tab still open from before it keeps printing.
	NoMethod      string `json:"noMethod" required:"false" default:"No method" doc:"Stands in the method's column of a recipe without steps"`
	NoIngredients string `json:"noIngredients" required:"false" default:"No ingredients" doc:"Stands in the ingredients' column of a recipe without any"`
	Belongs       string `json:"belongs" required:"false" default:"Goes with it" doc:"Heads the linked recipes a recipe needs"`
	NotPrinted    string `json:"notPrinted" required:"false" default:"not in this print" doc:"Stands there for a linked recipe that is printed nowhere in the document"`
	Page          string `json:"page" required:"false" default:"p. {page}" doc:"Points from there to its sheet; the template puts the number in"`
}

// Book is part of the data.json contract. CountDisplay is the recipe count
// as the title page prints it ("12 recipes"), formatted by the client.
type Book struct {
	_            struct{} `nullable:"true"`
	Title        string   `json:"title" minLength:"1"`
	Date         string   `json:"date" format:"date"`
	DateDisplay  string   `json:"dateDisplay"`
	CountDisplay string   `json:"countDisplay"`
}

// Servings is part of the data.json contract.
type Servings struct {
	Value    float64 `json:"value" doc:"The servings the amounts are for, a fraction where a recipe that links this one needs a part"`
	Original int     `json:"original"`
	Display  string  `json:"display"`
}

// Duration is part of the data.json contract.
type Duration struct {
	_       struct{} `nullable:"true"`
	Minutes int      `json:"minutes"`
	Display string   `json:"display"`
}

// Times is part of the data.json contract.
type Times struct {
	Prep  *Duration `json:"prep"`
	Cook  *Duration `json:"cook"`
	Total *Duration `json:"total"`
}

// Source is part of the data.json contract. Display is Name, else the host
// of URL without a leading "www.".
type Source struct {
	_       struct{} `nullable:"true"`
	Name    *string  `json:"name" nullable:"true"`
	URL     *string  `json:"url" nullable:"true"`
	Display string   `json:"display" doc:"How the source prints: the name, else the host of the URL without a leading www."`
}

// Author is part of the data.json contract.
type Author struct {
	DisplayName string `json:"displayName"`
}

// Focus is part of the data.json contract.
type Focus struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

// Photo is part of the data.json contract.
type Photo struct {
	_      struct{} `nullable:"true"`
	Path   string   `json:"path"`
	Width  int      `json:"width"`
	Height int      `json:"height"`
	Focus  Focus    `json:"focus"`
}

// QR is part of the data.json contract.
type QR struct {
	_    struct{} `nullable:"true"`
	URL  string   `json:"url"`
	Path string   `json:"path" doc:"The code as an SVG without a quiet zone: leave four modules of white around it"`
}

// Quantity is part of the data.json contract.
type Quantity struct {
	_       struct{} `nullable:"true"`
	Value   float64  `json:"value"`
	Display string   `json:"display"`
}

// PDFIngredient is part of the data.json contract; the prefix keeps its
// API schema name apart from recipe.Ingredient.
type PDFIngredient struct { //nolint:revive // the prefix is the API schema name, apart from recipe.Ingredient
	Quantity *Quantity `json:"quantity"`
	Unit     *string   `json:"unit" nullable:"true"`
	Name     string    `json:"name"`
	Note     *string   `json:"note" nullable:"true"`
	Display  string    `json:"display"`
	Hint     *string   `json:"hint" required:"false" nullable:"true" doc:"A small line under the name: that the recipe it linked was deleted, or is only an ingredient here"`
	Nested   bool      `json:"nested" required:"false" doc:"In a linked recipe, a line that is a recipe of its own and only an ingredient here"`
}

// Group is part of the data.json contract.
type Group struct {
	Name        *string         `json:"name" nullable:"true"`
	Ingredients []PDFIngredient `json:"ingredients" nullable:"false"`
}

// Segment kinds: text, ingredient (with Amount), time (with Minutes).
type Segment struct {
	Kind    string  `json:"kind" enum:"text,ingredient,time"`
	Text    string  `json:"text"`
	Amount  *string `json:"amount" nullable:"true"`
	Minutes *int    `json:"minutes" nullable:"true"`
}

// PDFStep is part of the data.json contract; the prefix keeps its API
// schema name apart from recipe.Step.
type PDFStep struct { //nolint:revive // the prefix is the API schema name, apart from recipe.Step
	Number   int       `json:"number"`
	Text     string    `json:"text"`
	Segments []Segment `json:"segments" nullable:"false"`
}

// LinkedLine is an ingredient line that links a recipe.
type LinkedLine struct {
	Group  int    `json:"group" doc:"Index of its group in ingredientGroups"`
	Index  int    `json:"index" doc:"Index of the line in the group"`
	Amount string `json:"amount" doc:"What this line alone takes, worded like the amount in all; empty when the line itself says just that"`
}

// ClientLinked is a linked recipe formatted like a recipe, at the amount the
// recipe that links it takes. Its own links are plain lines.
type ClientLinked struct {
	ID     string       `json:"id" doc:"The linked recipe's id, which the recipe must really link"`
	Title  string       `json:"title"`
	Amount string       `json:"amount" doc:"What the recipe takes in all: 1 of 3 servings, 3 servings, 4 servings · 1 ⅓ recipes"`
	Total  *Duration    `json:"total" doc:"How long making it takes, prep plus cook; null when neither is set"`
	Tie    string       `json:"tie" doc:"Heads its sheet, before the amount: for <recipe>"`
	Lines  []LinkedLine `json:"lines" nullable:"false" minItems:"1" doc:"The recipe's lines that link it"`
	AtStep *string      `json:"atStep" nullable:"true" doc:"The recipe's steps that name it: Step 1, Steps 1 and 3; null when none does"`
	Groups []Group      `json:"groups" nullable:"false"`
	Steps  []PDFStep    `json:"steps" nullable:"false"`
}

// ServerLinked is what a linked recipe's own footer needs and only the
// server knows; the author may be another than the recipe's that links it.
type ServerLinked struct {
	URL    string  `json:"url"`
	Author Author  `json:"author"`
	Source *Source `json:"source"`
	QR     *QR     `json:"qr"`
}

// Linked is part of the data.json contract.
type Linked struct {
	ClientLinked
	ServerLinked
}

// Recipe is part of the data.json contract.
type Recipe struct {
	ID               string    `json:"id"`
	Slug             string    `json:"slug"`
	URL              string    `json:"url"`
	Title            string    `json:"title"`
	Description      string    `json:"description"`
	Tags             []string  `json:"tags" nullable:"false"`
	Servings         Servings  `json:"servings"`
	Times            Times     `json:"times"`
	Source           *Source   `json:"source"`
	Author           Author    `json:"author"`
	CreatedAt        time.Time `json:"createdAt"`
	UpdatedAt        time.Time `json:"updatedAt"`
	Photo            *Photo    `json:"photo"`
	QR               *QR       `json:"qr"`
	IngredientGroups []Group   `json:"ingredientGroups" nullable:"false"`
	Steps            []PDFStep `json:"steps" nullable:"false"`
	Linked           []Linked  `json:"linked" nullable:"false" doc:"The recipes its ingredients link, in the order they are needed"`
}

// Data is part of the data.json contract.
type Data struct {
	SchemaVersion int       `json:"schemaVersion"`
	Generator     Generator `json:"generator"`
	GeneratedAt   time.Time `json:"generatedAt"`
	Locale        string    `json:"locale"`
	Options       Options   `json:"options"`
	Instance      Instance  `json:"instance"`
	Labels        Labels    `json:"labels"`
	Book          *Book     `json:"book"`
	Recipes       []Recipe  `json:"recipes" nullable:"false"`
}

// ClientRecipe is what the browser formats and sends.
type ClientRecipe struct {
	ID               string         `json:"id"`
	Title            string         `json:"title"`
	Description      string         `json:"description"`
	Tags             []string       `json:"tags" nullable:"false"`
	Servings         Servings       `json:"servings"`
	Times            Times          `json:"times"`
	Source           *Source        `json:"source"`
	IngredientGroups []Group        `json:"ingredientGroups" nullable:"false"`
	Steps            []PDFStep      `json:"steps" nullable:"false"`
	Linked           []ClientLinked `json:"linked,omitempty" required:"false" nullable:"false" doc:"The recipes its ingredients link, in the order they are needed"`
}

// ServerRecipe is what only the server knows.
type ServerRecipe struct {
	Slug      string
	URL       string
	Author    Author
	CreatedAt time.Time
	UpdatedAt time.Time
	Photo     *Photo
	// Linked has an entry per linked recipe of the client's half.
	Linked []ServerLinked
}

// list keeps a nil slice from becoming null in JSON.
func list[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}

// content fills in the lists of a recipe's or a linked recipe's content.
func content(groups []Group, steps []PDFStep) ([]Group, []PDFStep) {
	for i := range groups {
		groups[i].Ingredients = list(groups[i].Ingredients)
	}
	for i := range steps {
		steps[i].Segments = list(steps[i].Segments)
	}
	return list(groups), list(steps)
}

// Merge joins both halves; nil slices become empty so JSON never has null lists.
func Merge(c ClientRecipe, s ServerRecipe) Recipe {
	r := Recipe{
		ID: c.ID, Slug: s.Slug, URL: s.URL, Title: c.Title, Description: c.Description,
		Tags: list(c.Tags), Servings: c.Servings, Times: c.Times, Source: c.Source,
		Author: s.Author, CreatedAt: s.CreatedAt, UpdatedAt: s.UpdatedAt,
		Photo: s.Photo, Linked: make([]Linked, len(c.Linked)),
	}
	r.IngredientGroups, r.Steps = content(c.IngredientGroups, c.Steps)
	for i := range r.Linked {
		r.Linked[i] = Linked{ClientLinked: c.Linked[i], ServerLinked: s.Linked[i]}
		l := &r.Linked[i]
		l.Lines = list(l.Lines)
		l.Groups, l.Steps = content(l.Groups, l.Steps)
	}
	return r
}

// WriteSchema writes the standalone JSON Schema (draft 2020-12) for Data.
func WriteSchema(w io.Writer) error {
	reg := huma.NewMapRegistry("#/$defs/", huma.DefaultSchemaNamer)
	root := reg.Schema(reflect.TypeFor[Data](), true, "Data")
	// encoding/json sorts map keys, so the output is stable.
	out := map[string]any{
		"$schema": "https://json-schema.org/draft/2020-12/schema",
		"$defs":   reg.Map(),
	}
	b, err := json.Marshal(root)
	if err != nil {
		return fmt.Errorf("marshal root schema: %w", err)
	}
	var rootMap map[string]any
	if err := json.Unmarshal(b, &rootMap); err != nil {
		return fmt.Errorf("decode root schema: %w", err)
	}
	maps.Copy(out, rootMap)
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetIndent("", "  ")
	enc.SetEscapeHTML(false)
	if err := enc.Encode(out); err != nil {
		return fmt.Errorf("encode schema: %w", err)
	}
	_, err = w.Write(buf.Bytes())
	return err
}
