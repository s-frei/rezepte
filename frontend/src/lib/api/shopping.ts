import type { LinkForm } from './recipes';
import type { UserColor } from '#lib/user/color.js';
import type { ImageFocus } from '#lib/images/focus.js';
import { api, BASE, send } from './client';
import { limits } from './limits.gen';

export type Department =
	| 'produce'
	| 'bakery'
	| 'chilled'
	| 'meat'
	| 'pantry'
	| 'frozen'
	| 'drinks'
	| 'household'
	| 'other';

export type ShoppingEntry = {
	id: string;
	/** Null once the recipe is deleted; the entry keeps its title. */
	recipeId: string | null;
	recipeSlug: string | null;
	coverImageId: string | null;
	/** The cover's pixel size and focus point, null with the cover. */
	coverWidth: number | null;
	coverHeight: number | null;
	coverFocus: ImageFocus | null;
	title: string;
	baseServings: number;
	servings: number;
	/** The planned day, `YYYY-MM-DD`; null for a tray entry or one added by hand. */
	planDay: string | null;
	/** Set on the block of a linked recipe; its `servings` then mean nothing. */
	linked?: LinkedBlock;
	/** The linked recipes this entry needs, each a block of its own on the list. */
	links: EntryLink[];
} & PlanRef;

/**
 * From an entry to the block of a linked recipe it needs; `entryId` is null when that
 * recipe was left out or taken off the list, `recipeId` once it is deleted.
 */
export type EntryLink = { entryId: string | null; recipeId: string | null; title: string };

/** An entry's need of a linked recipe, in servings; `typed` is the number its recipe's line has. */
export type Need = { entryId: string; title: string; need: number; typed?: boolean };

/** What a linked recipe's block is for; all amounts are servings of it, `baseServings` one recipe. */
export type LinkedBlock = {
	/** What the entries in `for` need together; may be a fraction. */
	need: number;
	/** What the items are scaled to: `need`, or with `whole` the next full recipe, `bought / baseServings` of them. */
	bought: number;
	whole: boolean;
	/** The entries that need it, in list order. */
	for: Need[];
};

/** How a linked recipe goes on a list: which of its own ingredients (all when left out), and whether as whole recipes. */
export type LinkedAdd = {
	recipeId: string;
	include?: { group: number; index: number }[];
	/** False leaves a block already on the list as it is. */
	whole?: boolean;
};

/** A linked recipe as it is today against its block on a list. */
export type LinkedOnList = {
	recipeId: string;
	/** What one recipe makes today, in the servings its block counts in. */
	batch: number;
	/** The ingredients the block has, each with its item. */
	items: { group: number; index: number; itemId: string }[];
	/** Entries that link it without a block, and how much each needs, in the servings it makes today. */
	missing: Need[];
};

/**
 * Where a planned list entry came from, as the reader may see it. Only a
 * reader in the plan (`planMember`) gets its name (`planName`, or
 * `planPersonal` for their own personal plan, which the client words) and
 * may be linked to it; anyone else sees who put it on the list. All null or
 * false for an entry added by hand.
 */
export type PlanRef = {
	/** The plan it came from; the reader may not be in it. */
	planId: string | null;
	/** The plan entry it came from, which a link to the plan can mark. */
	planEntryId: string | null;
	/** The reader created or accepted the plan; link only then. */
	planMember: boolean;
	/** The shared plan's name; null for the personal plan and a plan the reader is not in. */
	planName: string | null;
	/** The reader's own personal plan. */
	planPersonal: boolean;
	/** Who put it on the list from the plan (on the list when they did); null once that account is gone. */
	planAddedBy: ListPerson | null;
};

export type ShoppingItem = {
	id: string;
	/** Null for a free item. */
	entryId: string | null;
	name: string;
	nameKey: string;
	/** Already scaled and rounded by the server. */
	quantity: number | null;
	unit: string | null;
	/** What the quantity counts on a line that linked a recipe with nothing to buy behind it. */
	linkedAs?: LinkForm;
	note: string | null;
	group: string | null;
	department: Department;
	/** Free items only. */
	addedBy: ListPerson | null;
	checked: boolean;
	/** Who ticked it; null while open, or once that account is gone. */
	checkedBy: ListPerson | null;
	/** Client only (`ListState.shown`): ticked elsewhere a moment ago, still shown open. */
	lingering?: boolean;
};

export type ListPerson = {
	id: string;
	displayName: string;
	color: UserColor;
	avatarId: string | null;
};

