import Carrot from '@lucide/svelte/icons/carrot';
import Tag from '@lucide/svelte/icons/tag';
import TextAlignStart from '@lucide/svelte/icons/text-align-start';
import type { FindPart, PantryItem, SearchFind } from '#lib/api/recipes.js';
import { m } from '#lib/paraglide/messages.js';
import { tickCovers } from './ticks.js';

/** Each field's icon, the same on a card and in the command palette. */
export const findIcons = { tags: Tag, ingredients: Carrot, description: TextAlignStart };

/** The field's name, plural when it names more than one find. */
export function findLabel(find: SearchFind): string {
	const several = find.items.length + (find.field === 'description' ? 0 : find.more) > 1;
	switch (find.field) {
		case 'tags':
			return several ? m.search_find_tags() : m.search_find_tag();
		case 'ingredients':
			return several ? m.search_find_ingredients() : m.search_find_ingredient();
		default:
			return m.search_find_description();
	}
}

/** The find as plain text, for the tooltip of a line cut short. */
export function findText(find: SearchFind): string {
	return find.items.map(itemText).join(', ');
}

/**
 * What a recipe still needs once the ticks have covered what they serve:
 * `before` itself when a tick leaves it as it was, so a card whose list
 * stays draws nothing again.
 */
export function missingAfterTicks(
	missing: PantryItem[],
	ticked: PantryItem[],
	before?: PantryItem[]
): PantryItem[] {
	const next = missing.filter((need) => !tickCovers(ticked, need.key));
	const same = before?.length === next.length && next.every((need, i) => need === before[i]);
	return same ? before : next;
}

/**
 * The missing line's items as find parts: the one the tick row's hovered
 * pill names is marked whole, the others keep the text search's hits.
 */
export function missingParts(
	items: PantryItem[],
	hits: Map<string, FindPart[]>,
	highlightKey: string | null
): { parts: FindPart[] }[] {
	return items.map((item) => ({
		parts:
			item.key === highlightKey
				? [{ text: item.name, hit: true }]
				: (hits.get(item.name) ?? [{ text: item.name, hit: false }])
	}));
}

/** The first `fits` names and how many that leaves out. */
export function clampNames(names: string[], fits: number): { shown: string[]; more: number } {
	const shown = names.slice(0, fits);
	return { shown, more: names.length - shown.length };
}

/**
 * Which names may hyphenate: only one wider than the room it starts in,
 * the room after the line's icon for the first and a full line for the
 * rest, its comma counted. Every other name stays whole. `measure` gets
 * the text and the name's index, so it can set a name with a hit bold; it comes
 * from a canvas, which can set a name a fraction narrower than the layout
 * does, so a name within 1px of its room counts as too wide; that only
 * allows a break, it never forces one.
 */
export function longNames(
	names: string[],
	rooms: { first: number; line: number },
	measure: (text: string, i: number) => number
): boolean[] {
	return names.map(
		(name, i) =>
			measure(i < names.length - 1 ? `${name},` : name, i) >
			(i === 0 ? rooms.first : rooms.line) - 1
	);
}

/**
 * The text finds without an ingredient find the card's pantry lines already
 * name, so an ingredient is named once per card; the lines mark its hit.
 * A find with more matches than it lists keeps its line, since what it
 * leaves out may be no pantry name (water never counts as missing).
 */
export function dedupeTextFinds(finds: SearchFind[], pantryNames: string[]): SearchFind[] {
	return finds.filter(
		(find) =>
			find.field !== 'ingredients' ||
			find.more > 0 ||
			!find.items.every((item) => pantryNames.includes(itemText(item)))
	);
}

/** An item of a find as plain text. */
export function itemText(item: SearchFind['items'][number]): string {
	return item.parts.map((part) => part.text).join('');
}
