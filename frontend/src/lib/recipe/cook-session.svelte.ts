import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { sameNeed } from './links';
import { needParam, needText } from './servings';

/**
 * This visit to cook mode, per tab: where each recipe stands, which linked
 * ones are done, and an amount the cook changed inside one. A linked recipe
 * stands apart in each recipe that links it, its holder: a dough finished for
 * the tart is not made for the pizza. One `sessionStorage` entry per value,
 * so a reload keeps them and a new tab starts fresh; blocked storage leaves
 * them for this page view.
 */
const PREFIX = 'rezepte:cook-';

function stored(): [string, string][] {
	try {
		return Object.keys(sessionStorage)
			.filter((key) => key.startsWith(PREFIX))
			.map((key) => [key.slice(PREFIX.length), sessionStorage.getItem(key) ?? '']);
	} catch {
		return [];
	}
}

export class CookSession {
	private values = new SvelteMap(stored());

	private put(key: string, value: string | null): void {
		// Nothing to write: effects call this with what is already there. Not
		// tracked, or such an effect would run again for its own write.
		if (untrack(() => this.values.get(key) ?? null) === value) return;
		if (value === null) this.values.delete(key);
		else this.values.set(key, value);
		try {
			if (value === null) sessionStorage.removeItem(PREFIX + key);
			else sessionStorage.setItem(PREFIX + key, value);
		} catch {
			// No storage: kept for this page view.
		}
	}

	/** The step the recipe was left on, 0-based; -1 is the screen before the first, null never opened. */
	step(recipeId: string, holderId = ''): number | null {
		const step = parseInt(this.values.get(`step:${recipeId}:${holderId}`) ?? '');
		return Number.isNaN(step) ? null : step;
	}
	setStep(recipeId: string, step: number, holderId = ''): void {
		this.put(`step:${recipeId}:${holderId}`, String(step));
	}

	/** Whether the cook went on from the linked recipe's last step. */
	done(recipeId: string, holderId: string): boolean {
		return this.values.has(`done:${recipeId}:${holderId}`);
	}
	setDone(recipeId: string, holderId: string): void {
		this.put(`done:${recipeId}:${holderId}`, '1');
	}

	/** The linked recipe starts over in this holder: its step and its check go, a changed amount stays. */
	restart(recipeId: string, holderId: string): void {
		this.put(`step:${recipeId}:${holderId}`, null);
		this.put(`done:${recipeId}:${holderId}`, null);
	}

	/**
	 * The linked recipes start over in this holder, at the amount it needs.
	 * Answers what puts back all that went, but nothing over newer progress.
	 */
	startOver(recipeIds: string[], holderId: string): () => void {
		const keys = recipeIds.flatMap((id) =>
			['step', 'done', 'amount'].map((kind) => `${kind}:${id}:${holderId}`)
		);
		const had = keys.map((key) => [key, this.values.get(key) ?? null] as const);
		for (const key of keys) this.put(key, null);
		return () => {
			for (const [key, value] of had)
				if (value !== null && !this.values.has(key)) this.put(key, value);
		};
	}

	/** Whether the meal was cooked to its end since cook mode was last opened. */
	finished(recipeId: string): boolean {
		return this.values.has(`finished:${recipeId}`);
	}
	setFinished(recipeId: string, finished: boolean): void {
		this.put(`finished:${recipeId}`, finished ? '1' : null);
	}

	/**
	 * The servings the cook set for a linked recipe whose holder needs `need`
	 * of it; null while it follows the need, and once that is another one.
	 */
	amount(recipeId: string, holderId: string, need: number): number | null {
		const [value, setFor] = (this.values.get(`amount:${recipeId}:${holderId}`) ?? '')
			.split(' ')
			.map(Number);
		return value > 0 && sameNeed(setFor, need) ? value : null;
	}
	setAmount(recipeId: string, holderId: string, value: number | null, need: number): void {
		this.put(`amount:${recipeId}:${holderId}`, value === null ? null : `${value} ${need}`);
	}

	/**
	 * The servings the recipe was opened at from one that links it, over the
	 * remembered ones, until the reader picks others or opens it for itself.
	 */
	need(recipeId: string): number | null {
		return needParam(this.values.get(`need:${recipeId}`) ?? null);
	}
	setNeed(recipeId: string, need: number | null): void {
		this.put(`need:${recipeId}`, need === null ? null : needText(need));
		if (need !== null) this.put(`picked:${recipeId}`, null);
	}
	/** Whether the reader picked other servings than that need, which Back does not bring back. */
	picked(recipeId: string): boolean {
		return this.values.has(`picked:${recipeId}`);
	}
	/** The reader picks servings: a need the recipe was opened at ends. */
	pick(recipeId: string): void {
		if (this.need(recipeId) !== null) this.put(`picked:${recipeId}`, '1');
		this.setNeed(recipeId, null);
	}

	/** What lay open over cook mode when the page was unloaded. */
	get over(): App.PageState['over'] {
		return this.values.get('over') as App.PageState['over'];
	}
	setOver(over: App.PageState['over']): void {
		this.put('over', over ?? null);
	}

	/** Drops an amount set against another need, so going back to that need does not bring it back. */
	dropLapsed(recipeId: string, holderId: string, need: number): void {
		if (this.amount(recipeId, holderId, need) === null)
			this.put(`amount:${recipeId}:${holderId}`, null);
	}

	/** Forgets everything (on sign-out). */
	clearAll(): void {
		for (const key of [...this.values.keys()]) this.put(key, null);
	}

	/** Forgets a recipe, linked or holder (once it is deleted). */
	clear(recipeId: string): void {
		for (const key of [...this.values.keys()])
			if (key.split(':').includes(recipeId)) this.put(key, null);
	}
}

export const cookSession = new CookSession();
