import { beforeEach, describe, expect, it, vi } from 'vitest';
import { READ_LIMIT_MS } from '#lib/abort.js';
import { ApiError } from '#lib/api/client.js';
import { getShoppingList, setItemsChecked, type ShoppingList } from '#lib/api/shopping.js';
import { LINGER_MS, ListState } from './list-state.svelte';

vi.mock('#lib/api/shopping.js', () => ({ getShoppingList: vi.fn(), setItemsChecked: vi.fn() }));
const get = vi.mocked(getShoppingList);
const check = vi.mocked(setItemsChecked);

const make = (checked = false, id = 'l1') =>
	({
		id,
		name: 'L',
		revision: 0,
		items: [{ id: 'i1', checked }],
		entries: []
	}) as unknown as ShoppingList;

function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
	return { promise, resolve, reject };
}

describe('ListState', () => {
	beforeEach(() => vi.resetAllMocks());

	it('refresh drops its answer when a local change started meanwhile', async () => {
		const answer = deferred<ShoppingList>();
		get.mockReturnValue(answer.promise);
		const state = new ListState(make(), vi.fn());
		const refreshing = state.refresh();
		state.list = make(true);
		const done = state.apply(Promise.resolve(make(true)));
		answer.resolve(make(false));
		await refreshing;
		await done;
		expect(state.list.items[0].checked).toBe(true);
	});

	// Another member ticks five rows while the first read is still on its way.
	it('reads once at a time, and once more only for what the answer lacks', async () => {
		const at = (revision: number) => ({ ...make(), revision });
		const first = deferred<ShoppingList>();
		get.mockReturnValueOnce(first.promise).mockResolvedValue(at(5));
		const state = new ListState(make(), vi.fn());
		const read = state.follow(1);
		for (let revision = 2; revision <= 5; revision++) void state.follow(revision);
		expect(get).toHaveBeenCalledTimes(1);
		// The answer left before the last three ticks: one more read brings them.
		first.resolve(at(2));
		await read;
		expect(get).toHaveBeenCalledTimes(2);
		expect(state.list.revision).toBe(5);

		// An answer that has all that was announced is the last read.
		const whole = deferred<ShoppingList>();
		get.mockReturnValueOnce(whole.promise);
		const reading = state.follow(6);
		void state.follow(7);
		whole.resolve(at(7));
		await reading;
		expect(get).toHaveBeenCalledTimes(3);
	});

	// A phone changes networks in the shop: the read under way never answers.
	it('waits for a read that hangs only so long, and still takes its late answer', async () => {
		vi.useFakeTimers();
		try {
			const at = (revision: number) => ({ ...make(), revision });
			const hung = deferred<ShoppingList>();
			get.mockReturnValueOnce(hung.promise).mockResolvedValueOnce(at(9));
			const state = new ListState(make(), vi.fn());
			void state.follow(2);
			void state.follow(9);
			expect(get).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(READ_LIMIT_MS);
			expect(get).toHaveBeenCalledTimes(2);
			expect(state.list.revision).toBe(9);

			// Older than what shows now, then newer.
			hung.resolve(at(2));
			await vi.advanceTimersByTimeAsync(0);
			expect(state.list.revision).toBe(9);
			const slow = deferred<ShoppingList>();
			get.mockReturnValueOnce(slow.promise);
			void state.follow(10);
			await vi.advanceTimersByTimeAsync(READ_LIMIT_MS + 1);
			const [row] = state.list.items;
			slow.resolve(at(10));
			await vi.advanceTimersByTimeAsync(0);
			expect(state.list.revision).toBe(10);
			// Late or not, an answer keeps the rows it leaves as they were.
			expect(state.list.items[0]).toBe(row);
			expect(get).toHaveBeenCalledTimes(3);
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});

	it("does not make the next list wait for the last one's read", async () => {
		const hung = deferred<ShoppingList>();
		const next = { ...make(false, 'l2'), revision: 4 };
		get.mockReturnValueOnce(hung.promise).mockResolvedValue(next);
		const state = new ListState(make(), vi.fn());
		const old = state.follow(2);
		state.load(make(false, 'l2'));
		await state.follow(4);
		expect(state.list.revision).toBe(4);

		// The old read ends beside a new one, and neither repeats nor ends it.
		const running = deferred<ShoppingList>();
		get.mockReturnValueOnce(running.promise);
		void state.follow(5);
		hung.resolve({ ...make(), revision: 9 });
		await old;
		void state.follow(5);
		expect(get).toHaveBeenCalledTimes(3);
		expect(state.list).toEqual(next);
	});

	it('apply keeps only the newest answer', async () => {
		const state = new ListState(make(), vi.fn());
		const first = deferred<ShoppingList>();
		const a = state.apply(first.promise);
		const b = state.apply(Promise.resolve(make(true)));
		await b;
		first.resolve(make(false));
		await a;
		expect(state.list.items[0].checked).toBe(true);
	});

	it('a failed apply reverts only when nothing newer was sent', async () => {
		const onfail = vi.fn();
		get.mockResolvedValue(make(true));
		const state = new ListState(make(), onfail);
		state.list = make(true);
		expect(await state.apply(Promise.reject(new Error('x')), () => make(false))).toBe(false);
		expect(state.list.items[0].checked).toBe(false);
		expect(onfail).toHaveBeenCalledTimes(1);

		// A newer change in flight: no local revert, a reload instead.
		const slow = deferred<ShoppingList>();
		const failing = deferred<ShoppingList>();
		const a = state.apply(failing.promise, () => make(false));
		const b = state.apply(slow.promise);
		failing.reject(new Error('x'));
		await a;
		slow.resolve(make(true));
		await b;
		expect(state.list.items[0].checked).toBe(true);
	});

	it('load takes a new list and drops answers for the old one', async () => {
		const state = new ListState(make(), vi.fn());
		const old = deferred<ShoppingList>();
		const a = state.apply(old.promise);
		state.load(make(false, 'l2'));
		old.resolve(make(true));
		await a;
		expect(state.list.id).toBe('l2');
	});

	it('refresh reports only a gone list or a lost session, not a passing failure', async () => {
		const onfail = vi.fn();
		const state = new ListState(make(), onfail);
		get.mockRejectedValueOnce(new ApiError(500, {}));
		await state.refresh();
		get.mockRejectedValueOnce(new TypeError('offline'));
		await state.refresh();
		expect(onfail).not.toHaveBeenCalled();
		get.mockRejectedValueOnce(new ApiError(404, {}));
		await state.refresh();
		get.mockRejectedValueOnce(new ApiError(401, {}));
		await state.refresh();
		expect(onfail).toHaveBeenCalledTimes(2);
	});

	it('toggle flips the row at once and back when the request fails', async () => {
		const onfail = vi.fn();
		const state = new ListState(make(), onfail);
		const request = deferred<ShoppingList>();
		check.mockReturnValue(request.promise);
		const done = state.toggle({ checked: false, itemIds: ['i1'] });
		expect(state.list.items[0].checked).toBe(true);
		expect(check).toHaveBeenCalledWith('l1', ['i1'], true);
		request.reject(new Error('x'));
		expect(await done).toBe(false);
		expect(state.list.items[0].checked).toBe(false);
		expect(onfail).toHaveBeenCalledTimes(1);
	});
});

describe('ListState live', () => {
	beforeEach(() => vi.resetAllMocks());

	const at = (revision: number, checked = false) =>
		({ ...make(checked), revision }) as ShoppingList;

	it('follow skips the revision it shows already', async () => {
		get.mockResolvedValue(at(4));
		const state = new ListState(at(3), vi.fn());
		await state.follow(3);
		expect(get).not.toHaveBeenCalled();
		await state.follow(4);
		await state.follow();
		expect(get).toHaveBeenCalledTimes(2);
	});

	it('an item ticked elsewhere lingers open for a moment', async () => {
		vi.useFakeTimers();
		get.mockResolvedValue(at(4, true));
		const state = new ListState(at(3), vi.fn());
		await state.follow(4);
		expect(state.list.items[0].checked).toBe(true);
		expect(state.lingering).toEqual(['i1']);
		expect(state.shown.items[0].checked).toBe(false);
		vi.advanceTimersByTime(LINGER_MS);
		expect(state.lingering).toEqual([]);
		expect(state.shown.items[0].checked).toBe(true);
		vi.useRealTimers();
	});

	it('drops an answer older than the list shown', async () => {
		// A refetch brings revision 7 before the slow answer to one's own change (revision 6).
		const slow = deferred<ShoppingList>();
		const state = new ListState(at(5), vi.fn());
		const change = state.apply(slow.promise);
		get.mockResolvedValue(at(7, true));
		await state.follow(7);
		slow.resolve(at(6));
		await change;
		expect(state.list.revision).toBe(7);
	});

	it('unticking a lingering row ends the linger', async () => {
		get.mockResolvedValue(at(4, true));
		check.mockResolvedValue(at(5));
		const state = new ListState(at(3), vi.fn());
		await state.follow(4);
		expect(state.lingering).toEqual(['i1']);
		await state.toggle({ checked: true, itemIds: ['i1'] });
		expect(state.lingering).toEqual([]);
		expect(state.shown.items[0].checked).toBe(false);
	});

	it('an own tick does not linger', async () => {
		check.mockResolvedValue(at(4, true));
		const state = new ListState(at(3), vi.fn());
		await state.toggle({ checked: false, itemIds: ['i1'] });
		expect(state.lingering).toEqual([]);
	});
	it('an entry whose items are all held for deletion leaves shown', () => {
		const list = {
			...make(),
			items: [
				{ id: 'i1', entryId: 'e1', checked: true },
				{ id: 'i2', entryId: 'e1', checked: true },
				{ id: 'f1', checked: false }
			],
			entries: [{ id: 'e1', links: [] }]
		} as unknown as ShoppingList;
		const state = new ListState(list, vi.fn());
		state.hidden = ['i1', 'i2'];
		expect(state.shown.entries).toEqual([]);
		expect(state.shown.items.map((i) => i.id)).toEqual(['f1']);
		state.hidden = ['i1'];
		expect(state.shown.entries.map((e) => e.id)).toEqual(['e1']);
	});

	it('lingers what a refetch ticked and shows hidden items again, without a search per item', async () => {
		const many = (checked: boolean) =>
			({
				...make(),
				items: Array.from({ length: 60 }, (_, i) => ({ id: `i${i}`, checked }))
			}) as unknown as ShoppingList;
		const state = new ListState(many(false), vi.fn());
		const ids = state.list.items.map((i) => i.id);
		state.hidden = ids;
		get.mockResolvedValue(many(true));
		const includes = vi.spyOn(Array.prototype, 'includes');
		await state.refresh();
		state.unhide(ids.slice(1));
		const shown = state.shown.items;
		const searched = includes.mock.contexts.filter((list) => (list as unknown[]).length >= 60);
		includes.mockRestore();
		expect(searched).toHaveLength(0);
		expect(state.hidden).toEqual(['i0']);
		expect(state.lingering).toEqual(ids);
		expect(shown).toHaveLength(59);
		expect(shown.every((i) => i.lingering && !i.checked)).toBe(true);
	});

	it('a refresh keeps the items it leaves as they were', async () => {
		const two = (checked: boolean) => ({
			...make(checked),
			items: [...make(checked).items, ...make().items.map((i) => ({ ...i, id: 'i2' }))]
		});
		const state = new ListState(two(false), vi.fn());
		const [ticked, other] = state.list.items;
		get.mockResolvedValue(two(true));
		await state.refresh();
		expect(state.list).toEqual(two(true));
		expect(state.list.items[0]).not.toBe(ticked);
		expect(state.list.items[1]).toBe(other);
	});
});
