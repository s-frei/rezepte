// The collections section of a transfer slip, shared by the Export and the
// Import card: what each row holds and which ones come along.
import type { ResolvedPathname } from '$app/types';
import type { CollectionPicture } from '#lib/api/collections.js';
import type { ImageFocus } from '#lib/images/focus.js';
import { m } from '#lib/paraglide/messages.js';

/** What the last import did with a collection. */
export type CollectionOutcome =
	| { kind: 'sending' }
	| { kind: 'done'; did: 'created' | 'extended' | 'unchanged' }
	/** `final`: trying again can only fail again. `whole`: so does every other collection. */
	| { kind: 'failed'; message: string; final: boolean; whole?: boolean };

/** A collection an import of this slip wrote. A later failure leaves it. */
export type WrittenCollection = {
	href: ResolvedPathname;
	/** The ids of the recipes the imports put into it. */
	held: ReadonlySet<string>;
	/** The row's recipes as they left it, whatever is ticked since. */
	recipes: TransferCollection['recipes'];
};

/** A collection of the slip, with its recipes in its order. */
export type TransferCollection = {
	slug: string;
	title: string;
	/** The collection here, for its stored picture or its tint; an import has the tint only. */
	cover?: { collectionId: string; picture: CollectionPicture | null };
	/** The archive's picture on import, as an object URL. */
	thumb?: string | null;
	/** What an import will do: create it, or add `added` recipes to the one here. */
	plan?: { exists: boolean; added: number };
	/** `reason` says why a recipe does not come along, or did not; null when it does. */
	recipes: {
		key: string;
		title: string;
		thumb: string | null;
		crop?: { focus?: ImageFocus | null; width?: number | null; height?: number | null };
		reason: string | null;
		/** On import: it comes along as the recipe already here, not from the file. */
		here?: boolean;
	}[];
	outcome?: CollectionOutcome;
	written?: WrittenCollection;
};

/** Counted once per list of recipes: a row asks about eight times per render,
 * and a card builds the lists anew when a tick changes them, never in place. */
const counted = new WeakMap<TransferCollection['recipes'], number>();

/** The recipes of a collection that come along. */
export function tickedOf(c: TransferCollection): number {
	let count = counted.get(c.recipes);
	if (count === undefined) {
		count = c.recipes.filter((r) => r.reason === null).length;
		counted.set(c.recipes, count);
	}
	return count;
}

/** On import: it is here already and holds every recipe the file has for it. */
export const nothingNew = (c: TransferCollection) =>
	!c.written && c.plan?.exists === true && c.plan.added === 0;

/**
 * Ticked, and at least one of its recipes comes along. `take` holds what was
 * ticked or unticked by hand; else one comes along unless it has nothing new.
 */
export const comesAlong = (c: TransferCollection, take: Record<string, boolean>) =>
	tickedOf(c) > 0 && (take[c.slug] ?? !nothingNew(c));

/** What an import did with a collection, in a word. */
export function didText(did: 'created' | 'extended' | 'unchanged'): string {
	if (did === 'created') return m.settings_transfer_collection_created();
	if (did === 'extended') return m.settings_transfer_collection_extended();
	return m.settings_transfer_collection_unchanged();
}
