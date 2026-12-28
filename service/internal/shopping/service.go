package shopping

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
	"uuid"

	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/ingredient"
	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/recipeimport"
)

// Service stores shopping lists. A list is visible and changeable by its
// creator and its accepted members, and only the creator can delete it; any
// other caller gets ErrNotFound.
type Service struct {
	conn *sql.DB
	q    *sqlc.Queries
	now  func() time.Time
	inv  InviteNotifier
	hub  *Hub
}

// InviteNotifier hears of every new invitation, after it was stored; not of
// an invitation that existed already.
type InviteNotifier interface {
	ListInvited(ctx context.Context, listID, inviterID, inviteeID string)
}

// SetInviteNotifier hands every new invitation to n; nil (the default) is off.
func (s *Service) SetInviteNotifier(n InviteNotifier) { s.inv = n }

// Hub is where every committed change is published for the open event
// streams; main closes it on shutdown.
func (s *Service) Hub() *Hub { return s.hub }

// CanAccess reports whether the person created or accepted the list.
func (s *Service) CanAccess(ctx context.Context, userID, listID string) (bool, error) {
	ok, err := s.q.CanAccessShoppingList(ctx, sqlc.CanAccessShoppingListParams{ID: listID, UserID: userID})
	if err != nil {
		return false, fmt.Errorf("check shopping list access: %w", err)
	}
	return ok, nil
}

// changing runs write, which answers how many rows it changed, and bumps the
// revision of a list whose own row it did not touch (members), in one
// transaction: a repeat of an unfinished change must not find it half made.
// Then it tells the list's open streams. Without a changed row it does
// neither.
func (s *Service) changing(ctx context.Context, listID string, write func(q *sqlc.Queries) (int64, error)) (int64, error) {
	var n int64
	err := db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		var err error
		if n, err = write(q); err != nil || n == 0 {
			return err
		}
		if err := q.BumpShoppingListRevision(ctx, listID); err != nil {
			return fmt.Errorf("bump shopping list revision: %w", err)
		}
		return nil
	})
	if err == nil && n > 0 {
		s.hub.Publish(listID)
	}
	return n, err
}

// NewService returns a Service backed by conn.
func NewService(conn *sql.DB) *Service {
	return &Service{conn: conn, q: sqlc.New(conn), now: time.Now, hub: NewHub()}
}

// SetClock overrides the time source. Intended for tests.
func (s *Service) SetClock(now func() time.Time) { s.now = now }

func (s *Service) stamp() string { return db.FormatTime(s.now()) }

func newID() string { return uuid.NewV7().String() }

// invalid is an ErrInvalid that names no field, with the code that says why.
func invalid(code problem.Code, msg string) error { return InvalidAt("", code, msg) }

// FieldError is an ErrInvalid with the code that says why, and the body
// field it refuses when it names one; the handlers answer it at that field,
// whatever field the operation guessed.
// Location holds the bare field name until Refusal answers it.
type FieldError struct{ problem.ErrorDetail }

func (e *FieldError) Error() string { return ErrInvalid.Error() + ": " + e.Message }
func (e *FieldError) Unwrap() error { return ErrInvalid }

// InvalidAt is ErrInvalid with code and msg, at the body field named field.
func InvalidAt(field string, code problem.Code, msg string) error {
	return &FieldError{problem.ErrorDetail{Location: field, Message: msg, Code: code}}
}

// LimitedAt is InvalidAt with the bound the value broke.
func LimitedAt(field string, code problem.Code, limit float64, msg string) error {
	return &FieldError{problem.ErrorDetail{Location: field, Message: msg, Code: code, Limit: &limit}}
}

// CheckServings refuses servings outside 1-99, on a list as on a plan.
func CheckServings(n int) error {
	code, limit := problem.BelowMin, 1.0
	switch {
	case n > 99:
		code, limit = problem.AboveMax, 99
	case n >= 1:
		return nil
	}
	return LimitedAt("servings", code, limit, "servings must be 1-99")
}

// Clean trims text and checks its length in runes; the meal plan's fields
// use it too. Its refusals carry the codes the schema's own would.
func Clean(field, text string, maxRunes int) (string, error) {
	text = strings.TrimSpace(text)
	switch n := utf8.RuneCountInString(text); {
	case n == 0:
		return "", InvalidAt(field, problem.Blank, "must not be empty")
	case n > maxRunes:
		return "", LimitedAt(field, problem.TooLong, float64(maxRunes), fmt.Sprintf("longer than %d characters", maxRunes))
	}
	return text, nil
}

