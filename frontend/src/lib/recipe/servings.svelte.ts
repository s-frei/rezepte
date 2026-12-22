import { untrack } from 'svelte';
import { load, save } from '#lib/storage.js';
import { cookSession } from './cook-session.svelte';
import { clampServings, parseServings, servingsKey } from './servings';

function writeStored(recipeId: string, value: number | null): void {
	save(servingsKey(recipeId), value === null ? null : String(value));
}

/**
 * The servings a user wants for one recipe. `base` is the recipe's stored
 * `servings` (the baseline every quantity is written for); `value` starts
 * from `localStorage` when a choice was made earlier, otherwise from `base`.
 * Only a choice that differs from the baseline is persisted, so a recipe
 * that was never scaled leaves no key behind.
 */
export class Servings {
	readonly recipeId: string;
	readonly base: number;
	value = $state(1);

	/**
	 * `asked`, the week's planned servings, wins and is kept as the choice.
	 * `need`, what a linking recipe needs, wins without becoming the choice; the
	 * recipe page gives it from its address and keeps it for the visit, where
	 * cook mode, which gives none, finds it.
	 */
	constructor(recipeId: string, base: number, asked: number | null = null, need?: number | null) {
		this.recipeId = recipeId;
		this.base = base;
		const visit = need === undefined ? untrack(() => cookSession.need(recipeId)) : need;
		this.value = visit ?? parseServings(load(servingsKey(recipeId))) ?? base;
		if (asked !== null) {
			this.value = asked;
			writeStored(recipeId, asked === base ? null : asked);
		}
	}

	/** True while the list shows scaled quantities. */
	get scaled(): boolean {
		return this.value !== this.base;
	}

	set(next: number): void {
		const clamped = next === this.value ? next : clampServings(next);
		this.value = clamped;
		cookSession.pick(this.recipeId);
		writeStored(this.recipeId, clamped === this.base ? null : clamped);
	}

	reset(): void {
		this.set(this.base);
	}
}

/** One store per (recipe, page); the detail page and cook mode never share an instance, only the storage key. */
export function createServings(
	recipeId: string,
	base: number,
	asked: number | null = null,
	need?: number | null
): Servings {
	return new Servings(recipeId, base, asked, need);
}

/** Forgets the choice for a recipe (called when the recipe is deleted). */
export function clearServings(recipeId: string): void {
	writeStored(recipeId, null);
}
