import type { ShoppingEntry, ShoppingList } from '#lib/api/shopping.js';
import { isWholeNeed, wholeServings } from '#lib/recipe/links.js';
import { roundScaled, scaleQuantity } from '#lib/recipe/scale.js';

/**
 * Servings of a linked recipe that go on a list for `need`, `batch` being one
 * recipe: the need itself, or with `whole` as many whole recipes as cover it.
 * The service owns the rule (`Bought` in service/internal/shopping/linked.go);
 * the vectors in its testdata/need.json pin both.
 */
export function bought(need: number, batch: number, whole: boolean): number {
	return whole || isWholeNeed(need, batch) ? wholeServings(need, batch) : need;
}

/** The titles of the entries that go with one, and of the linked recipes whose amounts change. */
export type Leaving = { gone: string[]; changed: string[] };

/**
 * What taking `entry` off does to the rest of the list: the block of a recipe
 * only it links goes, and so does a recipe that has nothing but that block. A
 * block bought whole keeps its amounts while its recipes still cover the rest.
 */
export function leaving(list: ShoppingList, entry: ShoppingEntry): Leaving {
	const others = withoutHidden(list, []).entries.filter((e) => e.id !== entry.id);
	const after = new Map(withoutHidden(list, [entry.id]).entries.map((e) => [e.id, e]));
	const titles = (some: ShoppingEntry[]) => some.map((e) => e.title);
	return {
		gone: titles(others.filter((e) => !after.has(e.id))),
		changed: titles(
			others.filter((e) => {
				const left = after.get(e.id);
				return left && left.linked?.bought !== e.linked?.bought;
			})
		)
	};
}

/**
 * The list as the service would answer it once the entries and items in
 * `hidden` are gone: a linked recipe's block shrinks to what the entries left
 * need and stands behind the first of them, and goes when none is left. The
 * amounts scale from the rounded ones on the list, so they can be a rounding
 * step off until the service has answered.
 */
export function withoutHidden(list: ShoppingList, hidden: string[]): ShoppingList {
	const gone = new Set(hidden);
	const items = list.items.filter((i) => !gone.has(i.id));
	const hasItems = new Set(items.map((i) => i.entryId));

	const blocks = new Map<string, ShoppingEntry>();
	const scale = new Map<string, { from: number; to: number }>();
	for (const e of list.entries) {
		if (!e.linked || gone.has(e.id) || !hasItems.has(e.id)) continue;
		const users = e.linked.for.filter((n) => !gone.has(n.entryId));
		if (users.length === 0) continue;
		if (users.length === e.linked.for.length) {
			blocks.set(e.id, e);
			continue;
		}
		const need = users.reduce((sum, n) => sum + n.need, 0);
		const to = bought(need, e.baseServings, e.linked.whole);
		scale.set(e.id, { from: e.linked.bought, to });
		blocks.set(e.id, { ...e, linked: { ...e.linked, need, bought: to, for: users } });
	}

	const entries: ShoppingEntry[] = [];
	for (const e of list.entries) {
		if (e.linked || gone.has(e.id)) continue;
		const links = e.links.map((l) =>
			l.entryId && !blocks.has(l.entryId) ? { ...l, entryId: null } : l
		);
		// Bought itself, an entry still stays while a recipe it links is to buy.
		if (!hasItems.has(e.id) && !links.some((l) => l.entryId)) continue;
		// Unchanged, it stays the same object, which `rowsOf` knows its rows by.
		entries.push(links.every((l, i) => l === e.links[i]) ? e : { ...e, links });
		for (const { entryId } of links) {
			const block = entryId ? blocks.get(entryId) : undefined;
			if (block?.linked?.for[0].entryId === e.id) entries.push(block);
		}
	}

	const kept = new Set(entries.map((e) => e.id));
	return {
		...list,
		entries,
		items: items
			.filter((i) => !i.entryId || kept.has(i.entryId))
			.map((i) => {
				const s = i.entryId ? scale.get(i.entryId) : undefined;
				if (!s || s.from === s.to || i.quantity === null) return i;
				return { ...i, quantity: roundScaled(scaleQuantity(i.quantity, s.from, s.to), i.unit) };
			})
	};
}
