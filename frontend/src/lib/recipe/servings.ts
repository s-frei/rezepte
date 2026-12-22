/**
 * Storage rules for the servings a user picked on a recipe. Split from
 * `servings.svelte.ts` (the rune store) so they can be unit tested without
 * a browser, like `theme.ts` next to `theme.svelte.ts`.
 */
import { rules } from '#lib/validation/fields.js';

/** The schema's bounds, which the editor validates too; the stepper never leaves them. */
export const SERVINGS_MIN = rules.recipe.servings.minimum;
export const SERVINGS_MAX = rules.recipe.servings.maximum;

/** One `localStorage` entry per recipe: `rezepte-servings:<recipeId>` → "6". */
export const SERVINGS_STORAGE_PREFIX = 'rezepte-servings:';

export function servingsKey(recipeId: string): string {
	return `${SERVINGS_STORAGE_PREFIX}${recipeId}`;
}

/** Whole servings within [1, 99]; `NaN` counts as the minimum. */
export function clampServings(value: number): number {
	if (Number.isNaN(value)) {
		return SERVINGS_MIN;
	}
	return Math.min(SERVINGS_MAX, Math.max(SERVINGS_MIN, Math.round(value)));
}

/**
 * The next whole number of servings up or down. From a fraction, as a linked
 * recipe's need may be, the one beside it: 2.5 goes to 3 or 2, and 0.999,
 * a rounded 1, to 2. A step that would leave the range returns `value`; a
 * need above it still goes down.
 */
export function stepServings(value: number, delta: 1 | -1): number {
	const near = Math.round(value);
	const at = Math.abs(value - near) <= 0.01 * near ? near : value;
	const next = delta > 0 ? Math.floor(at) + 1 : Math.ceil(at) - 1;
	return next < SERVINGS_MIN || (delta > 0 && next > SERVINGS_MAX) ? value : next;
}

/** A stored value is only trusted when it is a whole number inside the range. */
export function parseServings(raw: string | null): number | null {
	if (raw === null || !/^\d{1,4}$/.test(raw)) {
		return null;
	}
	const value = Number(raw);
	return value >= SERVINGS_MIN && value <= SERVINGS_MAX ? value : null;
}

/**
 * A link's `?servings=`, as the week opens a planned recipe: a whole number,
 * clamped into the range; anything else is no ask at all.
 */
export function servingsParam(raw: string | null): number | null {
	return raw !== null && /^\d{1,4}$/.test(raw) ? clampServings(Number(raw)) : null;
}

/** More servings than any need; an address past it was not written by the app. */
const NEED_MAX = 100_000;

/** Servings of a linked recipe in an address: exact enough that a third of 3 kg still reads "1 kg". */
export const needText = (need: number): string => String(Math.round(need * 1e6) / 1e6);

/** What `needText` wrote, a fraction or not; null when missing or no amount. */
export function needParam(raw: string | null): number | null {
	const need = Number(raw);
	return need > 0 && need <= NEED_MAX ? need : null;
}