export type ShoppingList = {
	id: string;
	name: string;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	/** Counts the list's changes; the live stream sends it too. */
	revision: number;
	openCount: number;
	doneCount: number;
	entries: ShoppingEntry[];
	items: ShoppingItem[];
	owner: ListPerson;
	/** Accepted members, without the owner. */
	members: ListPerson[];
	/** Invited and not yet answered; only the creator sees them. */
	pending: ListPerson[];
};

export type ShoppingSummary = {
	id: string;
	name: string;
	openCount: number;
	doneCount: number;
	/** `recipeId` is null once the recipe is deleted. */
	recipes: ({ title: string; servings: number; recipeId: string | null } & PlanRef)[];
	updatedAt: string;
	owner: ListPerson;
	members: ListPerson[];
	updatedBy: ListPerson | null;
};

export type ShoppingInvitation = {
	listId: string;
	listName: string;
	from: ListPerson;
	openCount: number;
	invitedAt: string;
};

const base = (id: string) => `/shopping-lists/${encodeURIComponent(id)}`;

/** `redirect: false` for the overview's load, whose page redirects on a 401 itself (`api`). */
export const listShoppingLists = (
	options?: { redirect?: boolean },
	signal: AbortSignal | null = null
) =>
	api<{ items: ShoppingSummary[]; invitations: ShoppingInvitation[] }>(
		'/shopping-lists',
		{ signal },
		options
	);

export const createShoppingList = (name: string) =>
	send<ShoppingList>('/shopping-lists', 'POST', { name });

/**
 * A new list from pasted text, trimmed as every form trims what it sends;
 * `name` wins over the text's name line, `defaultName` is the fallback.
 * `signal` cancels it.
 */
export const importShoppingList = (
	text: string,
	name: string | undefined,
	defaultName: string,
	signal?: AbortSignal
) =>
	api<ShoppingList>('/shopping-lists/import', {
		method: 'POST',
		body: JSON.stringify({ text: text.trim(), name, defaultName }),
		signal
	});

/** Whether text is laid out as a list already (one short item per line), as the import reads it. */
export async function checkListText(text: string, signal?: AbortSignal): Promise<boolean> {
	const { structured } = await api<{ structured: boolean }>('/shopping-lists/check', {
		method: 'POST',
		body: JSON.stringify({ text }),
		signal
	});
	return structured;
}

/**
 * The line of the pasted text a refusal's line number names: the service
 * numbers the lines of the trimmed text it receives, so the blank lines the
 * trim took off the start come back.
 */
export const pastedLine = (line: number, text: string): number =>
	line + (text.match(/^\s*/)?.[0].split('\n').length ?? 1) - 1;

/** One item a text would add (`preview-shopping-items`), as the list import reads it. */
export type PreviewItem = {
	name: string;
	nameKey: string;
	quantity: number | null;
	unit: string | null;
	note: string | null;
	/** Where the list sorts it: the household's assignment, else the built-in one. */
	department: Department;
	/** Plain paste only: the 1-based line of the text it came from. */
	line?: number;
	/** AI only: the item holds a number the member's text does not. */
	check?: boolean;
};

/**
 * A new list as the text reads, its `List:` line as `name`, read as
 * `importShoppingList` reads it, or with `ai` written by the owner's model
 * first; creates nothing. The AI finding nothing answers no items.
 * `signal` cancels it.
 */
export const previewShoppingList = (text: string, ai: boolean, signal?: AbortSignal) =>
	api<{ name: string; items: PreviewItem[] }>('/shopping-lists/preview', {
		method: 'POST',
		body: JSON.stringify({ text, ai }),
		signal
	});

/**
 * The items the text would add to the list, read as `importIntoShoppingList`
 * reads it, or with `ai` written by the owner's model first; adds nothing.
 * Without a list (`id` null) as a new list's (`previewShoppingList`). The AI
 * finding nothing answers no items. `signal` cancels it.
 */
export const previewShoppingItems = async (
	id: string | null,
	text: string,
	ai: boolean,
	signal?: AbortSignal
): Promise<PreviewItem[]> => {
	if (id === null) return (await previewShoppingList(text, ai, signal)).items;
	const { items } = await api<{ items: PreviewItem[] }>(`${base(id)}/preview`, {
		method: 'POST',
		body: JSON.stringify({ text, ai }),
		signal
	});
	return items;
};

/**
 * Appends the pasted text's items; the list keeps its name. The list
 * preview adds what was checked through it (`commitText`). `signal`
 * cancels it, as `importShoppingList`'s does.
 */
export const importIntoShoppingList = (id: string, text: string, signal?: AbortSignal) =>
	api<ShoppingList>(`${base(id)}/import`, {
		method: 'POST',
		body: JSON.stringify({ text: text.trim() }),
		signal
	});