// Lists returns the lists the caller created or accepted, most recently
// changed first.
func (s *Service) Lists(ctx context.Context, userID string) ([]Summary, error) {
	rows, err := s.q.ListShoppingLists(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list shopping lists: %w", err)
	}
	titles, err := s.q.ListShoppingEntryTitlesForUser(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list shopping entries: %w", err)
	}
	byList := map[string][]SummaryRecipe{}
	for _, t := range titles {
		byList[t.ListID] = append(byList[t.ListID], SummaryRecipe{
			Title: t.Title, Servings: int(t.Servings), RecipeID: t.RecipeID,
			PlanRef: planRef(planRow{t.PlanID, t.PlanEntryID, t.ReaderPlanID, t.PlanName, t.PlanPersonal, t.AddedBy, t.AddedByName, t.AddedByColor, t.AddedByAvatarID}),
		})
	}
	ids := make([]string, len(rows))
	for i, r := range rows {
		ids[i] = r.ID
	}
	members, _, err := listMembers(ctx, s.q, ids, true)
	if err != nil {
		return nil, err
	}
	out := make([]Summary, 0, len(rows))
	for _, r := range rows {
		updated, err := db.ParseTime(r.UpdatedAt)
		if err != nil {
			return nil, err
		}
		recipes := byList[r.ID]
		if recipes == nil {
			recipes = []SummaryRecipe{}
		}
		sum := Summary{
			ID: r.ID, Name: r.Name, OpenCount: int(r.OpenCount), DoneCount: int(r.DoneCount), Recipes: recipes, UpdatedAt: updated,
			Owner:   ListPerson{ID: r.CreatedBy, DisplayName: r.OwnerName, Color: r.OwnerColor, AvatarID: r.OwnerAvatarID},
			Members: members[r.ID],
		}
		if r.UpdatedBy != nil && r.UpdaterName != nil {
			sum.UpdatedBy.V = &ListPerson{ID: *r.UpdatedBy, DisplayName: *r.UpdaterName, Color: recipe.Deref(r.UpdaterColor), AvatarID: r.UpdaterAvatarID}
		}
		out = append(out, sum)
	}
	return out, nil
}

// Create makes an empty list.
func (s *Service) Create(ctx context.Context, userID, name string) (List, error) {
	name, err := Clean("name", name, 80)
	if err != nil {
		return List{}, err
	}
	id, now := newID(), s.stamp()
	if err := s.q.InsertShoppingList(ctx, sqlc.InsertShoppingListParams{ID: id, Name: name, CreatedBy: userID, CreatedAt: now, UpdatedAt: now, UpdatedBy: &userID}); err != nil {
		return List{}, fmt.Errorf("insert shopping list: %w", err)
	}
	return s.Get(ctx, userID, id)
}

// Get loads one list with entries and items, quantities scaled to each
// entry's servings and every item sorted into its department.
func (s *Service) Get(ctx context.Context, userID, id string) (List, error) {
	return get(ctx, s.q, userID, id)
}

func get(ctx context.Context, q *sqlc.Queries, userID, id string) (List, error) {
	row, err := q.GetShoppingList(ctx, sqlc.GetShoppingListParams{ID: id, UserID: userID})
	if errors.Is(err, sql.ErrNoRows) {
		return List{}, ErrNotFound
	}
	if err != nil {
		return List{}, fmt.Errorf("get shopping list: %w", err)
	}
	l := List{
		ID: row.ID, Name: row.Name, CreatedBy: row.CreatedBy, Revision: row.Revision, Entries: []Entry{}, Items: []Item{},
		Owner: ListPerson{ID: row.CreatedBy, DisplayName: row.OwnerName, Color: row.OwnerColor, AvatarID: row.OwnerAvatarID},
	}
	members, pending, err := listMembers(ctx, q, []string{id}, userID == row.CreatedBy)
	if err != nil {
		return List{}, err
	}
	l.Members, l.Pending = members[id], pending[id]
	if l.CreatedAt, err = db.ParseTime(row.CreatedAt); err != nil {
		return List{}, err
	}
	if l.UpdatedAt, err = db.ParseTime(row.UpdatedAt); err != nil {
		return List{}, err
	}
	entries, err := q.ListShoppingEntries(ctx, sqlc.ListShoppingEntriesParams{UserID: userID, ListID: id})
	if err != nil {
		return List{}, fmt.Errorf("list shopping entries: %w", err)
	}
	type span struct{ base, servings float64 }
	spans := map[string]span{}
	for _, e := range entries {
		l.Entries = append(l.Entries, Entry{
			ID: e.ID, RecipeID: e.RecipeID, RecipeSlug: e.RecipeSlug, CoverImageID: e.CoverImageID,
			CoverWidth: db.Conv[int](e.CoverWidth), CoverHeight: db.Conv[int](e.CoverHeight), CoverFocus: recipe.FocusOf(e.CoverFocusX, e.CoverFocusY),
			Title: e.Title, BaseServings: int(e.BaseServings), Servings: int(e.Servings),
			PlanDay: e.PlanDay, PlanRef: planRef(planRow{e.PlanID, e.PlanEntryID, e.ReaderPlanID, e.PlanName, e.PlanPersonal, e.AddedBy, e.AddedByName, e.AddedByColor, e.AddedByAvatarID}),
		})
		if e.Linked != 0 {
			l.Entries[len(l.Entries)-1].Linked = &LinkedBlock{Whole: e.WholeBatch != 0, For: []NeedRef{}}
		}
	}
	needs, err := q.ListShoppingEntryNeeds(ctx, id)
	if err != nil {
		return List{}, fmt.Errorf("list shopping entry needs: %w", err)
	}
	l.Entries = placeLinked(l.Entries, needs)
	for _, e := range l.Entries {
		spans[e.ID] = span{float64(e.BaseServings), float64(e.Servings)}
		if e.Linked != nil {
			spans[e.ID] = span{float64(e.BaseServings), e.Linked.Bought}
		}
	}
	items, err := q.ListShoppingItems(ctx, id)
	if err != nil {
		return List{}, fmt.Errorf("list shopping items: %w", err)
	}
	department, err := departments(ctx, q)
	if err != nil {
		return List{}, err
	}
	// Counts are rows of the department view, one per name key: open while
	// any item behind it is, done once all are (ListShoppingLists agrees).
	open := map[string]bool{}
	for _, r := range items {
		it := Item{
			ID: r.ID, EntryID: r.EntryID, Name: r.Name, NameKey: r.NameKey,
			Quantity: r.Quantity, Unit: r.Unit, LinkedAs: recipe.LinkForm(r.LinkedAs), Note: r.Note, Group: r.GroupName,
			Checked: r.CheckedAt != nil,
		}
		if sp, ok := spans[recipe.Deref(r.EntryID)]; ok && r.Quantity != nil {
			v := Scaled(*r.Quantity, recipe.Deref(r.Unit), sp.base, sp.servings)
			it.Quantity = &v
		}
		it.Department = department(r.NameKey)
		if r.EntryID == nil && r.AddedBy != nil && r.AdderName != nil {
			it.AddedBy.V = &ListPerson{ID: *r.AddedBy, DisplayName: *r.AdderName, Color: recipe.Deref(r.AdderColor), AvatarID: r.AdderAvatarID}
		}
		if it.Checked && r.CheckedBy != nil && r.CheckerName != nil {
			it.CheckedBy.V = &ListPerson{ID: *r.CheckedBy, DisplayName: *r.CheckerName, Color: recipe.Deref(r.CheckerColor), AvatarID: r.CheckerAvatarID}
		}
		open[r.NameKey] = open[r.NameKey] || !it.Checked
		l.Items = append(l.Items, it)
	}
	for _, o := range open {
		if o {
			l.OpenCount++
		} else {
			l.DoneCount++
		}
	}
	return l, nil
}

