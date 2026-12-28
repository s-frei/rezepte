import type {
	Department,
	ListPerson,
	PlanRef,
	ShoppingEntry,
	ShoppingItem,
	ShoppingList
} from '#lib/api/shopping.js';
import { getLocalTimeZone, today } from '@internationalized/date';
import { dayNames, mondayOf } from '#lib/mealplan/week.js';
import { m } from '#lib/paraglide/messages.js';
import type { LinkForm } from '#lib/api/recipes.js';
import { getLocale, type Locale } from '#lib/paraglide/runtime.js';
import { exactQuantity, formatNumber, readAs, tidy, typedQuantity } from '#lib/recipe/format.js';
import { lineUnit } from '#lib/recipe/links.js';
import { dimensionOf, fromBase, toBase } from '#lib/recipe/measures.js';
import { readScaled, toTheGram } from '#lib/recipe/scale.js';
import { rules } from '#lib/validation/fields.js';
import { foldNames, holderNames } from '#lib/user/holders.js';
import { DEPARTMENTS } from './departments';
import type { Leaving } from './need';
import type { ListView } from './view.svelte';

export type Source = {
	itemId: string;
	/** Formatted quantity and unit; '' if none. */
	amount: string;
	/** Title of the entry the item came from; null for a free item. */
	recipe: string | null;
	/** The plan the recipe came from: a department row marks it with the plan's icon and names it to a screen reader. */
	plan: PlanRef | null;
	/** Who typed a free item in, so the row can show their mark and the page say "by you". */
	addedBy: ListPerson | null;
	/**
	 * `addedBy` the way the people on the list call them: the first name, the full
	 * name when two people on the list share it (`holderNames`).
	 */
	addedByName: string | null;
	note: string | null;
	/** A free item whose adder's account is gone. */
	formerMember: boolean;
	/** Its items are ticked though the row is not (ticked by recipe): shown struck through, left out of `total`. */
	checked: boolean;
};

export type Row = {
	key: string;
	name: string;
	itemIds: string[];
	/** One per recipe (or per person who typed it in) and unit, amounts added up. */
	sources: Source[];
	/**
	 * What is still to buy, added up per unit ("3 Stück", "2 Stück + 200 g");
	 * '' when nothing has an amount, or when an item without one would hide in the sum.
	 */
	total: string;
	/** All items checked. */
	checked: boolean;
	/** Another device just ticked all of it (`ListState.shown`): shown ticked in its place a moment. */
	lingering: boolean;
	/** Who ticked its items, each person once. */
	checkedBy: ListPerson[];
};

/** What a planned day is read against: the reader's language and today. */
export type Now = { locale: Locale; today: string };

const now = (): Now => ({ locale: getLocale(), today: today(getLocalTimeZone()).toString() });

/**
 * The day a planned entry is for: "Mi" / "Wed" in this week, with the date
 * beyond it ("Mi 25." / "Wed 25"); null for one added by hand or from the tray.
 */
export function plannedDay(entry: ShoppingEntry, at: Now = now()): string | null {
	if (!entry.planDay) return null;
	const names = dayNames(entry.planDay, at.locale);
	return mondayOf(entry.planDay) === mondayOf(at.today)
		? names.weekday
		: `${names.weekday} ${names.number}`;
}

/** "Mi · Curry": an entry's title after its planned day, when it has one. */
export function entryTitle(entry: ShoppingEntry, at: Now = now()): string {
	const day = plannedDay(entry, at);
	return day ? `${day} · ${entry.title}` : entry.title;
}

/** The undo toast of an entry taken off: what leaves the list with it and whose amounts change, by name. */
export function removedText(name: string, { gone, changed }: Leaving): string {
	const names = foldNames([name, ...gone]);
	return changed.length === 0
		? m.list_removed({ name: names })
		: m.list_removed_linked({ removed: names, changed: foldNames(changed) });
}

/**
 * An amount and what it counts; `linkedAs` as on a recipe's line, `typed`
 * when it is the number somebody wrote, not one scaled from it.
 */
export type Amount = {
	quantity: number | null;
	unit: string | null;
	linkedAs?: LinkForm;
	typed?: boolean;
};