export const getShoppingList = (id: string) => api<ShoppingList>(base(id));

/** The linked recipes with a block on a list, and which of their ingredients it has. */
export const listLinkedRecipes = (id: string) =>
	api<{ items: LinkedOnList[] }>(`${base(id)}/linked-recipes`);

export const renameShoppingList = (id: string, name: string) =>
	send<ShoppingList>(base(id), 'PATCH', { name });

export const deleteShoppingList = (id: string) => send<void>(base(id), 'DELETE');

export const addRecipeToList = (
	id: string,
	input: {
		recipeId: string;
		servings: number;
		ingredients: { group: number; index: number }[];
		linked?: LinkedAdd[];
	}
) => send<ShoppingList>(`${base(id)}/recipes`, 'POST', input);

export const setEntryServings = (id: string, entryId: string, servings: number) =>
	send<ShoppingList>(`${base(id)}/recipes/${encodeURIComponent(entryId)}`, 'PATCH', { servings });

/** Whether a linked recipe's block is bought as whole recipes; any other entry is refused. */
export const setEntryWhole = (id: string, entryId: string, whole: boolean) =>
	send<ShoppingList>(`${base(id)}/recipes/${encodeURIComponent(entryId)}`, 'PATCH', { whole });

const link = (id: string, entryId: string, recipeId: string) =>
	`${base(id)}/recipes/${encodeURIComponent(entryId)}/links/${encodeURIComponent(recipeId)}`;

/** Puts what an entry needs of a linked recipe back on the list, or takes it off. */
export const addEntryLink = (id: string, entryId: string, recipeId: string) =>
	send<ShoppingList>(link(id, entryId, recipeId), 'PUT');
export const removeEntryLink = (id: string, entryId: string, recipeId: string) =>
	send<ShoppingList>(link(id, entryId, recipeId), 'DELETE');

export const removeEntry = (id: string, entryId: string, { keepalive = false } = {}) =>
	api<ShoppingList>(`${base(id)}/recipes/${encodeURIComponent(entryId)}`, {
		method: 'DELETE',
		keepalive
	});

/** `quantity` and `unit`, when given, replace what the server parses from `text`. */
export const addFreeItem = (
	id: string,
	text: string,
	fields: { quantity?: number; unit?: string } = {}
) => send<ShoppingList>(`${base(id)}/items`, 'POST', { text, ...fields });

export const setItemsChecked = (id: string, itemIds: string[], checked: boolean) =>
	send<ShoppingList>(`${base(id)}/items/check`, 'POST', { itemIds, checked });

const REMOVE_AT_ONCE = limits['remove-shopping-items'].itemIds.maxItems;

/**
 * Takes `itemIds` off, at most the server's limit per request: one after
 * another, the last answer being the list, or all at once with `keepalive`,
 * since a page that unloads sends no second turn.
 */
export async function removeItems(
	id: string,
	itemIds: string[],
	options?: { keepalive?: boolean }
): Promise<ShoppingList> {
	const parts: string[][] = [];
	for (let at = 0; at === 0 || at < itemIds.length; at += REMOVE_AT_ONCE)
		parts.push(itemIds.slice(at, at + REMOVE_AT_ONCE));
	const remove = (part: string[]) =>
		send<ShoppingList>(`${base(id)}/items/remove`, 'POST', { itemIds: part }, options);
	if (options?.keepalive) return (await Promise.all(parts.map(remove))).at(-1) as ShoppingList;
	let list: ShoppingList | undefined;
	for (const part of parts) list = await remove(part);
	return list as ShoppingList;
}

export const inviteToList = (id: string, userId: string) =>
	send<ShoppingList>(`${base(id)}/invitations`, 'POST', { userId });

export const removeListMember = (id: string, userId: string) =>
	send<ShoppingList>(`${base(id)}/members/${encodeURIComponent(userId)}`, 'DELETE');

export const acceptListInvitation = (id: string) =>
	send<ShoppingList>(`${base(id)}/membership`, 'POST');

/** Leaves a list, or declines its invitation. */
export const leaveList = (id: string) => send<void>(`${base(id)}/membership`, 'DELETE');

/** Overrides the department of an ingredient name for every list on the instance. */
export const setDepartment = (name: string, department: Department) =>
	send<void>('/shopping-departments', 'PUT', { name, department });

/** The server-sent events stream of one list: an event per change, see service/internal/shopping. */
export const listEventsUrl = (id: string) => `${BASE}${base(id)}/events`;
