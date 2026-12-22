import {
	addEntryLink,
	getShoppingList,
	removeEntry,
	removeEntryLink,
	removeItems,
	setEntryServings,
	setEntryWhole,
	setItemsChecked,
	type ShoppingEntry,
	type ShoppingList
} from '#lib/api/shopping.js';
import { toast } from 'svelte-sonner';
import { servingsLabel, typedNeed } from '#lib/recipe/links.js';
import { m } from '#lib/paraglide/messages.js';
import { refusedWith } from '#lib/validation/server-errors.js';

type Lists = Pick<ShoppingList, 'entries' | 'items'>;

/** The ticked items that a change opened again, as there is more to buy. */
export const reopened = (before: Lists, after: Lists): string[] => {
	const ticked = new Set(before.items.filter((i) => i.checked).map((i) => i.id));
	return after.items.filter((i) => ticked.has(i.id) && !i.checked).map((i) => i.id);
};

/** The facts of a toast, for its `DotLine`: those there are. */
export const toastLine = (...parts: string[]) => parts.filter(Boolean);

/** A part too short to wrap: "2 open again". */
export const whole = (part: string) => part.replaceAll(' ', '\u00a0');

/**
 * What a change made more or less of on the lists it reached: "Dough now 30,
 * Custard 6 servings", "3 open again"; nothing when it did neither. Past two recipes
 * it counts the rest. `named` is a linked recipe to name in any case, for the
 * tap that put it there.
 */
export function changedText(changes: [before: Lists, after: Lists][], named?: string): string[] {
	const now = changes.flatMap(([before, after]) =>
		after.entries.flatMap((e) => {
			if (!e.linked) return [];
			const had = before.entries.find((b) => b.id === e.id)?.linked;
			return (had && had.bought !== e.linked.bought) || e.recipeId === named
				? [{ name: e.title, servings: servingsLabel(e.linked.bought, typedNeed(e.linked.for)) }]
				: [];
		})
	);
	const blocks = now.filter(
		(a, i) => now.findIndex((b) => b.name === a.name && b.servings === a.servings) === i
	);
	const shownNow = blocks.slice(0, 2);
	// "2 ½ servings": the word comes after the last space, all of them unbreakable.
	const [, count, unit] = shownNow.at(0)?.servings.match(/(.*)\u00a0(.*)/) ?? [];
	const names = shownNow.map(({ name, servings }, i) =>
		i === 0
			? // The word "servings" stands once, after the last number.
				m.add_to_list_now({
					name,
					servings: shownNow[1]?.servings.endsWith(`\u00a0${unit}`) ? count : servings
				})
			: `${name} ${servings}`
	);
	if (blocks.length > 2) names.push(m.names_more({ count: blocks.length - 2 }));
	const open = changes.reduce((sum, [before, after]) => sum + reopened(before, after).length, 0);
	return toastLine(names.join(', '), open > 0 ? whole(m.list_reopened({ count: open })) : '');
}

/** A step's answer, the list after it; null where what someone took off meanwhile has nothing to take back. */
async function answerOf(request: Promise<ShoppingList>): Promise<ShoppingList | null> {
	try {
		return await request;
	} catch (error) {
		if (refusedWith(error, 'not_found')) return null;
		throw error;
	}
}

/** The amount an entry's items are for. */
const amount = (entry?: ShoppingEntry) => entry && (entry.linked?.bought ?? entry.servings);
const amountOf = (list: Lists, id: string | null) => amount(list.entries.find((e) => e.id === id));
/** The entries of a list by id: an undo asks for them per entry and per item. */
const entriesOf = (list: Lists) => new Map(list.entries.map((e) => [e.id, e]));
const itemIds = (list: Lists) => new Set(list.items.map((i) => i.id));

/**
 * Ticks again what a change opened, or its undo by making more of it, where
 * the block is back at the amount that was ticked. `now` is the list as the
 * undo found it, `end` as its writes left it: their last answer, so nothing is
 * read here. Answers the list as it ends up.
 */
