// Whole class names, so Tailwind finds them in the source.
const TINTS = ['bg-tint-1', 'bg-tint-2', 'bg-tint-3'];

/**
 * Deterministically maps a recipe's or a collection's id to the background class of one of the
 * three placeholder tint tokens (`tint-1` / `tint-2` / `tint-3`).
 *
 * Used to give one without a picture a stable background color (the same
 * id always renders in the same tint), while spreading them
 * roughly evenly across the three tones. The hash itself has no meaning
 * beyond that - it's not a content fingerprint.
 */
export function tintFor(id: string): string {
	let hash = 0;
	for (let i = 0; i < id.length; i++) {
		// `| 0` keeps the running hash a 32-bit signed integer, both to match
		// common string-hash implementations and to keep `Math.abs` below safe
		// (its largest possible input is 2^31, well within Number.MAX_SAFE_INTEGER).
		hash = (hash * 31 + id.charCodeAt(i)) | 0;
	}
	return TINTS[Math.abs(hash) % TINTS.length];
}

/**
 * The first letter or digit of a title, uppercased, or `?` when it has none.
 * Skips leading emoji, quotes and punctuation, which `charAt(0)` would show
 * (an emoji even as half a surrogate pair); `\p{L}\p{N}` matches whole code points.
 */
export function initialFor(title: string): string {
	return title.match(/[\p{L}\p{N}]/u)?.[0].toLocaleUpperCase() ?? '?';
}
