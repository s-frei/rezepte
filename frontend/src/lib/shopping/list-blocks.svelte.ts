import {
	getShoppingList,
	listLinkedRecipes,
	type LinkedOnList,
	type ShoppingItem,
	type ShoppingList
} from '#lib/api/shopping.js';
import { typedNeed } from '#lib/recipe/links.js';
import { pickKey } from './add.js';
import type { ListBlock } from './join.js';

/** A list as it answered, its items by id: a dialog asks for them at every tick. */
type Known = {
	list: ShoppingList;
	linked: LinkedOnList[];
	items: Record<string, ShoppingItem | undefined>;
	/** The blocks asked for so far, by recipe: built once, however often a tick asks. */
	blocks: Record<string, ListBlock | undefined>;
};

export const known = (list: ShoppingList, linked: LinkedOnList[]): Known => ({
	list,
	linked,
	items: Object.fromEntries(list.items.map((item) => [item.id, item])),
	blocks: {}
});

/** A linked recipe's block on a list, its items by the key of their line. */
export function blockOf(on: Known, recipeId: string): ListBlock | undefined {
	const entry = on.list.entries.find((e) => e.linked && e.recipeId === recipeId);
	const today = on.linked.find((l) => l.recipeId === recipeId);
	if (!entry?.linked || !today) return undefined;
	return {
		need: entry.linked.need,
		typed: typedNeed(entry.linked.for),
		whole: entry.linked.whole,
		base: entry.baseServings,
		batch: today.batch,
		items: Object.fromEntries(
			today.items.flatMap(({ group, index, itemId }) => {
				const item = on.items[itemId];
				return item ? [[pickKey(group, index), item]] : [];
			})
		)
	};
}

/**
 * The linked recipes' blocks on a list, so an add dialog can say what a tap
 * adds to them. Follows `listId`; '' asks for nothing and knows of none. Until
 * another list's answer is there the last one stands, so the dialog changes
 * once; before the first, `unknown` says to hold the blocks back.
 */
export class ListBlocks {
	#on = $state.raw<Known | null>(null);
	/** The list whose blocks are known, or could not be loaded: the last one until another's are. */
	#settled = $state('');

	constructor(listId: () => string) {
		// Derived, so that what `listId` reads can change without a refetch.
		const wanted = $derived(listId());
		$effect(() => {
			const id = wanted;
			if (!id) {
				this.#settled = '';
				this.#on = null;
				return;
			}
			let gone = false;
			Promise.all([getShoppingList(id), listLinkedRecipes(id)]).then(
				([list, { items: linked }]) => {
					if (gone) return;
					this.#on = known(list, linked);
					this.#settled = id;
				},
				() => {
					if (gone) return;
					this.#on = null;
					this.#settled = id;
				}
			);
			return () => {
				gone = true;
			};
		});
	}

	/** The list whose blocks stand: its request was answered, or failed. */
	get list() {
		return this.#settled;
	}

	/** Whether nothing can be said yet: no list is picked, or none was read before this one. */
	unknown(listId: string) {
		return !listId || (!this.#on && this.#settled !== listId);
	}

	/** The recipe's own block and what the list says of it today. */
	#at(recipeId: string) {
		return {
			entry: this.#on?.list.entries.find((e) => e.linked && e.recipeId === recipeId),
			today: this.#on?.linked.find((l) => l.recipeId === recipeId)
		};
	}

	/**
	 * The recipes on the list that link this one: what those miss of it, which
	 * an add covers first, the block of the others, and the servings that are
	 * there for nobody else.
	 */
	holders(recipeId: string) {
		const { entry, today } = this.#at(recipeId);
		const missing = today?.missing ?? [];
		return {
			missing: missing.reduce((sum, n) => sum + n.need, 0),
			typed: typedNeed(missing),
			titles: missing.map((n) => n.title),
			block: entry?.linked,
			extra: (this.#on?.list.entries ?? [])
				.filter((e) => !e.linked && e.recipeId === recipeId)
				.reduce((sum, e) => sum + e.servings, 0)
		};
	}

	of(recipeId: string): ListBlock | undefined {
		const on = this.#on;
		if (!on) return undefined;
		if (!(recipeId in on.blocks)) on.blocks[recipeId] = blockOf(on, recipeId);
		return on.blocks[recipeId];
	}
}