/** "2 Stück", "667 g", "2"; as written for a `typed` one; '' without an amount or unit. */
export function amountText({ quantity, unit, typed }: Omit<Amount, 'linkedAs'>): string {
	const { text, unit: reads } =
		quantity === null || typed
			? { text: typedQuantity(quantity, unit), unit }
			: readScaled(quantity, unit, 2);
	return [text, reads].filter(Boolean).join(' ');
}

/** The largest number an item takes, and so an import reads. */
const MOST = rules.shopping.quantity.maximum;

/**
 * The same as text a list import reads back, nothing rounded for the eye but a
 * scaled weight or volume to the gram. One with a third decimal goes in the
 * small unit, "1333 g": "1.333 kg" reads back as 1333 kg. Past the most an
 * import takes, a weight goes in the large unit with two decimals.
 */
const exactText = ({ quantity, unit, typed }: Amount) => {
	const kind = dimensionOf(unit);
	let text = exactQuantity(quantity);
	if (quantity !== null && (kind === 'mass' || kind === 'volume')) {
		const exact = typed ? quantity : toTheGram(quantity, unit);
		if (!typed) text = formatNumber(exact);
		const base = tidy(toBase(exact, unit), 2);
		if (base > MOST) {
			text = formatNumber(tidy(base / 1000, 2));
			unit = kind === 'mass' ? 'kg' : 'l';
		} else if (exact >= 1 && tidy(exact, 2) !== tidy(exact, 6)) {
			text = formatNumber(base);
			unit = kind === 'mass' ? 'g' : 'ml';
		}
	}
	return [text, unit].filter(Boolean).join(' ');
};

/** The amounts of `items` summed by unit ("2 Stück + 200 g"); those without one left out. */
export const amountsText = (items: Amount[], text: (sum: Amount) => string = amountText) =>
	sumByUnit(items.filter((i) => i.quantity !== null))
		.map(text)
		.filter(Boolean)
		.join(' + ');

/** The entries whose amounts are scaled from the servings they were written for. */
const scaledOf = (list: ShoppingList) =>
	new Set(
		list.entries.filter((e) => (e.linked?.bought ?? e.servings) !== e.baseServings).map((e) => e.id)
	);

const typedBy = (scaled: Set<string>, items: ShoppingItem[]) =>
	items.map((i) => ({ ...i, typed: !i.entryId || !scaled.has(i.entryId) }));

/** The items of a list as amounts: `typed` where they stand for the servings they were written for. */
export const withTyped = (list: ShoppingList, items: ShoppingItem[]) =>
	typedBy(scaledOf(list), items);

/** One line of list text: the amount, the name, then the notes after a comma. */
const textLine = (amount: string, name: string, notes: string) => {
	const line = [amount, name].filter(Boolean).join(' ');
	return notes ? `${line}, ${notes}` : line;
};

/**
 * One item as a line of list text ("1 Bund Petersilie, glatt"), the line
 * `listText` writes for a row, which the list import reads back as this item.
 */
export const itemLine = (item: {
	quantity: number | null;
	unit: string | null;
	name: string;
	note: string | null;
}): string => textLine(exactText({ ...item, typed: true }), item.name, item.note ?? '');

/**
 * The key amounts add up under: a weight with a weight and a volume with a
 * volume whatever their unit, pieces with pieces (a bare number counts
 * pieces), anything else when spelled alike, case ignored. Servings and
 * whole recipes of a linked one each keep to themselves. An item without an
 * amount never joins one with ("Eier" + "2 Eier" stay apart).
 */
function unitKey(item: Amount) {
	const key = item.linkedAs ?? dimensionOf(item.unit) ?? (item.unit ?? '').trim().toLowerCase();
	return `${item.quantity === null ? '?' : ''}${key}`;
}

/**
 * Adds up quantities per `unitKey`, in first-seen order. Weights and volumes
 * read in the unit that suits the sum ("100 ml" + "2 l" is "2.1 l"), one
 * typed amount by itself in its own; pieces
 * round up from what the recipe reads, since nobody buys a quarter egg; other units stay as written.
 */
