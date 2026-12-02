import type { ErrorDetail } from '#lib/api/client.js';
import { m } from '#lib/paraglide/messages.js';
import { rules } from '#lib/validation/fields.js';
import type { Problem } from '#lib/validation/rule.js';
import { hasCode, serverProblems } from '#lib/validation/server-errors.js';
import { passwordErrorsFromApi } from './password';

type Field = 'username' | 'displayName' | 'email' | 'password';
const fields: readonly string[] = ['username', 'displayName', 'email', 'password'];

/**
 * An account write's refusals on its fields (add account, profile, email):
 * a taken username, an address that is none, a display name too long or
 * with a control character, a password by its kind. `values` are what was
 * sent, which says by how much a text is too long.
 */
export function accountProblems(
	errors: ErrorDetail[],
	values: Partial<Record<Field, string>>
): Partial<Record<Field, Problem>> {
	const out = serverProblems<Field>(
		errors,
		(path) => (fields.includes(path) ? (path as Field) : null),
		rules.users,
		values
	);
	if (out.username?.kind === 'taken') {
		out.username = {
			...out.username,
			why: m.users_username_taken(),
			how: m.users_username_taken_how()
		};
	}
	if (hasCode(out.displayName, 'invalid_characters')) {
		out.displayName = {
			kind: 'app',
			severity: 'error',
			why: m.settings_profile_name_control_char(),
			how: m.settings_profile_name_control_char_how()
		};
	}
	if (out.password) {
		out.password = passwordErrorsFromApi(
			errors.filter((e) => e.location === 'body.password'),
			values.password ?? ''
		).next;
	}
	return out;
}
