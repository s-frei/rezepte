package image

import (
	"errors"
	"fmt"
	"testing"

	"github.com/danielgtaylor/huma/v2"

	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/recipe"
)

func TestImageErr(t *testing.T) {
	for err, want := range map[error]int{
		ErrNotFound:                       404,
		recipe.ErrEditForbidden:           403,
		ErrUnsupported:                    415,
		fmt.Errorf("%w: bad", ErrInvalid): 422,
		ErrTooLarge:                       422,
		ErrTooMany:                        422,
		ErrBadOrder:                       422,
		ErrAlreadyInRecipe:                409,
		fmt.Errorf("x: %w", ErrNotFound):  404,
	} {
		var se huma.StatusError
		if got := imageErr(err); !errors.As(got, &se) || se.GetStatus() != want {
			t.Errorf("imageErr(%v) = %v, want status %d", err, got, want)
		}
	}
	other := errors.New("disk full")
	if got := imageErr(other); got != other { //nolint:errorlint // identity is the point: unmapped errors pass through untouched
		t.Errorf("imageErr(other) = %v, want it unchanged", got)
	}
}

// TestUploadRefusalIsCoded: every picture the service will not take says
// why in a code, with the bound it broke.
func TestUploadRefusalIsCoded(t *testing.T) {
	for _, c := range []struct {
		err      error
		status   int
		location string
		code     problem.Code
		limit    float64 // negative for none
	}{
		{ErrUnsupported, 415, "body.file", problem.UnsupportedType, -1},
		{ErrTooSmall, 422, "body.file", problem.ImageTooSmall, minSide},
		{ErrSideTooLong, 422, "body.file", problem.ImageTooLarge, maxSide},
		{ErrTooLarge, 422, "body.file", problem.ImageTooLarge, -1},
		{ErrFileTooLarge, 422, "body.file", problem.FileTooLarge, MaxUploadBytes},
		{fmt.Errorf("%w: truncated", ErrInvalid), 422, "body.file", problem.UnreadableFile, -1},
		{ErrTooMany, 422, "body.file", problem.TooMany, maxImages},
		{ErrBadOrder, 422, "body.imageIds", problem.OrderMismatch, -1},
		{ErrBadCrop, 422, "body.crop", problem.BadCrop, -1},
	} {
		var got *problem.ErrorModel
		if !errors.As(UploadRefusal(c.err), &got) || got.Status != c.status || len(got.Errors) != 1 {
			t.Errorf("%v: got %+v", c.err, got)
			continue
		}
		d := got.Errors[0]
		if d.Location != c.location || d.Code != c.code || (c.limit < 0) != (d.Limit == nil) || (d.Limit != nil && *d.Limit != c.limit) {
			t.Errorf("%v: got %+v, want %s %s %v", c.err, d, c.location, c.code, c.limit)
		}
	}
	if UploadRefusal(ErrNotFound) != nil {
		t.Error("ErrNotFound is no upload refusal")
	}
}
