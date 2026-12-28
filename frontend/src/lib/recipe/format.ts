import { getLocale } from '#lib/paraglide/runtime.js';
import { m } from '#lib/paraglide/messages.js';
import { isWeighed } from './measures';

/**
 * The fractions a measuring spoon or a knife knows, simplest first: of two
 * equally near ones the first wins. 0 and 1 are the whole numbers around.
 */
const KITCHEN: [value: number, glyph: string][] = [
	[0, ''],
	[1, ''],
	[1 / 2, '½'],
	[1 / 3, '⅓'],
	[2 / 3, '⅔'],
	[1 / 4, '¼'],
	[3 / 4, '¾'],
	[1 / 8, '⅛']
];

// Intl formatters are expensive to build and the locale only changes on a
// reload (Paraglide's setLocale reloads the page), so one instance per locale
// is enough. Keyed on the locale rather than built once, so the pair survives
// a locale change without anyone having to find this line - the same reason
// the user list's collator is cached this way.
let numberFormat: Intl.NumberFormat | undefined;
let numberFormatLocale: string | undefined;

function decimals(): Intl.NumberFormat {
	const locale = getLocale();
	if (!numberFormat || numberFormatLocale !== locale) {
		// Callers round first (`tidy`).
		numberFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 20, useGrouping: false });
		numberFormatLocale = locale;
	}
	return numberFormat;
}

/** A plain number in the reader's language: `1.3`, in German `1,3`. */
export const formatNumber = (n: number): string => decimals().format(n);

/** Rounded to `digits` decimals, or below 0.1 to as many telling digits, so that no amount becomes 0. */
export const tidy = (n: number, digits: number): number =>
	n < 0.1 ? Number(n.toPrecision(digits)) : Math.round(n * 10 ** digits) / 10 ** digits;

/** The kitchen amount nearest to `abs`: whole ones and a fraction, never less than ⅛. */
function nearest(abs: number): { whole: number; value: number; glyph: string } {
	const whole = Math.floor(abs);
	const rest = abs - whole;
	// The epsilon settles a tie that binary representation has pushed off center.
	const [value, glyph] = KITCHEN.reduce((best, next) =>
		Math.abs(rest - next[0]) < Math.abs(rest - best[0]) - 1e-9 ? next : best
	);
	return abs > 0 && whole + value === 0
		? { whole, value: 1 / 8, glyph: '⅛' }
		: { whole, value, glyph };
}

/**
 * An ingredient quantity as somebody typed it; `unit` is what it counts.
 *
 * - `null` renders as an empty string, a whole number plain (`2`).
 * - A half, quarter or third becomes its glyph (`1 ½`), written with two
 *   decimals too: 0.33 is a third. ⅛ only for what is counted or spooned.
 * - Anything else keeps its number: up to two decimals, below 0.1 two telling
 *   digits (`0.0025`), and the locale's own separator (`1.45`, in German `1,45`).
 * - The sign is preserved (`-1 ½`).
 *
 * For display only: what is stored, added up or typed into a field stays
 * exact, and text that is read back takes `exactQuantity`.
 */
export function typedQuantity(quantity: number | null, unit: string | null): string {
	if (quantity === null) return '';
	if (Number.isInteger(quantity)) return String(quantity);

	const sign = quantity < 0 ? '-' : '';
	const abs = Math.abs(quantity);
	const { whole, value, glyph } = nearest(abs);
	const same =
		value === 1 / 8
			? !isWeighed(unit) && Math.abs(abs - whole - value) < 5e-4
			: Math.round((abs - whole) * 100) === Math.round(value * 100);
	return sign + (same && glyph ? mixed(whole, glyph) : formatNumber(tidy(abs, 2)));
}

/**
 * A converted quantity: what is measured by eye or spoon reads as the nearest
 * kitchen fraction (`0.2` eggs is `¼`, `2.6` is `2 ⅔`), and never as nothing:
 * the least is `⅛`. A weight or volume keeps its number; scaled, it reads by
 * `readScaled` (scale.ts) instead.
 */
export function formatQuantity(quantity: number | null, unit: string | null): string {
	if (quantity === null || Number.isInteger(quantity) || isWeighed(unit))
		return typedQuantity(quantity, unit);
	const { whole, value, glyph } = nearest(Math.abs(quantity));
	return (quantity < 0 ? '-' : '') + (glyph ? mixed(whole, glyph) : whole + value);
}

/** The number `formatQuantity` reads out for what is counted or spooned: 1 for 1.04, 1.125 for 1.1. */
export function readAs(quantity: number): number {
	const { whole, value } = nearest(quantity);
	return whole + value;
}

/** "1 ½", never parted at a line's end; text that is read back keeps a plain space. */
const mixed = (whole: number, glyph: string, space = '\u00a0') =>
	whole > 0 ? whole + space + glyph : glyph;