// Departments returns the department an item sorts under by its NameKey,
// as Get sorts it: the household's own assignment (SetDepartment), else
// DefaultDepartment.
func (s *Service) Departments(ctx context.Context) (func(key string) Department, error) {
	return departments(ctx, s.q)
}

func departments(ctx context.Context, q *sqlc.Queries) (func(key string) Department, error) {
	overrides, err := q.ListDepartmentOverrides(ctx)
	if err != nil {
		return nil, fmt.Errorf("list department overrides: %w", err)
	}
	override := make(map[string]Department, len(overrides))
	for _, o := range overrides {
		override[o.NameKey] = Department(o.Department)
	}
	return func(key string) Department {
		if d, ok := override[key]; ok {
			return d
		}
		return DefaultDepartment(key)
	}, nil
}

// listMembers returns the accepted members of the lists by list ID, and the
// pending invitees when withPending is set. Absent lists map to empty slices.
func listMembers(ctx context.Context, q *sqlc.Queries, listIDs []string, withPending bool) (members, pending map[string][]ListPerson, err error) {
	members, pending = map[string][]ListPerson{}, map[string][]ListPerson{}
	for _, id := range listIDs {
		members[id], pending[id] = []ListPerson{}, []ListPerson{}
	}
	if len(listIDs) == 0 {
		return members, pending, nil
	}
	rows, err := q.ListShoppingListMembers(ctx, listIDs)
	if err != nil {
		return nil, nil, fmt.Errorf("list shopping list members: %w", err)
	}
	for _, r := range rows {
		p := ListPerson{ID: r.UserID, DisplayName: r.DisplayName, Color: r.Color, AvatarID: r.AvatarID}
		if r.AcceptedAt != nil {
			members[r.ListID] = append(members[r.ListID], p)
		} else if withPending {
			pending[r.ListID] = append(pending[r.ListID], p)
		}
	}
	return members, pending, nil
}

// Rename changes a list's name.
func (s *Service) Rename(ctx context.Context, userID, id, name string) (List, error) {
	name, err := Clean("name", name, 80)
	if err != nil {
		return List{}, err
	}
	n, err := s.q.RenameShoppingList(ctx, sqlc.RenameShoppingListParams{Name: name, UpdatedAt: s.stamp(), ID: id, UserID: &userID})
	if err != nil {
		return List{}, fmt.Errorf("rename shopping list: %w", err)
	}
	if n == 0 {
		return List{}, ErrNotFound
	}
	s.hub.Publish(id)
	return s.Get(ctx, userID, id)
}