export function sumByUnit(parts: Amount[]): (Amount & { unit: string })[] {
	const sums = new Map<string, Amount & { unit: string; alone?: number }>();
	for (const p of parts) {
		const unit = (p.unit ?? '').trim();
		const base = p.quantity === null ? null : toBase(p.quantity, unit);
		const sum = sums.get(unitKey(p));
		if (!sum) {
			const alone = p.typed && p.quantity !== null ? p.quantity : undefined;
			sums.set(unitKey(p), { quantity: base, unit, linkedAs: p.linkedAs, alone });
		} else {
			delete sum.alone;
			if (base !== null) sum.quantity = (sum.quantity ?? 0) + base;
			sum.unit ||= unit;
		}
	}
	return [...sums.values()].map(({ quantity, unit, linkedAs, alone }) => {
		const typed = alone !== undefined;
		if (linkedAs) return { quantity, unit: lineUnit({ quantity, unit, linkedAs }, 1, 1), typed };
		const dimension = dimensionOf(unit);
		if (quantity === null || !dimension) return { quantity, unit, typed };
		if (dimension === 'count') return { quantity: Math.ceil(readAs(quantity)), unit };
		return alone === undefined
			? fromBase(quantity, dimension)
			: { quantity: alone, unit, typed: true };
	});
}

/** Each person on the list (and each adder since gone from it) by `holderNames`, keyed by id. */
function namesOf(list: ShoppingList): Map<string, string> {
	const people = new Map<string, ListPerson>();
	for (const p of [list.owner, ...list.members, ...list.items.map((i) => i.addedBy)]) {
		if (p && !people.has(p.id)) people.set(p.id, p);
	}
	const all = [...people.values()];
	const names = holderNames(all);
	return new Map(all.map((p, i) => [p.id, names[i]]));
}

/**
 * What every row reads of the list as a whole. A view cuts the list into a
 * group per department or recipe, so `listViews` builds this once and hands it
 * to each `rowsOf`: built per group, a tick on a long planned list took a second.
 */
export function lookupOf(list: ShoppingList, at: Now = now()) {
	return {
		scaled: scaledOf(list),
		names: namesOf(list),
		titles: new Map(list.entries.map((e) => [e.id, entryTitle(e, at)])),
		plans: new Map(list.entries.filter((e) => e.planId).map((e) => [e.id, e])),
		// The same recipe added twice is one origin: its lines add up instead of repeating.
		recipeOf: new Map(list.entries.map((e) => [e.id, e.recipeId ?? e.id]))
	};
}
type Lookup = ReturnType<typeof lookupOf>;

/** A row and all it was built from: its items and what each reads of the list. */
type Made = { from: unknown[]; row: Row };

/**
 * The rows built last, by their first item, so a tick makes one new row and
 * not all of them. One map per builder, since within one an item is in one
 * row only. An item changed is a new object (`keep`), so nothing here outlives
 * the list, and rows are never changed once built.
 */
type Rows = WeakMap<ShoppingItem, Made>;
const made: Record<'department' | 'checked' | 'ticked' | 'recipe', Rows> = {
	department: new WeakMap(),
	checked: new WeakMap(),
	ticked: new WeakMap(),
	recipe: new WeakMap()
};

/** `items` under what `key` reads of each, in list order: one pass, where a filter per group reads the list once each. */
export function groupItems<T, K>(items: T[], key: (item: T) => K) {
	const groups = new Map<K, T[]>();
	for (const item of items) {
		const k = key(item);
		const group = groups.get(k);
		if (group) group.push(item);
		else groups.set(k, [item]);
	}
	return groups;
}

/** Whether an id is one of `ids`: one look per question, where `includes` reads the ids each time. */
export function among(ids: string[]): (id: string) => boolean {
	const set = new Set(ids);
	return (id) => set.has(id);
}

/** How many of `items` each entry holds: one pass for all the entries beside the list. */
export function itemCounts(items: ShoppingItem[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const { entryId } of items) {
		if (entryId) counts.set(entryId, (counts.get(entryId) ?? 0) + 1);
	}
	return counts;
}

