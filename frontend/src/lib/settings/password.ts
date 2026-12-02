import type { ErrorDetail } from '#lib/api/client.js';
import { m } from '#lib/paraglide/messages.js';
import { codePoints } from '#lib/validation/check.js';
import { rules } from '#lib/validation/fields.js';
import type { Problem } from '#lib/validation/rule.js';
import { hasCode, parseServerError } from '#lib/validation/server-errors.js';

export const PASSWORD_MIN = rules.settings.password.minLength;
const PASSWORD_MAX = rules.settings.password.maxLength;

export type PasswordErrors = { current?: Problem; next?: Problem; repeat?: Problem };

const error = (problem: Omit<Problem, 'severity'>): Problem => ({ ...problem, severity: 'error' });

/**
 * The new password against the API's rule, in code points as the server
 * counts runes. Empty is `required`, so a form shows it only on save.
 */
export function newPasswordProblem(value: string): Problem | null {
	const n = codePoints(value);
	if (n < PASSWORD_MIN) {
		return error({
			kind: n === 0 ? 'required' : 'tooShort',
			limit: PASSWORD_MIN,
			actual: n,
			why: m.settings_password_too_short({ min: PASSWORD_MIN }),
			how: m.settings_password_too_short_how({ count: PASSWORD_MIN - n })
		});
	}
	if (n > PASSWORD_MAX) {
		// The general copy, as every field over its limit says it.
		return error({ kind: 'tooLong', limit: PASSWORD_MAX, actual: n });
	}
	return null;
}

/** The repeat field: the same password again; left empty, it is missing. */
export function repeatProblem(next: string, repeat: string): Problem | null {
	if (repeat === next) return null;
	if (repeat === '') return error({ kind: 'required' });
	return error({
		kind: 'app',
		why: m.settings_password_mismatch(),
		how: m.settings_password_mismatch_how()
	});
}

/** Any other refusal: what its code says, or the general words for one this build does not know. */
const general = (e: ErrorDetail): Problem =>
	parseServerError(e).problem ?? error({ kind: 'pattern', code: e.code });

/**
 * Maps a 422 problem body onto the form's fields, each refusal by its code;
 * other locations are dropped. `next` is the password sent, which says by
 * how much it is too short or too long.
 */
export function passwordErrorsFromApi(errors: ErrorDetail[], next: string): PasswordErrors {
	const out: PasswordErrors = {};
	for (const e of errors) {
		if (e.location === 'body.currentPassword') {
			// `wrong_password` has its words in the table of codes.
			out.current = general(e);
		} else if (e.location === 'body.password') {
			const length = hasCode(e, 'too_short') || hasCode(e, 'too_long') || hasCode(e, 'required');
			out.next =
				(length ? newPasswordProblem(next) : null) ??
				(hasCode(e, 'too_short') || hasCode(e, 'required')
					? error({ kind: 'tooShort', why: m.settings_password_too_short({ min: PASSWORD_MIN }) })
					: general(e));
		}
	}
	return out;
}