// Delete removes a list with everything on it.
func (s *Service) Delete(ctx context.Context, userID, id string) error {
	n, err := s.q.DeleteShoppingList(ctx, sqlc.DeleteShoppingListParams{ID: id, CreatedBy: userID})
	if err != nil {
		return fmt.Errorf("delete shopping list: %w", err)
	}
	if n == 0 {
		return ErrNotFound
	}
	s.hub.Publish(id)
	return nil
}

// Leave ends the caller's membership whatever its state, so it also declines
// an invitation. The creator cannot leave their own list.
func (s *Service) Leave(ctx context.Context, userID, listID string) error {
	creator, err := s.q.GetShoppingListCreator(ctx, listID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("get shopping list creator: %w", err)
	}
	if err == nil && creator == userID {
		return invalid(problem.NotAllowed, "the creator cannot leave")
	}
	n, err := s.changing(ctx, listID, func(q *sqlc.Queries) (int64, error) {
		return q.DeleteShoppingMembership(ctx, sqlc.DeleteShoppingMembershipParams{ListID: listID, UserID: userID})
	})
	if err != nil {
		return fmt.Errorf("delete shopping membership: %w", err)
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// ownList reports ErrNotFound unless the caller created the list.
func (s *Service) ownList(ctx context.Context, userID, listID string) error {
	creator, err := s.q.GetShoppingListCreator(ctx, listID)
	if errors.Is(err, sql.ErrNoRows) || err == nil && creator != userID {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("get shopping list creator: %w", err)
	}
	return nil
}

// Invite asks a person to share a list; only the creator can. An existing
// row, pending or accepted, stays as it is and nobody is notified again.
func (s *Service) Invite(ctx context.Context, userID, listID, inviteeID string) (List, error) {
	if err := s.ownList(ctx, userID, listID); err != nil {
		return List{}, err
	}
	if inviteeID == userID {
		return List{}, invalid(problem.NotAllowed, "you cannot invite yourself")
	}
	if _, err := s.q.GetUserByID(ctx, inviteeID); errors.Is(err, sql.ErrNoRows) {
		return List{}, invalid(problem.NotFound, "no such person")
	} else if err != nil {
		return List{}, fmt.Errorf("get invitee: %w", err)
	}
	n, err := s.changing(ctx, listID, func(q *sqlc.Queries) (int64, error) {
		return q.InsertShoppingMember(ctx, sqlc.InsertShoppingMemberParams{ListID: listID, UserID: inviteeID, InvitedAt: s.stamp()})
	})
	if err != nil {
		return List{}, fmt.Errorf("insert shopping member: %w", err)
	}
	if n > 0 && s.inv != nil {
		s.inv.ListInvited(ctx, listID, userID, inviteeID)
	}
	return s.Get(ctx, userID, listID)
}

// RemoveMember lets the creator withdraw an invitation or remove a member.
func (s *Service) RemoveMember(ctx context.Context, userID, listID, memberID string) (List, error) {
	n, err := s.changing(ctx, listID, func(q *sqlc.Queries) (int64, error) {
		return q.DeleteShoppingMember(ctx, sqlc.DeleteShoppingMemberParams{ListID: listID, MemberID: memberID, UserID: userID})
	})
	if err != nil {
		return List{}, fmt.Errorf("delete shopping member: %w", err)
	}
	if n == 0 {
		return List{}, ErrNotFound
	}
	return s.Get(ctx, userID, listID)
}

// Accept turns the caller's pending invitation into a membership.
func (s *Service) Accept(ctx context.Context, userID, listID string) (List, error) {
	now := s.stamp()
	n, err := s.changing(ctx, listID, func(q *sqlc.Queries) (int64, error) {
		return q.AcceptShoppingMembership(ctx, sqlc.AcceptShoppingMembershipParams{AcceptedAt: &now, ListID: listID, UserID: userID})
	})
	if err != nil {
		return List{}, fmt.Errorf("accept shopping invitation: %w", err)
	}
	if n == 0 {
		return List{}, ErrNotFound
	}
	return s.Get(ctx, userID, listID)
}

// Invitations returns the caller's pending invitations, newest first.
func (s *Service) Invitations(ctx context.Context, userID string) ([]Invitation, error) {
	rows, err := s.q.ListShoppingInvitations(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list shopping invitations: %w", err)
	}
	out := make([]Invitation, 0, len(rows))
	for _, r := range rows {
		at, err := db.ParseTime(r.InvitedAt)
		if err != nil {
			return nil, err
		}
		out = append(out, Invitation{
			ListID: r.ID, ListName: r.Name, OpenCount: int(r.OpenCount), InvitedAt: at,
			From: ListPerson{ID: r.CreatedBy, DisplayName: r.OwnerName, Color: r.OwnerColor, AvatarID: r.OwnerAvatarID},
		})
	}
	return out, nil
}

// mutate runs fn in a transaction after touching the list (which proves the
// caller has access), then returns the list as it is afterwards and, once
// committed, tells the hub. What fn makes the list show more of is open again
// (reopenGrown).
func (s *Service) mutate(ctx context.Context, userID, listID string, fn func(q *sqlc.Queries) error) (List, error) {
	return s.mutateItems(ctx, userID, listID, func(q *sqlc.Queries) error {
		return reopenGrown(ctx, q, listID, func() error { return fn(q) })
	})
}

// mutateItems is mutate for an fn that ticks, adds or deletes items and
// touches no entry's servings or needs: no item's amount grows by that, so
// the ticked amounts are not read before and after it.
func (s *Service) mutateItems(ctx context.Context, userID, listID string, fn func(q *sqlc.Queries) error) (List, error) {
	var l List
	err := db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		n, err := q.TouchShoppingList(ctx, sqlc.TouchShoppingListParams{UpdatedAt: s.stamp(), ID: listID, UserID: &userID})
		if err != nil {
			return fmt.Errorf("touch shopping list: %w", err)
		}
		if n == 0 {
			return ErrNotFound
		}
		if err := fn(q); err != nil {
			return err
		}
		l, err = get(ctx, q, userID, listID)
		return err
	})
	if err != nil {
		return List{}, err
	}
	s.hub.Publish(listID)
	return l, nil
}

