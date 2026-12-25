import { ApiError } from '#lib/api/client.js';
import { m } from '#lib/paraglide/messages.js';
import { isGeneric, refusalSentence, refusedWith } from '#lib/validation/server-errors.js';

/**
 * What the import card says for a recipe that did not go in: catalog copy
 * by the refusal's code, never the server's English text.
 */
export function importFailure(error: unknown): string {
	if (!(error instanceof ApiError)) return m.settings_transfer_import_error_failed();
	// Status 0 is no answer at all: the network, not a refusal.
	if (error.status === 0) return m.settings_transfer_import_error_network();
	if (refusedWith(error, 'role_required')) return m.settings_transfer_import_error_forbidden();
	if (tooLarge(error)) return m.settings_transfer_import_error_too_large();
	// The file itself: unreadable, or a recipe in it the schema refuses,
	// which is a 422 whose code is whatever the schema's rule was.
	if (refusedWith(error, 'unreadable_file') || error.status === 422) {
		return m.settings_transfer_import_error_invalid();
	}
	// Any other refusal says what its code says; one with no words of its
	// own is the general failure, never "the file is invalid".
	const first = error.errors[0];
	const said = first && !isGeneric(first.code) ? refusalSentence(first) : null;
	return said ?? m.settings_transfer_import_error_failed();
}

/**
 * What it says when a collection's closing request fails. `final`: the file
 * itself is refused, so it can only fail again. `whole`: over the file's list
 * of collections, not this one, so every other would meet the same.
 */
export function closingFailure(error: unknown): {
	message: string;
	final: boolean;
	whole: boolean;
} {
	if (error instanceof ApiError && error.status === 422) {
		const at = error.errors[0]?.location ?? '';
		return {
			message: m.settings_transfer_closing_error_invalid(),
			final: true,
			whole: at === 'collections.json' || at === 'created.json'
		};
	}
	return { message: closingMessage(error), final: false, whole: false };
}

function closingMessage(error: unknown): string {
	if (!(error instanceof ApiError)) return m.settings_transfer_closing_error_failed();
	if (error.status === 0) return m.settings_transfer_import_error_network();
	if (refusedWith(error, 'role_required')) return m.settings_transfer_import_error_forbidden();
	if (tooLarge(error)) return m.settings_transfer_closing_error_too_large();
	return m.settings_transfer_closing_error_failed();
}

function tooLarge(error: ApiError): boolean {
	// A 413 with no body at all is a reverse proxy's cap, not the API's
	// answer: the commonest one an import meets.
	const proxyCap = error.errors.length === 0 && error.status === 413;
	return proxyCap || refusedWith(error, 'file_too_large', 'request_too_large');
}