export async function retick(
	before: ShoppingList,
	after: ShoppingList,
	now: ShoppingList,
	end: ShoppingList
): Promise<ShoppingList> {
	const opened = new Set([...reopened(before, after), ...reopened(now, end)]);
	const back = reopened(before, end).filter((id) => {
		const entry = before.items.find((i) => i.id === id)?.entryId ?? null;
		return opened.has(id) && amountOf(before, entry) === amountOf(end, entry);
	});
	if (back.length === 0) return end;
	return (await answerOf(setItemsChecked(end.id, back, true))) ?? end;
}

/**
 * Takes back what one tap did to a list: the entries it added (`mine`), links
 * it put on or took off, servings, whole recipes and ticks. It starts from the
 * list as it is now, the one read it needs, and touches a value only where
 * that is still what the tap left, so what others changed since stays; a
 * toast says so when that is all of it. Each step answers the list, so the
 * last answer is the list after them; only a step that was refused leaves
 * that unknown, and then it is read again. A step that fails does not keep
 * the others from going; its error comes at the end.
 */
export async function undoGrowth(
	before: ShoppingList,
	after: ShoppingList,
	mine: (entry: ShoppingEntry) => boolean = () => false
): Promise<ShoppingList> {
	const { id } = after;
	const now = await getShoppingList(id);
	let end = now;
	let undone = false;
	let refused = false;
	const failed: unknown[] = [];
	const step = async (request: Promise<ShoppingList>) => {
		try {
			const answer = await answerOf(request);
			if (answer) end = answer;
			else refused = true;
			undone ||= !!answer;
		} catch (error) {
			refused = true;
			failed.push(error);
		}
	};
	const [entriesBefore, entriesAfter, entriesNow] = [before, after, now].map(entriesOf);
	for (const e of after.entries) {
		const is = entriesNow.get(e.id);
		if (!is) continue;
		const was = entriesBefore.get(e.id);
		if (!was) {
			// A block goes with the last recipe that needs it.
			if (!e.linked && mine(e) && is.servings === e.servings) await step(removeEntry(id, e.id));
			continue;
		}
		if (!e.linked && e.servings !== was.servings && is.servings === e.servings)
			await step(setEntryServings(id, e.id, was.servings));
		if (e.linked && was.linked && e.linked.whole !== was.linked.whole) {
			if (is.linked?.whole === e.linked.whole)
				await step(setEntryWhole(id, e.id, was.linked.whole));
		}
		for (const { recipeId, entryId } of e.links) {
			const at = (entry: ShoppingEntry) => entry.links.find((l) => l.recipeId === recipeId);
			const had = at(was);
			if (!recipeId || !had || !had.entryId === !entryId) continue;
			if (!at(is)?.entryId !== !entryId) continue;
			await step((had.entryId ? addEntryLink : removeEntryLink)(id, e.id, recipeId));
		}
	}
	// Ingredients that joined a block which was there before; one that is
	// needed more since needs them for someone else too, also where whole
	// recipes already buy enough.
	const [itemsBefore, itemsNow] = [before, now].map(itemIds);
	const joined = after.items.filter((i) => {
		if (!i.entryId || !entriesBefore.has(i.entryId)) return false;
		const is = entriesNow.get(i.entryId);
		const left = entriesAfter.get(i.entryId);
		return (
			amount(is) === amount(left) &&
			is?.linked?.need === left?.linked?.need &&
			!itemsBefore.has(i.id) &&
			itemsNow.has(i.id)
		);
	});
	if (joined.length > 0)
		await step(
			removeItems(
				id,
				joined.map((i) => i.id)
			)
		);
	if (refused) end = await getShoppingList(id);
	end = await retick(before, after, now, end);
	if (failed.length > 0) throw failed[0];
	if (!undone && reopened(end, now).length === 0) toast(m.undo_nothing());
	return end;
}