// AddRecipe copies the included ingredients of a recipe onto a list as one
// entry at the given servings. The copy keeps the recipe's amounts; later
// edits to the recipe do not reach it. An included line that links a recipe
// puts that recipe on the list as a block of its own, in full unless linked
// says otherwise.
func (s *Service) AddRecipe(ctx context.Context, userID, listID, recipeID string, servings int, include []IngredientPick, linked []LinkedAdd) (List, error) {
	if err := CheckServings(servings); err != nil {
		return List{}, err
	}
	if err := checkLinked(linked); err != nil {
		return List{}, err
	}
	return s.mutate(ctx, userID, listID, func(q *sqlc.Queries) error {
		recipes, err := recipe.ListedByID(ctx, q, []string{recipeID})
		if err != nil {
			return err
		}
		rec, ok := recipes[recipeID]
		if !ok {
			return ErrRecipeNotFound
		}
		a, err := startAdding(ctx, q, listID)
		if err != nil {
			return err
		}
		return s.addRecipe(ctx, q, userID, a, recipeID, rec, servings, include, linked, nil)
	})
}

// PlannedRecipe is a plan entry to put on a list: its recipe at its servings
// with the included ingredients.
type PlannedRecipe struct {
	PlanEntryID, RecipeID string
	Servings              int
	Include               []IngredientPick
}

// AddPlanned puts plan entries on a list inside the caller's transaction, one
// recipe entry each, linked to its plan entry. It checks the caller's access
// to the list but does not publish; the caller does after commit. linked is
// as for AddRecipe, for all of adds together. It reads the recipes and the
// list once for all of them: the statements that read do not grow with adds.
func (s *Service) AddPlanned(ctx context.Context, q *sqlc.Queries, userID, listID string, adds []PlannedRecipe, linked []LinkedAdd) error {
	if err := checkLinked(linked); err != nil {
		return err
	}
	n, err := q.TouchShoppingList(ctx, sqlc.TouchShoppingListParams{UpdatedAt: s.stamp(), ID: listID, UserID: &userID})
	if err != nil {
		return fmt.Errorf("touch shopping list: %w", err)
	}
	if n == 0 {
		return ErrNotFound
	}
	return reopenGrown(ctx, q, listID, func() error {
		if len(adds) == 0 {
			return nil
		}
		ids := make([]string, len(adds))
		for i, add := range adds {
			ids[i] = add.RecipeID
		}
		recipes, err := recipe.ListedByID(ctx, q, ids)
		if err != nil {
			return err
		}
		a, err := startAdding(ctx, q, listID)
		if err != nil {
			return err
		}
		for _, add := range adds {
			if err := CheckServings(add.Servings); err != nil {
				return err
			}
			rec, ok := recipes[add.RecipeID]
			if !ok {
				return ErrRecipeNotFound
			}
			if err := s.addRecipe(ctx, q, userID, a, add.RecipeID, rec, add.Servings, add.Include, linked, &add.PlanEntryID); err != nil {
				return err
			}
		}
		return nil
	})
}

// FollowPlan carries a change of plan entries into every list they are on:
// it sets their list entries' servings when servings is non-nil, which opens
// what grows (reopenGrown), and bumps the
// revision of each such list, whose ids it returns for the caller to publish
// after commit. It checks no list access on purpose: whoever may change the
// plan changes what the plan put on any list.
func FollowPlan(ctx context.Context, q *sqlc.Queries, planEntryIDs []string, servings *int) ([]string, error) {
	if len(planEntryIDs) == 0 {
		return nil, nil
	}
	ids := make([]*string, len(planEntryIDs))
	for i := range planEntryIDs {
		ids[i] = &planEntryIDs[i]
	}
	listIDs, err := q.ListShoppingListIDsByPlanEntries(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("list shopping lists of plan entries: %w", err)
	}
	if len(listIDs) == 0 {
		return nil, nil
	}
	if servings != nil {
		change := func() error {
			return q.SetShoppingEntryServingsByPlanEntries(ctx, sqlc.SetShoppingEntryServingsByPlanEntriesParams{Servings: int64(*servings), PlanEntryIds: ids})
		}
		for _, id := range listIDs {
			inner := change
			change = func() error { return reopenGrown(ctx, q, id, inner) }
		}
		if err := change(); err != nil {
			return nil, fmt.Errorf("set shopping entry servings of plan entries: %w", err)
		}
	}
	if err := q.BumpShoppingListRevisions(ctx, listIDs); err != nil {
		return nil, fmt.Errorf("bump shopping list revisions: %w", err)
	}
	return listIDs, nil
}

