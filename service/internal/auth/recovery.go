package auth

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"strings"

	"github.com/s-frei/rezepte/service/internal/mail"
	"github.com/s-frei/rezepte/service/internal/user"
)

// Mailer is what password resets, address confirmations and security
// notices need from package mail; *mail.Service is it.
type Mailer interface {
	Enabled(context.Context) bool
	SendReset(context.Context, mail.Reset) error
	SendHint(context.Context, mail.Hint) error
	SendConfirm(context.Context, mail.Confirm) error
	SendPasswordChanged(context.Context, mail.PasswordChanged) error
	SendEmailChanged(context.Context, mail.EmailChanged) error
	SendIdentityLinked(context.Context, mail.IdentityLinked) error
}

// Notifier hears of a setup link redeemed by a new person, so it can tell
// whoever issued it.
type Notifier interface {
	InviteAccepted(ctx context.Context, inviterID string, newcomer user.User)
}

// SetNotifier hands accepted invitations to n; nil (the default) is off.
func (s *Service) SetNotifier(n Notifier) { s.notifier = n }

// Provider is the identity provider an account without a password signs in
// with, for the hint a forgotten-password request sends it. Zero while OIDC
// is off.
type Provider struct{ Issuer, Name string }

// ErrNothingToConfirm means the account has no address, or it is confirmed.
var ErrNothingToConfirm = errors.New("no unconfirmed address")

// SetMail lets the service mail password resets and confirmations through
// m. Without it - every test that does not care, and the reset CLI - both
// are off. provider names the identity provider in force, asked on every
// request; nil means none.
func (s *Service) SetMail(m Mailer, provider func(context.Context) Provider) {
	s.mailer, s.provider = m, provider
}

func (s *Service) mailOn(ctx context.Context) bool { return s.mailer != nil && s.mailer.Enabled(ctx) }

// ForgotPassword mails whoever login names what gets them back in. It
// reports nothing: the caller answers the same whatever happens, so the
// response cannot tell whether an account exists. Failures are logged.
func (s *Service) ForgotPassword(ctx context.Context, login string) {
	if !s.mailOn(ctx) {
		return
	}
	accounts, err := s.resetTargets(ctx, strings.TrimSpace(login))
	if err != nil {
		// A fixed message: whatever the error wraps, the typed login (which
		// may be someone else's address) never reaches the log.
		slog.WarnContext(ctx, "forgot password: account lookup failed")
		return
	}
	for _, u := range accounts {
		if _, ok := s.resetCooldown.allow(u.ID, s.now()); !ok {
			continue
		}
		// A delivery failure is already logged by package mail, with the
		// recipient's domain and reply code only.
		if err := s.mailRecovery(ctx, u); err != nil && !errors.Is(err, mail.ErrSend) {
			slog.WarnContext(ctx, "auth: forgot password failed", "user", u.ID, "err", err)
		}
	}
}

