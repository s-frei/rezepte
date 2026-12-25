import { toast } from 'svelte-sonner';
import { ApiError } from '#lib/api/client.js';
import { ACCEPTED_IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_IMAGES } from '#lib/api/recipes.js';
import { m } from '#lib/paraglide/messages.js';
import { refusalOr } from '#lib/recipe/access.js';
import { hasCode, uploadRefusal } from '#lib/validation/server-errors.js';

/**
 * Keeps the picked files that may be uploaded and toasts once per reason for
 * the rest. The server would answer 413/415 anyway; refusing here saves
 * pushing megabytes over the wire first. At most `room` files are kept; the
 * rest get `limitMessage`.
 */
export function acceptFiles(files: File[], room: number, limitMessage: string): File[] {
	const typed = files.filter((f) => ACCEPTED_IMAGE_TYPES.includes(f.type));
	const accepted = typed.filter((f) => f.size <= MAX_IMAGE_BYTES);
	if (typed.length < files.length) toast.error(m.images_rejected_type());
	if (accepted.length < typed.length) toast.error(m.images_rejected_size());
	if (accepted.length > room) toast.error(limitMessage);
	return accepted.slice(0, Math.max(0, room));
}

/**
 * What went wrong with an upload, in the user's terms: what the refusal's
 * code says (too small, too many pixels, too large a file, not a photo
 * format, unreadable), never the status alone. `forbidden` is what a lock
 * says for another thing than a recipe (`refusalOr`).
 */
export function uploadErrorMessage(error: unknown, forbidden?: string): string {
	if (error instanceof ApiError) {
		const first = error.errors[0];
		// The two the browser's own pre-check words, in the same words.
		// A 413 with no code at all is not the API's answer but a reverse
		// proxy's, cutting the upload at a cap of its own.
		const tooLarge = hasCode(first, 'file_too_large') || hasCode(first, 'request_too_large');
		if (tooLarge || (!first && error.status === 413)) return m.images_rejected_size();
		if (hasCode(first, 'unsupported_type')) return m.images_rejected_type();
		if (hasCode(first, 'too_many')) {
			return m.images_limit_reached({ count: first?.limit ?? MAX_IMAGES });
		}
		const said = uploadRefusal(first);
		if (said) return said;
	}
	return refusalOr(error, m.images_upload_error(), forbidden);
}
