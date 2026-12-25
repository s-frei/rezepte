import { refusedWith } from '#lib/validation/server-errors.js';
import { ApiError } from '#lib/api/client.js';
import type { EditPolicy, Recipe } from '#lib/api/recipes.js';
import { m } from '#lib/paraglide/messages.js';

/**
 * The sentences that differ between a recipe's editing rights and a
 * collection's, told about the thing it guards. What each choice means
 * (`policyHint`) names no thing, so it is said once for both.
 */
export type PolicyCopy = {
	/** The policy control's name. */
	label: string;
	/** The fact shown instead of the control to a member who may not change it. */
	readonlyOpen(author: string): string;
	/** The lock sentence of the opened page. */
	notice: { self: string; other(author: string): string };
};

export function recipePolicyCopy(): PolicyCopy {
	return {
		label: m.editor_policy_label(),
		readonlyOpen: (author) => m.editor_policy_readonly_open({ author }),
		notice: {
			self: m.detail_locked_self(),
			other: (author) => m.detail_locked_other({ author })
		}
	};
}

export function collectionPolicyCopy(): PolicyCopy {
	return {
		label: m.collection_policy_label(),
		readonlyOpen: (author) => m.collection_policy_readonly_open({ author }),
		notice: {
			self: m.collection_locked_self(),
			other: (author) => m.collection_locked_other({ author })
		}
	};
}

/**
 * The colophon line for a locked recipe or collection, or null when it is
 * open. The author reads "you"; everybody else reads the author's name.
 */
export function lockNotice(
	subject: Pick<Recipe, 'locked' | 'createdBy'>,
	meId: string | undefined,
	copy: PolicyCopy
): string | null {
	if (!subject.locked) {
		return null;
	}
	return subject.createdBy.id === meId
		? copy.notice.self
		: copy.notice.other(subject.createdBy.displayName);
}

/**
 * What a choice of the editor's policy means, on its tile. `lockedByDefault` is the
 * instance-wide setting, null while unknown. Like `lockNotice`, the author reads
 * "you" and everybody else (an admin editing someone else's recipe) reads
 * the author's name.
 */
export function policyHint(
	policy: EditPolicy,
	lockedByDefault: boolean | null,
	{ isAuthor, name: author }: { isAuthor: boolean; name: string }
): string {
	if (policy === 'open') {
		return isAuthor ? m.editor_policy_hint_open() : m.editor_policy_hint_open_other({ author });
	}
	if (policy === 'locked') {
		return isAuthor ? m.editor_policy_hint_locked() : m.editor_policy_hint_locked_other({ author });
	}
	if (lockedByDefault === null) {
		return m.editor_policy_hint_default_unknown();
	}
	if (!lockedByDefault) {
		return m.editor_policy_hint_default_open();
	}
	return isAuthor
		? m.editor_policy_hint_default_locked()
		: m.editor_policy_hint_default_locked_other({ author });
}

/**
 * The toast for a failed write from the editor. `locked` means the right to
 * edit went away while the editor was open - the author locked the recipe,
 * or the owner locked the instance - so it says that instead of the
 * operation's generic failure; `forbidden` is that sentence for another
 * thing than a recipe.
 */
export function refusalOr(
	error: unknown,
	fallback: string,
	forbidden: string = m.editor_forbidden()
): string {
	return refusedWith(error, 'locked') ? forbidden : fallback;
}

/** A write that failed, told in place: what happened, and what to do about it. */
export type Failure = { title: string; text?: string };

/**
 * The second line under "could not be saved": why, as far as it is known,
 * and what to do. Nothing for a refusal, which has a sentence of its own.
 */
export function failureHint(error: unknown): string | undefined {
	// An upload tells a lost network by status 0 (`uploadWithProgress`).
	if (!(error instanceof ApiError) || error.status === 0) return m.overview_load_error_text();
	return error.status >= 500 ? m.error_server_hint() : undefined;
}