// resetTargets resolves login to the accounts a reset may reach: with an @
// it is first an address and reaches every account whose confirmed address
// it is; otherwise, or when no confirmed address matches (a username may hold
// an @ too), it is a username, whose address has to be confirmed. Never the
// owner, whose way back in is --reset-superadmin-password.
func (s *Service) resetTargets(ctx context.Context, login string) ([]user.User, error) {
	var found []user.User
	if strings.Contains(login, "@") {
		var err error
		if found, err = s.users.ListByVerifiedEmail(ctx, login); err != nil {
			return nil, err
		}
	}
	if len(found) == 0 {
		u, err := s.users.ByUsername(ctx, login)
		if errors.Is(err, user.ErrNotFound) {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		if u.Email != "" && u.EmailVerified {
			found = []user.User{u}
		}
	}
	return slices.DeleteFunc(found, func(u user.User) bool { return u.Role.IsSuperadmin() }), nil
}

// mailRecovery sends u a reset link when they have a password, a hint when
// the identity provider is their only way in, and nothing when they never
// set up or an admin's setup link is open: that link is the way in.
func (s *Service) mailRecovery(ctx context.Context, u user.User) error {
	if u.HasPassword {
		link, err := s.IssueResetLink(ctx, u.ID)
		if errors.Is(err, errSetupLinkOpen) {
			return nil
		}
		if err != nil {
			return err
		}
		return s.mailer.SendReset(ctx, mail.Reset{To: u.Email, Username: u.Username, Path: SetupPath(link.Token), Locale: u.Locale})
	}
	var p Provider
	if s.provider != nil {
		p = s.provider(ctx)
	}
	if p.Issuer == "" {
		return nil
	}
	if _, err := s.users.IdentityLinkedAt(ctx, u.ID, p.Issuer); errors.Is(err, user.ErrNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	return s.mailer.SendHint(ctx, mail.Hint{To: u.Email, Provider: p.Name, Locale: u.Locale})
}

// ConfirmChangedAddress calls EmailChanged, then ConfirmNewAddress.
func (s *Service) ConfirmChangedAddress(ctx context.Context, before, after user.User, by string) {
	s.EmailChanged(ctx, before, after, by)
	s.ConfirmNewAddress(ctx, before, after, by)
}

// ConfirmNewAddress mails a confirmation when a write turned before into
// an after with a new, unconfirmed address; by names the admin who entered
// it, empty when the account holder did. The holder's own change shares
// "Send again"'s minute, so repeated saves cannot mail a stranger without
// end: inside it nothing is sent. An admin's change is not held back. A
// failure never undoes the save; ConfirmationPending tells whether a mail
// went out.
func (s *Service) ConfirmNewAddress(ctx context.Context, before, after user.User, by string) {
	if after.Email == "" || after.Email == before.Email || after.EmailVerified || !s.mailOn(ctx) {
		return
	}
	if by == "" {
		if _, ok := s.confirmCooldown.allow(after.ID, s.now()); !ok {
			return
		}
	}
	err := s.sendConfirmation(ctx, after, by)
	mail.LogUnsent(ctx, "confirmation mail failed", after.ID, err)
}

// ResendConfirmation is "Send again", the holder's own or an admin's on the
// person page, whose name by carries (empty for the holder): at most one per
// account per minute, shared by both (a *ThrottledError says how long to
// wait).
func (s *Service) ResendConfirmation(ctx context.Context, u user.User, by string) error {
	if u.Email == "" || u.EmailVerified {
		return ErrNothingToConfirm
	}
	if !s.mailOn(ctx) {
		return mail.ErrDisabled
	}
	if wait, ok := s.confirmCooldown.allow(u.ID, s.now()); !ok {
		return &ThrottledError{RetryAfter: wait}
	}
	return s.sendConfirmation(ctx, u, by)
}

func (s *Service) sendConfirmation(ctx context.Context, u user.User, by string) error {
	if !s.mailOn(ctx) {
		return mail.ErrDisabled
	}
	token, err := s.IssueConfirmation(ctx, u.ID, u.Email)
	if err != nil {
		// Nothing was mailed: a repeat must not wait out the minute.
		s.confirmCooldown.forget(u.ID)
		return err
	}
	// A link nobody received is not an open confirmation: dropped once the
	// mail finally fails, so ConfirmationPending never claims a mail that
	// did not go out. The replaced link before it is dead either way. By
	// token, so a newer confirmation issued meanwhile stays. A mail that
	// never went out does not use up the minute, so the send button offered
	// next works at once.
	drop := func(ctx context.Context, err error) {
		if derr := s.q.DeleteEmailConfirmation(ctx, hashToken(token)); derr != nil {
			slog.WarnContext(ctx, "auth: drop unsent confirmation failed", "user", u.ID, "err", derr)
		}
		if !errors.Is(err, mail.ErrDisabled) {
			s.confirmCooldown.forget(u.ID)
		}
	}
	err = s.mailer.SendConfirm(ctx, mail.Confirm{
		To: u.Email, Username: u.Username, Admin: by, Path: ConfirmPath(token), Locale: u.Locale, OnFail: drop,
	})
	if err != nil && !errors.Is(err, mail.ErrSend) {
		// Nothing was handed over, so OnFail never runs.
		drop(ctx, err)
	}
	return err
}

// PasswordChanged tells u's confirmed address that its password changed
// through origin; admin is the display name of who did it, for OriginAdmin
// and OriginSetupLink. u is the account as it was before the change: one
// without a password hears that a password was set. Without a confirmed
// address or with mail off it does nothing. Called after the change
// committed: a failure is only logged.
func (s *Service) PasswordChanged(ctx context.Context, u user.User, origin mail.PasswordOrigin, admin string) {
	if u.Email == "" || !u.EmailVerified || !s.mailOn(ctx) {
		return
	}
	err := s.mailer.SendPasswordChanged(ctx, mail.PasswordChanged{
		To: u.Email, Username: u.Username, Admin: admin, Origin: origin, At: s.now(), Locale: u.Locale,
		Owner: u.Role.IsSuperadmin(), First: !u.HasPassword,
	})
	mail.LogUnsent(ctx, "password notice failed", u.ID, err)
}

// IdentityLinked tells u's confirmed address that a sign-in identity at
// the configured provider was linked to it through origin; admin is the
// display name of who issued the setup link, for IdentitySetupLink. u is the
// account as it was before the link, so an address the provider filled in
// just now hears nothing. Without a confirmed address or with mail off it
// does nothing; a failure is only logged.
func (s *Service) IdentityLinked(ctx context.Context, u user.User, origin mail.IdentityOrigin, admin string) {
	if u.Email == "" || !u.EmailVerified || !s.mailOn(ctx) {
		return
	}
	var p Provider
	if s.provider != nil {
		p = s.provider(ctx)
	}
	err := s.mailer.SendIdentityLinked(ctx, mail.IdentityLinked{
		To: u.Email, Username: u.Username, Admin: admin, Provider: p.Name, Origin: origin, At: s.now(),
		Locale: u.Locale, Owner: u.Role.IsSuperadmin(),
	})
	mail.LogUnsent(ctx, "sign-in method notice failed", u.ID, err)
}

// EmailChanged tells before's confirmed address that after changed or
// removed it, naming by when an admin did; an address never confirmed hears
// nothing. ConfirmChangedAddress calls it, and so does a write that confirms
// the new address another way (a setup link mailed there).
func (s *Service) EmailChanged(ctx context.Context, before, after user.User, by string) {
	if before.Email == "" || !before.EmailVerified || before.Email == after.Email || !s.mailOn(ctx) {
		return
	}
	err := s.mailer.SendEmailChanged(ctx, mail.EmailChanged{
		To: before.Email, Username: before.Username, Admin: by, NewAddress: after.Email, At: s.now(), Locale: before.Locale,
	})
	mail.LogUnsent(ctx, "address notice failed", before.ID, err)
}