/**
 * The list's rows for `items`, merged by `nameKey` as every view merges them.
 * With `known`, a row built before from the very same things is that row again.
 * What `rowOf` reads of the lookup belongs in `from` too, or a row goes stale.
 */
export function rowsOf(
	list: ShoppingList,
	shown: ShoppingItem[],
	at: Now = now(),
	lookup: Lookup = lookupOf(list, at),
	known?: Rows
): Row[] {
	const { scaled, names, titles, plans, recipeOf } = lookup;
	return [...groupItems(shown, (i) => i.nameKey).values()].map((items) => {
		const from = items.flatMap((i) => [
			i,
			i.entryId && scaled.has(i.entryId),
			i.entryId && titles.get(i.entryId),
			i.entryId && plans.get(i.entryId),
			i.entryId && recipeOf.get(i.entryId),
			i.addedBy && names.get(i.addedBy.id)
		]);
		const last = known?.get(items[0]);
		if (last?.from.length === from.length && from.every((part, i) => part === last.from[i]))
			return last.row;
		const row = rowOf(items, lookup);
		known?.set(items[0], { from, row });
		return row;
	});
}

/** The row of items that share a `nameKey`. */
function rowOf(shown: ShoppingItem[], { scaled, names, titles, plans, recipeOf }: Lookup): Row {
	const items = typedBy(scaled, shown);
	const row: Row = {
		key: items[0].nameKey,
		name: items[0].name,
		itemIds: items.map((i) => i.id),
		sources: [],
		total: '',
		checked: items.every((i) => i.checked),
		lingering: false,
		checkedBy: []
	};
	for (const { checkedBy: by } of items) {
		if (by && !row.checkedBy.some((p) => p.id === by.id)) row.checkedBy.push(by);
	}
	// One source per recipe (or adder) and unit: a recipe listing the same
	// ingredient in two groups, or added twice, reads as one amount.
	const origins = new Map<string, typeof items>();
	for (const it of items) {
		const origin = it.entryId ? recipeOf.get(it.entryId) : `free:${it.addedBy?.id ?? ''}`;
		const key = `${origin}|${unitKey(it)}`;
		origins.set(key, [...(origins.get(key) ?? []), it]);
	}
	row.sources = [...origins.values()].map((group) => {
		const [first] = group;
		const [sum] = sumByUnit(group);
		const notes = [...new Set(group.map((i) => i.note).filter(Boolean))];
		return {
			itemId: first.id,
			amount: amountText(sum),
			recipe: first.entryId ? (titles.get(first.entryId) ?? null) : null,
			plan: (first.entryId && plans.get(first.entryId)) || null,
			addedBy: first.addedBy,
			addedByName: first.addedBy ? (names.get(first.addedBy.id) ?? null) : null,
			note: notes.length > 0 ? notes.join(', ') : null,
			formerMember: first.entryId === null && first.addedBy === null,
			checked: !row.checked && group.every((i) => i.checked)
		};
	});
	// An open row adds up what is still open; a done row, what was bought.
	const counted = row.checked ? items : items.filter((i) => !i.checked);
	row.total = counted.some((i) => i.quantity === null) ? '' : amountsText(counted);
	row.lingering = items.some((i) => i.lingering) && items.every((i) => i.checked || i.lingering);
	return row;
}

/**
 * The plans the reader is in that the list's items named `key` came from,
 * each once, whichever view the row was tapped in: "Haben wir immer" on a
 * list item acts on these only. "Mein Plan" first, then by name.
 */
export function stapleOrigins(list: ShoppingList, key: string): PlanRef[] {
	const entries = new Map(list.entries.map((e) => [e.id, e]));
	const out = new Map<string, PlanRef>();
	for (const it of list.items) {
		const from = it.nameKey === key && it.entryId ? entries.get(it.entryId) : undefined;
		// A linked recipe comes from the plans of the recipes that need it.
		for (const e of from?.linked?.for.map((n) => entries.get(n.entryId)) ?? [from]) {
			if (e?.planId && e.planMember && !out.has(e.planId)) out.set(e.planId, e);
		}
	}
	return [...out.values()].sort(
		(a, b) =>
			Number(b.planPersonal) - Number(a.planPersonal) ||
			(a.planName ?? '').localeCompare(b.planName ?? '', getLocale())
	);
}