// addRecipe inserts one entry of the recipe rec with its picked items as
// userID, tied to planEntryID when given, and puts the recipes its picked
// lines link in their blocks (addLinked).
func (s *Service) addRecipe(ctx context.Context, q *sqlc.Queries, userID string, a *adding, recipeID string, rec recipe.Listed, servings int, include []IngredientPick, linked []LinkedAdd, planEntryID *string) error {
	if len(include) == 0 {
		return invalid(problem.Required, "pick at least one ingredient")
	}
	picked, err := pick(rec.Groups, include, "")
	if err != nil {
		return err
	}
	// Put on the list by hand, a recipe that entries there miss goes to them
	// first; only whole servings beyond what they need get an entry of their own.
	if planEntryID == nil && !slices.ContainsFunc(picked, func(p pickedLine) bool { return p.Needs(rec.Needs) }) {
		n := recipe.LinkedNeed{RecipeID: recipeID, Title: rec.Title, Servings: rec.Servings, Groups: rec.Groups}
		need, err := s.meetNeeds(ctx, q, userID, a, nil, n, picked)
		if err != nil {
			return err
		}
		if servings = int(math.Floor(float64(servings) - need + 1e-6)); servings <= 0 {
			return nil
		}
	}
	entryID := newID()
	if err := q.InsertShoppingEntry(ctx, sqlc.InsertShoppingEntryParams{
		ID: entryID, ListID: a.listID, RecipeID: &recipeID, Title: rec.Title,
		BaseServings: int64(rec.Servings), Servings: int64(servings), CreatedAt: s.stamp(), PlanEntryID: planEntryID, AddedBy: &userID,
	}); err != nil {
		return fmt.Errorf("insert shopping entry: %w", err)
	}
	own := slices.DeleteFunc(slices.Clone(picked), func(p pickedLine) bool { return p.Needs(rec.Needs) })
	if _, err := s.insertPicked(ctx, q, a, entryID, own); err != nil {
		return err
	}
	return s.addLinked(ctx, q, userID, a, entryID, float64(servings), float64(rec.Servings), picked, rec.Needs, linked)
}

// pickedLine is a recipe line to copy onto a list, with its group's name and
// the key of its own (ingredient.Key), which matching it to the items of a
// block asks for once per item.
type pickedLine struct {
	recipe.Ingredient
	group *string
	key   string
}

func newPickedLine(ing recipe.Ingredient, group *string) pickedLine {
	return pickedLine{ing, group, ingredient.Key(ing.Name)}
}

// pick returns the lines of groups that include points at; a pick of no
// line is an ErrInvalid at field.
func pick(groups []recipe.IngredientGroup, include []IngredientPick, field string) ([]pickedLine, error) {
	out := make([]pickedLine, 0, len(include))
	for _, ref := range include {
		if ref.Group < 0 || ref.Group >= len(groups) || ref.Index < 0 || ref.Index >= len(groups[ref.Group].Ingredients) {
			return nil, InvalidAt(field, problem.NotFound, fmt.Sprintf("ingredient %d/%d does not exist", ref.Group, ref.Index))
		}
		out = append(out, newPickedLine(groups[ref.Group].Ingredients[ref.Index], groups[ref.Group].Name))
	}
	return out, nil
}

// insertPicked adds lines as items of an entry, after the list's last item,
// and returns them as a read of the entry's items would.
//
// ponytail: one statement per line, about 10 µs each inside the transaction;
// a single INSERT ... SELECT FROM json_each(?) if a list ever takes far more
// than the 4,000 lines of two months of meals.
func (s *Service) insertPicked(ctx context.Context, q *sqlc.Queries, a *adding, entryID string, lines []pickedLine) ([]sqlc.ListLinkedShoppingItemsRow, error) {
	items := make([]sqlc.ListLinkedShoppingItemsRow, 0, len(lines))
	for _, ing := range lines {
		a.pos++
		id := newID()
		if err := q.InsertShoppingItem(ctx, sqlc.InsertShoppingItemParams{
			ID: id, ListID: a.listID, EntryID: &entryID, Name: ing.Name, NameKey: ing.key,
			Quantity: ing.Quantity, Unit: ing.Unit, LinkedAs: string(ing.LinkedAs), Note: ing.Note, GroupName: ing.group,
			Position: a.pos, CreatedAt: s.stamp(),
		}); err != nil {
			return nil, fmt.Errorf("insert shopping item: %w", err)
		}
		items = append(items, sqlc.ListLinkedShoppingItemsRow{EntryID: &entryID, ID: id, NameKey: ing.key, Unit: ing.Unit, Quantity: ing.Quantity, GroupName: ing.group})
	}
	return items, nil
}

