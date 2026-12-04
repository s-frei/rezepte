import { toast } from 'svelte-sonner';
import { resolve } from '$app/paths';
import { leaveTo } from '#lib/history.js';
import { ApiError, isSignedOut, type ErrorDetail } from '#lib/api/client.js';
import { m } from '#lib/paraglide/messages.js';
import type { FormValidation } from '#lib/validation/form-state.svelte.js';
import type { Problem, Rule } from '#lib/validation/rule.js';
import { refusedWith, serverProblems } from '#lib/validation/server-errors.js';

/**
 * A form's taker of a 422: shows the refusals on its fields (through
 * `serverProblems`) and says whether any of them was its own.
 */
export type Refuse = (errors: ErrorDetail[]) => boolean;

/** A 422 the form behind `refuse` took onto its fields: no toast then. */
export const refused = (error: unknown, refuse?: Refuse): boolean =>
	!!refuse && error instanceof ApiError && error.status === 422 && refuse(error.errors);

/** A `Refuse` for a form whose field `key` is sent as `path`, holding `value()` under `rule`. */
export function refuseOn<K extends string>(
	v: FormValidation<K>,
	key: K,
	path: string,
	rule: Rule,
	value: () => string
): Refuse {
	return (errors) => {
		const problems = serverProblems(
			errors,
			(at) => (at === path ? key : null),
			{ [key]: rule } as Partial<Record<K, Rule>>,
			{ [key]: value() } as Partial<Record<K, string>>
		);
		v.server(problems);
		return key in problems;
	};
}

/** A 422 at the field sent as `path`, as that field shows it; null for anything else. */
export function refusalAt(error: unknown, path: string, rule: Rule, value: string): Problem | null {
	if (!(error instanceof ApiError) || error.status !== 422) return null;
	const at = (p: string) => (p === path ? 'field' : null);
	return serverProblems(error.errors, at, { field: rule }, { field: value }).field ?? null;
}

/**
 * A failed change on a list page: on the form's fields when it is theirs
 * (`refuse`), else a toast (`message`, or the generic one), and back to
 * /lists when the list is gone (deleted, or the owner removed me: the server
 * answers 404).
 */
export function failList(error: unknown, message = m.list_action_error(), refuse?: Refuse) {
	if (isSignedOut(error) || refused(error, refuse)) return;
	if (refusedWith(error, 'not_found')) {
		toast.error(m.list_gone());
		void leaveTo(resolve('/lists'));
		return;
	}
	toast.error(message);
}