/** Open rows by department, in aisle order; empty departments are omitted. */
export function groupByDepartment(
	list: ShoppingList,
	at: Now = now(),
	from: Lookup = lookupOf(list, at)
): { department: Department; rows: Row[] }[] {
	const items = groupItems(list.items, (i) => i.department);
	return DEPARTMENTS.map((department) => ({
		department,
		rows: rowsOf(list, items.get(department) ?? [], at, from, made.department).filter(
			(r) => !r.checked
		)
	})).filter((g) => g.rows.length > 0);
}

export function checkedRows(
	list: ShoppingList,
	at: Now = now(),
	from: Lookup = lookupOf(list, at)
): Row[] {
	return rowsOf(list, list.items, at, from, made.checked).filter((r) => r.checked);
}

/**
 * Every ticked item, merged by name - the recipe view's "Done", where each
 * item shows its own tick, so a half-ticked name still lists its ticked part.
 */
export function tickedItemRows(
	list: ShoppingList,
	at: Now = now(),
	from: Lookup = lookupOf(list, at)
): Row[] {
	return rowsOf(
		list,
		list.items.filter((i) => i.checked),
		at,
		from,
		made.ticked
	);
}

/**
 * One group per entry in list order, with its planned day (`plannedDay`), free
 * items last under `entry: null` (omitted when none).
 */
export function groupByRecipe(
	list: ShoppingList,
	at: Now = now(),
	from: Lookup = lookupOf(list, at)
): { entry: ShoppingEntry | null; day: string | null; rows: Row[] }[] {
	const items = groupItems(list.items, (i) => i.entryId);
	const groups: { entry: ShoppingEntry | null; day: string | null; rows: Row[] }[] =
		list.entries.map((entry) => ({
			entry,
			day: plannedDay(entry, at),
			rows: rowsOf(list, items.get(entry.id) ?? [], at, from, made.recipe)
		}));
	const free = rowsOf(list, items.get(null) ?? [], at, from, made.recipe);
	// Every entry stays, even without items, so it can still be rescaled or removed.
	if (free.length > 0) groups.push({ entry: null, day: null, rows: free });
	return groups;
}

/**
 * The open rows as plain text, one row per line in aisle order: amounts, the
 * name, then the notes of the open items after a comma ("5 Stück Zwiebeln",
 * "2 Stück + 200 g Zwiebeln", "1 Bund Petersilie, glatt"), the shape
 * `shoppingList` copies from a recipe, so to-do apps turn each line into one
 * item and the list import reads it back, which is why it keeps the exact
 * numbers. A row mixing items with and without an amount shows those that exist.
 */
export function listText(list: ShoppingList): string {
	const items = new Map(list.items.map((i) => [i.id, i]));
	const scaled = scaledOf(list);
	return groupByDepartment(list)
		.flatMap((g) => g.rows)
		.map((row) => {
			// A row's ids stand in list order, so its items do too.
			const open = row.itemIds.flatMap((id) => items.get(id) ?? []).filter((i) => !i.checked);
			const amount = amountsText(typedBy(scaled, open), exactText);
			const notes = [...new Set(open.map((i) => i.note).filter(Boolean))].join(', ');
			return textLine(amount, row.name, notes);
		})
		.join('\n');
}

/**
 * What both list pages show of a list: the department groups, the recipe
 * groups, "Done" for the current view (the recipe view shows each item's own
 * tick, so its "Done" holds every ticked item) and the counts of the
 * department view's rows, so "n open · m done" agrees with "Done · m" and the
 * overview card.
 */
export function listViews(list: ShoppingList, view: ListView, at: Now = now()) {
	const from = lookupOf(list, at);
	const departments = groupByDepartment(list, at, from);
	const doneRows = checkedRows(list, at, from);
	return {
		departments,
		recipes: groupByRecipe(list, at, from),
		done: view === 'department' ? doneRows : tickedItemRows(list, at, from),
		openRows: departments.reduce((n, g) => n + g.rows.length, 0),
		doneRows: doneRows.length
	};
}
