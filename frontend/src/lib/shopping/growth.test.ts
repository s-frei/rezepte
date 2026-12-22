import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/api/client.js';
import * as api from '#lib/api/shopping.js';
import type { ShoppingEntry, ShoppingItem, ShoppingList } from '#lib/api/shopping.js';
import { toast } from 'svelte-sonner';
import { changedText, reopened, undoGrowth } from './growth.js';

vi.mock('svelte-sonner', () => ({ toast: vi.fn() }));
vi.mock('#lib/api/shopping.js', () => ({
	getShoppingList: vi.fn(),
	addEntryLink: vi.fn(),
	removeEntry: vi.fn(),
	removeEntryLink: vi.fn(),
	removeItems: vi.fn(),
	setEntryServings: vi.fn(),
	setEntryWhole: vi.fn(),
	setItemsChecked: vi.fn()
}));

const block = (title: string, bought: number, over: Partial<ShoppingEntry> = {}) =>
	({
		id: title,
		recipeId: title,
		title,
		links: [],
		linked: { bought, whole: false, for: [] },
		...over
	}) as unknown as ShoppingEntry;
const dough = (bought: number) => block('Dough', bought);
const cake = (servings: number, over: Partial<ShoppingEntry> = {}) =>
	({ id: 'cake', recipeId: 'cake', servings, links: [], ...over }) as unknown as ShoppingEntry;
const item = (id: string, checked: boolean, entryId = 'Dough') =>
	({ id, checked, entryId }) as ShoppingItem;
const list = (entries: ShoppingEntry[], ...items: ShoppingItem[]) =>
	({ id: 'l', entries, items }) as unknown as ShoppingList;

describe('changedText', () => {
	it('names the block that grew and counts what opened again', () => {
		const before = list([dough(12)], item('a', true), item('b', true), item('c', false));
		const after = list([dough(24)], item('a', false), item('b', false), item('c', false));
		expect(changedText([[before, after]])).toEqual([
			'Dough now 24\u00a0servings',
			'2\u00a0open\u00a0again'
		]);
		expect(reopened(before, after)).toEqual(['a', 'b']);
	});

	it('names one that shrank, but none that stayed or is new', () => {
		expect(changedText([[list([dough(12)]), list([dough(6)])]])).toEqual([
			'Dough now 6\u00a0servings'
		]);
		expect(changedText([[list([dough(12)]), list([dough(12)])]])).toEqual([]);
		expect(changedText([[list([]), list([dough(12)])]])).toEqual([]);
	});

	it('says the word once for two, and counts past two', () => {
		const at = (...bought: number[]) =>
			list(
				['Dough', 'Sauce', 'Jam', 'Glaze']
					.slice(0, bought.length)
					.map((t, i) => block(t, bought[i]))
			);
		expect(changedText([[at(12, 3), at(30, 6)]])).toEqual(['Dough now 30, Sauce 6\u00a0servings']);
		expect(changedText([[at(12, 3), at(30, 1)]])).toEqual([
			'Dough now 30\u00a0servings, Sauce 1\u00a0serving'
		]);
		expect(changedText([[at(1, 1, 1, 1), at(2, 3, 4, 5)]])).toEqual([
			'Dough now 2, Sauce 3\u00a0servings, 2 more'
		]);
	});

	it('names the recipe a tap put there', () => {
		expect(changedText([[list([]), list([dough(1)])]], 'Dough')).toEqual([
			'Dough now 1\u00a0serving'
		]);
	});

	it('says one amount once over several lists', () => {
		const change: [ShoppingList, ShoppingList] = [
			list([dough(12)], item('a', true)),
			list([dough(24)], item('a', false))
		];
		expect(changedText([change, change])).toEqual([
			'Dough now 24\u00a0servings',
			'2\u00a0open\u00a0again'
		]);
	});
});

it('keeps a mixed number in one piece', () => {
	const at = (sauce: number) => list([dough(sauce * 2), block('Sauce', sauce)]);
	expect(changedText([[at(2), at(2.5)]])).toEqual(['Dough now 5, Sauce 2\u00a0½\u00a0servings']);
	expect(changedText([[list([dough(2)]), list([dough(2.5)])]])).toEqual([
		'Dough now 2\u00a0½\u00a0servings'
	]);
});