// SetServings changes an entry's servings; its items rescale and keep ticks.
func (s *Service) SetServings(ctx context.Context, userID, listID, entryID string, servings int) (List, error) {
	if err := CheckServings(servings); err != nil {
		return List{}, err
	}
	return s.mutate(ctx, userID, listID, func(q *sqlc.Queries) error {
		if linked, err := isLinked(ctx, q, listID, entryID); err != nil {
			return err
		} else if linked {
			return InvalidAt("servings", problem.Invalid, "the amount of a linked recipe follows the recipes that need it")
		}
		n, err := q.SetShoppingEntryServings(ctx, sqlc.SetShoppingEntryServingsParams{Servings: int64(servings), ID: entryID, ListID: listID})
		if err != nil {
			return fmt.Errorf("set entry servings: %w", err)
		}
		if n == 0 {
			return ErrNotFound
		}
		return nil
	})
}

// RemoveEntry drops a recipe entry and its items, and with it the blocks of
// linked recipes that no other entry needs.
func (s *Service) RemoveEntry(ctx context.Context, userID, listID, entryID string) (List, error) {
	return s.mutate(ctx, userID, listID, func(q *sqlc.Queries) error {
		n, err := q.DeleteShoppingEntry(ctx, sqlc.DeleteShoppingEntryParams{ID: entryID, ListID: listID})
		if err != nil {
			return fmt.Errorf("delete shopping entry: %w", err)
		}
		if n == 0 {
			return ErrNotFound
		}
		return dropEmptyEntries(ctx, q, listID)
	})
}

// AddFree adds items typed as text such as "2 l Milch", one per line, in
// one transaction: a line that fails adds none of them.
func (s *Service) AddFree(ctx context.Context, userID, listID string, lines ...string) (List, error) {
	items := make([]recipe.Ingredient, len(lines))
	for i, text := range lines {
		text, err := Clean("text", text, 200)
		if err != nil {
			return List{}, fmt.Errorf("line %d: %w", i+1, err)
		}
		items[i] = ParseFree(text)
	}
	return s.mutateItems(ctx, userID, listID, func(q *sqlc.Queries) error {
		pos, err := q.MaxShoppingItemPosition(ctx, listID)
		if err != nil {
			return fmt.Errorf("max item position: %w", err)
		}
		return insertFree(ctx, q, listID, userID, pos, s.stamp(), items)
	})
}

// AddItem adds one item from text parsed as AddFree does; a given quantity or
// unit (the app's own fields) replaces the parsed one.
func (s *Service) AddItem(ctx context.Context, userID, listID, text string, quantity *float64, unitIn *string) (List, error) {
	text, err := Clean("text", text, 200)
	if err != nil {
		return List{}, err
	}
	it := ParseFree(text)
	if quantity != nil {
		it.Quantity = quantity
	}
	if unitIn != nil {
		if u := strings.TrimSpace(*unitIn); u != "" {
			it.Unit = &u
		}
	}
	return s.mutateItems(ctx, userID, listID, func(q *sqlc.Queries) error {
		pos, err := q.MaxShoppingItemPosition(ctx, listID)
		if err != nil {
			return fmt.Errorf("max item position: %w", err)
		}
		return insertFree(ctx, q, listID, userID, pos, s.stamp(), []recipe.Ingredient{it})
	})
}

// ImportList makes a list from pasted text (ParseListText) in one
// transaction. Its name is name if given, else the text's name line, else
// defaultName, cut at a word boundary to 80 characters (recipeimport.Cut).
func (s *Service) ImportList(ctx context.Context, userID, text, name, defaultName string) (List, error) {
	lt, err := ParseListText(text)
	if err != nil {
		return List{}, err
	}
	if name = strings.TrimSpace(name); name == "" {
		name = lt.Name
	}
	if name == "" {
		name = strings.TrimSpace(defaultName)
	}
	name, _ = recipeimport.Cut(name, 80)
	name, err = Clean("name", name, 80)
	if err != nil {
		return List{}, err
	}
	id, now := newID(), s.stamp()
	err = db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		if err := q.InsertShoppingList(ctx, sqlc.InsertShoppingListParams{ID: id, Name: name, CreatedBy: userID, CreatedAt: now, UpdatedAt: now, UpdatedBy: &userID}); err != nil {
			return fmt.Errorf("insert shopping list: %w", err)
		}
		return insertFree(ctx, q, id, userID, 0, now, lt.Items)
	})
	if err != nil {
		return List{}, err
	}
	s.hub.Publish(id)
	return s.Get(ctx, userID, id)
}

