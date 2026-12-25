package collection

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"uuid"

	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/image"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/user"
)

// GuardPicture tells whether actor may change the picture of the collection
// id, for the handler to ask before it reads an upload. Errors: ErrNotFound,
// ErrEditForbidden.
func (s *Service) GuardPicture(ctx context.Context, id string, actor user.User) error {
	_, err := GuardEdit(ctx, s.q, actor, id)
	return err
}

// SetPicture renders the upload in r as the picture of the collection id,
// replacing the one it had, in the order of avatar.Service.Set: the new
// files first, then the row, then the old files go. A failure at any step
// leaves the previous picture in place. The focus starts on the center.
// Errors: ErrNotFound, ErrEditForbidden, and the image package's upload
// refusals.
func (s *Service) SetPicture(ctx context.Context, id string, actor user.User, r io.Reader) (Collection, error) {
	if err := s.GuardPicture(ctx, id, actor); err != nil {
		return Collection{}, err
	}
	dir := filepath.Join(s.dir, id)
	pictureID := uuid.NewV7().String()
	w, h, err := s.images.RenderInto(ctx, r, dir, pictureID)
	if err != nil {
		return Collection{}, err
	}
	var old *string
	err = db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		row, err := GuardEdit(ctx, q, actor, id)
		if err != nil {
			return err
		}
		old = row.PictureID
		if err := q.SetCollectionPicture(ctx, sqlc.SetCollectionPictureParams{
			ID: id, PictureID: &pictureID, PictureWidth: new(int64(w)), PictureHeight: new(int64(h)),
		}); err != nil {
			return fmt.Errorf("set collection picture: %w", err)
		}
		return s.touch(ctx, q, id, actor)
	})
	if err != nil {
		image.RemoveRendered(dir, pictureID)
		// Deleted while the upload was read: rendering made the directory
		// anew. One that still holds a picture stays, as it is not empty.
		_ = os.Remove(dir)
		return Collection{}, err
	}
	if old != nil {
		image.RemoveRendered(dir, *old)
	}
	return s.ByID(ctx, actor, id)
}

// SetPictureFocus moves the point the picture is cropped around. Errors:
// ErrNotFound, ErrEditForbidden, ErrNoPicture.
func (s *Service) SetPictureFocus(ctx context.Context, id string, actor user.User, f recipe.ImageFocus) (Collection, error) {
	err := db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		row, err := GuardEdit(ctx, q, actor, id)
		if err != nil {
			return err
		}
		if row.PictureID == nil {
			return ErrNoPicture
		}
		if err := q.SetCollectionPictureFocus(ctx, sqlc.SetCollectionPictureFocusParams{ID: id, PictureFocusX: f.X, PictureFocusY: f.Y}); err != nil {
			return fmt.Errorf("set collection picture focus: %w", err)
		}
		return s.touch(ctx, q, id, actor)
	})
	if err != nil {
		return Collection{}, err
	}
	return s.ByID(ctx, actor, id)
}

// RemovePicture clears the picture of the collection id and then deletes its
// files; a collection without one is left as it is. Errors: ErrNotFound,
// ErrEditForbidden.
func (s *Service) RemovePicture(ctx context.Context, id string, actor user.User) error {
	var old *string
	err := db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		row, err := GuardEdit(ctx, q, actor, id)
		if err != nil || row.PictureID == nil {
			return err
		}
		old = row.PictureID
		if err := q.ClearCollectionPicture(ctx, id); err != nil {
			return fmt.Errorf("clear collection picture: %w", err)
		}
		return s.touch(ctx, q, id, actor)
	})
	if err != nil {
		return err
	}
	if old != nil {
		image.RemoveRendered(filepath.Join(s.dir, id), *old)
	}
	return nil
}

// OpenPicture opens one variant ("thumb", "detail" or "original") of the
// picture pictureID of the collection id. A malformed id, an unknown variant
// and a missing file are ErrNotFound, so no name escapes the directory.
func (s *Service) OpenPicture(id, pictureID, variant string) (*os.File, error) {
	if !image.IsID(id) {
		return nil, ErrNotFound
	}
	f, err := image.OpenRendered(filepath.Join(s.dir, id), pictureID, variant)
	if errors.Is(err, image.ErrNotFound) {
		return nil, ErrNotFound
	}
	return f, err
}
