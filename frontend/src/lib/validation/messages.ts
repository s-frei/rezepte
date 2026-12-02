import { m } from '#lib/paraglide/messages.js';
import { getLocale } from '#lib/paraglide/runtime.js';
import type { Problem } from './rule';

/** A field's own how for a problem kind, where it knows a better fix than the general one. */
export type FieldCopy = { tooLong?: string };

const n = (x = 0) => x.toLocaleString(getLocale());

function catalog(
	{ kind, limit, actual, exclusive }: Problem,
	marked: boolean
): { why: string; how: string } {
	switch (kind) {
		case 'tooLong': {
			const over = actual === undefined || limit === undefined ? undefined : actual - limit;
			return {
				why:
					over === undefined
						? limit === 1
							? m.validation_too_long_max_why_one()
							: m.validation_too_long_max_why({ max: n(limit) })
						: over === 1
							? m.validation_too_long_why_one()
							: m.validation_too_long_why({ count: n(over) }),
				// Without the length (a server refusal) the why already names
				// the limit; the how only says what to do.
				how:
					over === undefined
						? m.validation_shorten_how()
						: marked
							? limit === 1
								? m.validation_too_long_how_one()
								: m.validation_too_long_how({ max: n(limit) })
							: limit === 1
								? m.validation_too_long_text_how_one()
								: m.validation_too_long_text_how({ max: n(limit) })
			};
		}
		case 'tooShort':
			return {
				why:
					limit === 1
						? m.validation_too_short_why_one()
						: m.validation_too_short_why({ min: n(limit) }),
				how: m.validation_too_short_how()
			};
		case 'required':
			return { why: m.validation_required_why(), how: m.validation_required_how() };
		case 'blank':
			return { why: m.validation_blank_why(), how: m.validation_blank_how() };
		case 'notNumber':
			return { why: m.validation_not_number_why(), how: m.validation_not_number_how() };
		case 'aboveMax':
			if (exclusive) {
				return {
					why: m.validation_less_than_why({ max: n(limit) }),
					how: m.validation_less_than_how({ max: n(limit) })
				};
			}
			return {
				why: m.validation_above_max_why({ max: n(limit) }),
				how: m.validation_above_max_how({ max: n(limit) })
			};
		case 'belowMin':
			if (exclusive) {
				return {
					why: m.validation_more_than_why({ min: n(limit) }),
					how: m.validation_more_than_how({ min: n(limit) })
				};
			}
			return {
				why: m.validation_below_min_why({ min: n(limit) }),
				how: m.validation_below_min_how({ min: n(limit) })
			};
		case 'format':
			return { why: m.validation_format_email_why(), how: m.validation_format_email_how() };
		case 'tooMany':
			return {
				why: m.validation_too_many_why({ max: n(limit) }),
				how: m.validation_too_many_how()
			};
		case 'notUnique':
			return { why: m.validation_not_unique_why(), how: m.validation_not_unique_how() };
		case 'taken':
			return { why: m.validation_taken_why(), how: m.validation_taken_how() };
		case 'pattern':
		case 'app':
			return { why: m.validation_pattern_why(), how: m.validation_pattern_how() };
	}
}

/**
 * The two lines under a field: why it is refused, how to fix it. `marked`
 * is a field that marks its excess (`Textarea`), so a length's how points at
 * the marked part; any other field says to shorten the text, since the
 * why already says by how much. `copy.tooLong` is a field's own how for
 * text over its limit; every other kind keeps the general one.
 */
export function describe(
	problem: Problem,
	copy?: FieldCopy,
	marked = false
): { why: string; how: string } {
	const text = catalog(problem, marked);
	const own = problem.kind === 'tooLong' ? copy?.tooLong : undefined;
	return { why: problem.why ?? text.why, how: own ?? problem.how ?? text.how };
}

/** What a screen reader hears as the room in a field changes: characters left, or over when negative. */
export function announce(left: number): string {
	const count = Math.abs(left);
	if (left >= 0) {
		return count === 1
			? m.validation_left_announce_one()
			: m.validation_left_announce({ count: n(count) });
	}
	return count === 1
		? m.validation_over_announce_one()
		: m.validation_over_announce({ count: n(count) });
}