describe('undoGrowth', () => {
	const writes = [
		api.addEntryLink,
		api.removeEntry,
		api.removeEntryLink,
		api.removeItems,
		api.setEntryServings,
		api.setEntryWhole,
		api.setItemsChecked
	];
	/** The list as the undo finds it, and as every write answers it (and a read after a refusal). */
	const server = (now: ShoppingList, end = now) => {
		vi.mocked(api.getShoppingList).mockResolvedValueOnce(now).mockResolvedValue(end);
		for (const write of writes) vi.mocked(write).mockResolvedValue(end);
	};
	const mine = (e: ShoppingEntry) => e.recipeId === 'cake';
	beforeEach(() => vi.resetAllMocks());

	it('removes what it added, never what another member did', async () => {
		const before = list([dough(12)], item('a', true));
		const theirs = cake(4, { id: 'pie', recipeId: 'pie' });
		const after = list([dough(24), cake(4), theirs], item('a', false));
		server(after, before);
		await undoGrowth(before, after, mine);
		expect(vi.mocked(api.removeEntry).mock.calls).toEqual([['l', 'cake']]);
	});

	it('keeps a value another member changed since', async () => {
		const before = list([cake(4)]);
		const after = list([cake(8)]);
		server(list([cake(6)]));
		await undoGrowth(before, after);
		expect(api.setEntryServings).not.toHaveBeenCalled();
		expect(toast).toHaveBeenCalledWith('Changed meanwhile, nothing undone');
	});

	it('keeps an ingredient in a block that grew for someone else since', async () => {
		// Pizza brought the oil to the dough, Calzone needs it too by now.
		const before = list([dough(12)], item('flour', false));
		const both = [item('flour', false), item('oil', false)];
		const pizza = cake(4, { id: 'pizza', recipeId: 'cake' });
		const calzone = cake(4, { id: 'calzone', recipeId: 'calzone' });
		const after = list([dough(24), pizza], ...both);
		server(list([dough(36), pizza, calzone], ...both));
		await undoGrowth(before, after, mine);
		expect(vi.mocked(api.removeEntry).mock.calls).toEqual([['l', 'pizza']]);
		expect(api.removeItems).not.toHaveBeenCalled();

		vi.resetAllMocks();
		server(after, before);
		await undoGrowth(before, after, mine);
		expect(api.removeItems).toHaveBeenCalledWith('l', ['oil']);
		expect(toast).not.toHaveBeenCalled();
	});

	it('finds what joined a block without searching the list per item', async () => {
		const many = Array.from({ length: 60 }, (_, i) => item(`i${i}`, false));
		const before = list([dough(12)], ...many);
		const after = list(
			[dough(24), cake(4, { id: 'pizza', recipeId: 'cake' })],
			...many,
			item('oil', false)
		);
		server(after, before);
		const some = vi.spyOn(Array.prototype, 'some');
		await undoGrowth(before, after, mine);
		const searched = some.mock.contexts.filter((items) => (items as unknown[]).length >= 60);
		some.mockRestore();
		expect(searched).toHaveLength(0);
		expect(api.removeItems).toHaveBeenCalledWith('l', ['oil']);
	});

	it('keeps it too where whole recipes had room for that need', async () => {
		// Two batches of three buy 6 for a need of 4 and of 5 alike.
		const whole = (bought: number, need: number) =>
			block('Dough', bought, {
				linked: { bought, need, whole: true, for: [] } as ShoppingEntry['linked']
			});
		const pizza = cake(1, { id: 'pizza', recipeId: 'cake' });
		const calzone = cake(1, { id: 'calzone', recipeId: 'calzone' });
		const both = [item('flour', false), item('yeast', false)];
		const after = list([whole(6, 4), pizza], ...both);
		server(list([whole(6, 5), pizza, calzone], ...both));
		await undoGrowth(list([whole(3, 3)], both[0]), after, mine);
		expect(vi.mocked(api.removeEntry).mock.calls).toEqual([['l', 'pizza']]);
		expect(api.removeItems).not.toHaveBeenCalled();
	});

	it('goes on past a step that fails, and throws its error at the end', async () => {
		const at = (n: number) => list([cake(n, { id: 'tart' }), cake(n, { id: 'pie' })]);
		server(at(8), at(4));
		vi.mocked(api.setEntryServings).mockRejectedValueOnce(new Error('down'));
		await expect(undoGrowth(at(4), at(8))).rejects.toThrow('down');
		expect(api.setEntryServings).toHaveBeenCalledTimes(2);
		expect(toast).not.toHaveBeenCalled();
	});

	it('takes the servings back and ticks again what that opened', async () => {
		const before = list([cake(4), dough(12)], item('a', true));
		const after = list([cake(8), dough(24)], item('a', false));
		server(after, list([cake(4), dough(12)], item('a', false)));
		await undoGrowth(before, after);
		expect(api.setEntryServings).toHaveBeenCalledWith('l', 'cake', 4);
		expect(api.setItemsChecked).toHaveBeenCalledWith('l', ['a'], true);
	});

	it('leaves an ingredient open that another recipe needs more of now', async () => {
		const before = list([cake(4), dough(12)], item('a', true));
		const after = list([cake(8), dough(24)], item('a', false));
		server(after, list([cake(4), dough(18)], item('a', false)));
		await undoGrowth(before, after);
		expect(api.setItemsChecked).not.toHaveBeenCalled();
	});

	it('ticks again what growing back opens, never what someone opened meanwhile', async () => {
		const before = list([cake(8), dough(24)], item('a', true), item('b', true));
		const after = list([cake(4), dough(12)], item('a', true), item('b', true));
		const now = list([cake(4), dough(12)], item('a', true), item('b', false));
		server(now, list([cake(8), dough(24)], item('a', false), item('b', false)));
		await undoGrowth(before, after);
		expect(api.setItemsChecked).toHaveBeenCalledWith('l', ['a'], true);
	});

	it('goes on past an entry that is gone', async () => {
		const [tart, pie] = ['tart', 'pie'];
		const at = (n: number) => list([cake(n, { id: tart }), cake(n, { id: pie }), dough(3 * n)]);
		server(at(8), at(4));
		vi.mocked(api.setEntryServings).mockRejectedValueOnce(
			new ApiError(404, { errors: [{ code: 'not_found' }] } as never)
		);
		await undoGrowth(at(4), at(8));
		expect(vi.mocked(api.setEntryServings).mock.calls).toEqual([
			['l', tart, 4],
			['l', pie, 4]
		]);
	});

	it('reads the list once: every step answers it', async () => {
		const before = list([cake(4), dough(12)], item('a', true));
		const after = list([cake(8), dough(24), cake(2, { id: 'pizza' })], item('a', false));
		const end = list([cake(4), dough(12)], item('a', false));
		server(after, end);
		const ticked = list([cake(4), dough(12)], item('a', true));
		vi.mocked(api.setItemsChecked).mockResolvedValue(ticked);
		expect(await undoGrowth(before, after, (e) => e.id === 'pizza')).toBe(ticked);
		expect(api.removeEntry).toHaveBeenCalledWith('l', 'pizza');
		expect(api.setEntryServings).toHaveBeenCalledWith('l', 'cake', 4);
		expect(api.setItemsChecked).toHaveBeenCalledWith('l', ['a'], true);
		expect(api.getShoppingList).toHaveBeenCalledTimes(1);
	});

	it('reads it again only after a step that was refused', async () => {
		const at = (n: number) => list([cake(n, { id: 'tart' }), cake(n, { id: 'pie' })]);
		server(at(8), at(4));
		vi.mocked(api.setEntryServings).mockRejectedValueOnce(
			new ApiError(404, { errors: [{ code: 'not_found' }] } as never)
		);
		await undoGrowth(at(4), at(8));
		expect(api.getShoppingList).toHaveBeenCalledTimes(2);
	});

	it('skips an entry that is gone from the list', async () => {
		server(list([]));
		await undoGrowth(list([cake(4)]), list([cake(8)]));
		expect(api.setEntryServings).not.toHaveBeenCalled();
	});
});