/**
 * A quantity in text that a list import reads back: a fraction only where it
 * is that number (`1 ⅓`), else up to two decimals (`1.9`, in German `1,9`),
 * below 1 three. Three behind a whole number read back as thousands: `1.234`
 * is 1234 in German text.
 */
export function exactQuantity(quantity: number | null): string {
	if (quantity === null) return '';
	const sign = quantity < 0 ? '-' : '';
	const abs = Math.abs(quantity);
	const { whole, value, glyph } = nearest(abs);
	return Math.abs(abs - whole - value) < 5e-4 && glyph
		? sign + mixed(whole, glyph, ' ')
		: sign + formatNumber(tidy(abs, abs < 1 ? 3 : 2));
}

/**
 * Formats a duration in minutes for display.
 *
 * - `null` renders as an empty string.
 * - Under an hour renders as minutes (`30 min`).
 * - An hour or more renders as hours and, when there's a remainder,
 *   minutes (`1 hr 30 min`, `2 hr`).
 *
 * - `compact` writes hours and minutes as a clock (`2:30 hr`), for the
 *   overview card's one-line time; whole hours and minutes stay as above.
 *
 * The unit copy comes from the message catalogs (`duration_*`), not
 * hardcoded here, so the examples read as the active language does.
 */
export function formatMinutes(minutes: number | null, compact = false): string {
	if (minutes === null) {
		return '';
	}
	if (minutes < 60) {
		return m.duration_minutes({ count: minutes });
	}

	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	if (rest === 0) return m.duration_hours({ count: hours });
	return compact
		? m.duration_hours_minutes_compact({ hours, minutes: String(rest).padStart(2, '0') })
		: m.duration_hours_minutes({ hours, minutes: rest });
}

/**
 * The scaling factor between two servings counts, for the "×1.5" hint:
 * up to two decimals, the locale's own decimal separator, no trailing zeros
 * (`2`, `0.5`, `2.33` in English; `0,5`, `2,33` in German).
 */
export function formatFactor(from: number, to: number): string {
	const ratio = Math.round((to / from) * 100) / 100;
	return formatNumber(ratio);
}

/**
 * "serving" for what reads as one or a part of one ("½ serving"), "servings"
 * otherwise ("1 ⅛ servings"); a `typed` count goes by its number. Two plain keys instead of
 * an inlang plural variant: no catalog uses one anywhere else, and a
 * one-vs-many split is all either language needs here.
 */
export function servingsUnit(count: number, typed = false): string {
	return count > 0 && (typed ? count : readAs(count)) <= 1
		? m.servings_unit_one()
		: m.servings_unit_other();
}

/** `4 servings`, `1 serving`, `1 ½ servings` - number and unit together on one line, for captions. */
export function formatServings(count: number): string {
	return `${formatQuantity(count, null)}\u00a0${servingsUnit(count)}`;
}

const dateFormats = new Map<string, Intl.DateTimeFormat>();

/**
 * The date formatter for `options`, one per locale: building it costs about a
 * tenth of a millisecond, and a shopping list names a day per planned entry
 * on every tick.
 */
export function dateFormat(
	options: Intl.DateTimeFormatOptions,
	locale: string = getLocale()
): Intl.DateTimeFormat {
	const key = `${locale}:${JSON.stringify(options)}`;
	let format = dateFormats.get(key);
	if (!format) {
		format = new Intl.DateTimeFormat(locale, options);
		dateFormats.set(key, format);
	}
	return format;
}

/**
 * An API timestamp as a long date in the active locale (`March 3, 2026` in
 * English, `3. März 2026` in German). Anything the browser cannot parse
 * renders as an empty string rather than the "Invalid Date" the formatter
 * would otherwise produce - the colophon this feeds reads as a sentence, and
 * a broken date there should go quiet.
 */
export function formatDate(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return '';
	return dateFormat({ day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

/**
 * A day in the active locale, with its weekday by default
 * (`Sunday, September 27`, `Sonntag, 27. September`) or without it
 * (`September 27`, `27. September`) - the date the overview's running head
 * prints for today, short where a phone has no room for the weekday - and
 * with the year only when asked (`Wednesday, December 24, 2025`).
 */
export function formatDay(date: Date, { weekday = true, year = false } = {}): string {
	return dateFormat({
		weekday: weekday ? 'long' : undefined,
		day: 'numeric',
		month: 'long',
		year: year ? 'numeric' : undefined
	}).format(date);
}

/** A time of day, HH:MM in the active locale: a diary entry's, or when a timer ends. */
export function formatTime(at: Date | number): string {
	return dateFormat({ hour: '2-digit', minute: '2-digit' }).format(at);
}

/** "3 recipes", for a collection's contents and the like; words for none. */
export function recipesCount(count: number): string {
	if (count === 0) return m.recipe_collections_count_none();
	return count === 1 ? m.recipe_collections_count_one() : m.recipe_collections_count({ count });
}