// ImportItems appends the items of pasted text (ParseListText) to a list; a
// name line in the text is skipped, the list keeps its name.
func (s *Service) ImportItems(ctx context.Context, userID, listID, text string) (List, error) {
	lt, err := ParseListText(text)
	if err != nil {
		return List{}, err
	}
	return s.mutateItems(ctx, userID, listID, func(q *sqlc.Queries) error {
		pos, err := q.MaxShoppingItemPosition(ctx, listID)
		if err != nil {
			return fmt.Errorf("max item position: %w", err)
		}
		return insertFree(ctx, q, listID, userID, pos, s.stamp(), lt.Items)
	})
}

// insertFree adds items as userID's free items after position pos.
func insertFree(ctx context.Context, q *sqlc.Queries, listID, userID string, pos int64, now string, items []recipe.Ingredient) error {
	for _, it := range items {
		pos++
		if err := q.InsertShoppingItem(ctx, sqlc.InsertShoppingItemParams{
			ID: newID(), ListID: listID, Name: it.Name, NameKey: ingredient.Key(it.Name),
			Quantity: it.Quantity, Unit: it.Unit, Note: it.Note, Position: pos, AddedBy: &userID, CreatedAt: now,
		}); err != nil {
			return fmt.Errorf("insert shopping item: %w", err)
		}
	}
	return nil
}

// SetChecked ticks or unticks items; ids that are not on the list are ignored.
func (s *Service) SetChecked(ctx context.Context, userID, listID string, itemIDs []string, checked bool) (List, error) {
	return s.mutateItems(ctx, userID, listID, func(q *sqlc.Queries) error {
		if len(itemIDs) == 0 {
			return nil
		}
		var at, by *string
		if checked {
			now := s.stamp()
			at, by = &now, &userID
		}
		if err := q.SetShoppingItemsChecked(ctx, sqlc.SetShoppingItemsCheckedParams{CheckedAt: at, CheckedBy: by, ListID: listID, Ids: itemIDs}); err != nil {
			return fmt.Errorf("set items checked: %w", err)
		}
		return nil
	})
}

// RemoveItems deletes items; ids that are not on the list are ignored.
func (s *Service) RemoveItems(ctx context.Context, userID, listID string, itemIDs []string) (List, error) {
	return s.mutateItems(ctx, userID, listID, func(q *sqlc.Queries) error {
		if len(itemIDs) == 0 {
			return nil
		}
		if err := q.DeleteShoppingItems(ctx, sqlc.DeleteShoppingItemsParams{ListID: listID, Ids: itemIDs}); err != nil {
			return fmt.Errorf("delete shopping items: %w", err)
		}
		return dropEmptyEntries(ctx, q, listID)
	})
}

// ClearChecked deletes every ticked item.
func (s *Service) ClearChecked(ctx context.Context, userID, listID string) (List, error) {
	return s.mutateItems(ctx, userID, listID, func(q *sqlc.Queries) error {
		if err := q.DeleteCheckedShoppingItems(ctx, listID); err != nil {
			return fmt.Errorf("clear checked items: %w", err)
		}
		return dropEmptyEntries(ctx, q, listID)
	})
}

// dropEmptyEntries deletes the blocks of linked recipes left without items or
// without an entry that needs them, then the list's recipe entries left
// without items and without such a block. One that came from a plan stays,
// hidden: it tells the plan the meal is on a list.
func dropEmptyEntries(ctx context.Context, q *sqlc.Queries, listID string) error {
	if err := q.DeleteUnneededLinkedShoppingEntries(ctx, listID); err != nil {
		return fmt.Errorf("delete unneeded linked entries: %w", err)
	}
	if err := q.DeleteEmptyUnlinkedShoppingEntries(ctx, listID); err != nil {
		return fmt.Errorf("delete empty entries: %w", err)
	}
	return nil
}

// SetDepartment sorts every item called name (by NameKey) under d on every
// list of the instance.
func (s *Service) SetDepartment(ctx context.Context, userID, name string, d Department) error {
	key := ingredient.Key(name)
	if key == "" {
		return InvalidAt("name", problem.Blank, "name must not be empty")
	}
	if !d.Valid() {
		return InvalidAt("department", problem.NotOneOf, "unknown department")
	}
	err := db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		if err := q.UpsertDepartmentOverride(ctx, sqlc.UpsertDepartmentOverrideParams{NameKey: key, Department: string(d), UpdatedBy: &userID, UpdatedAt: s.stamp()}); err != nil {
			return fmt.Errorf("set department override: %w", err)
		}
		if err := q.BumpAllShoppingListRevisions(ctx); err != nil {
			return fmt.Errorf("bump shopping list revisions: %w", err)
		}
		return nil
	})
	if err != nil {
		return err
	}
	s.hub.PublishAll()
	return nil
}

// CountsByCreator returns how many lists each person has.
func (s *Service) CountsByCreator(ctx context.Context) (map[string]int, error) {
	rows, err := s.q.CountShoppingListsByCreator(ctx)
	if err != nil {
		return nil, fmt.Errorf("count shopping lists: %w", err)
	}
	out := make(map[string]int, len(rows))
	for _, r := range rows {
		out[r.CreatedBy] = int(r.Lists)
	}
	return out, nil
}
