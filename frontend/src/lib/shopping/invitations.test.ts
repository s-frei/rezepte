import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { READ_LIMIT_MS } from '#lib/abort.js';
import { listPlans } from '#lib/api/mealplan.js';
import { listShoppingLists } from '#lib/api/shopping.js';
import { invitations } from './invitations.svelte';

vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn() }));
vi.mock('#lib/api/mealplan.js', () => ({ listPlans: vi.fn() }));
vi.mock('#lib/api/shopping.js', () => ({ listShoppingLists: vi.fn() }));

it('counts list and plan invitations, one in the singular', () => {
	invitations.lists = 1;
	invitations.plans = 0;
	expect(invitations.label).toBe('1 invitation');
	invitations.plans = 2;
	expect(invitations.count).toBe(3);
	expect(invitations.label).toBe('3 invitations');
});

describe('look', () => {
	const lists = vi.mocked(listShoppingLists);
	const plans = vi.mocked(listPlans);
	const waiting = (n: number) => ({ invitations: Array(n).fill({}) }) as never;
	const reads = () => [lists.mock.calls.length, plans.mock.calls.length];
	// Each test another account: nothing of the one before is held.
	let tests = 0;
	let user = '';
	beforeEach(() => {
		vi.useFakeTimers();
		vi.resetAllMocks();
		lists.mockResolvedValue(waiting(1));
		plans.mockResolvedValue(waiting(2));
		user = `user${++tests}`;
	});
	afterEach(() => vi.useRealTimers());

	it('reads both counts at every return, so the dot is never late', async () => {
		await invitations.look(user);
		expect([invitations.lists, invitations.plans]).toEqual([1, 2]);
		lists.mockResolvedValue(waiting(3));
		await invitations.look(user);
		expect(reads()).toEqual([2, 2]);
		expect(invitations.lists).toBe(3);
	});

	it('sends nothing for a second return while the first is still read', async () => {
		await Promise.all([invitations.look(user), invitations.look(user)]);
		expect(reads()).toEqual([1, 1]);
	});

	it('reads anew after the tab hid, whatever a read from before still says', async () => {
		const early = Promise.withResolvers<never>();
		plans.mockReturnValueOnce(early.promise);
		const dropped = () => [lists.mock.lastCall?.[1]?.aborted, plans.mock.lastCall?.[0]?.aborted];
		const first = invitations.look(user);
		invitations.hid();
		expect(dropped()).toEqual([true, true]);
		await invitations.look(user);
		expect(reads()).toEqual([2, 2]);
		expect(dropped()).toEqual([false, false]);
		early.resolve(waiting(0));
		await first;
		expect(invitations.plans).toBe(2);
	});

	it('leaves a count alone that an overview brings in the same moment', async () => {
		await invitations.look(user);
		invitations.took('lists', 4);
		await invitations.look(user);
		expect(reads()).toEqual([1, 2]);
		expect(invitations.lists).toBe(4);

		vi.runAllTimers();
		await invitations.look(user);
		expect(reads()).toEqual([2, 3]);
	});

	it('reads at once for another account, whose counts a late answer leaves alone', async () => {
		const late = Promise.withResolvers<never>();
		lists.mockReturnValueOnce(late.promise);
		const first = invitations.look(user);
		await invitations.look(`${user}-other`);
		expect(reads()).toEqual([2, 2]);
		late.resolve(waiting(9));
		await first;
		expect(invitations.lists).toBe(1);
	});

	it('asks again once a read hangs, whose late answer then counts no more', async () => {
		const hung = Promise.withResolvers<never>();
		lists.mockReturnValueOnce(hung.promise);
		const first = invitations.look(user);
		await invitations.look(user);
		expect(reads()).toEqual([1, 1]);
		await vi.advanceTimersByTimeAsync(READ_LIMIT_MS);
		await first;
		await invitations.look(user);
		expect(reads()).toEqual([2, 2]);
		hung.resolve(waiting(9));
		await vi.advanceTimersByTimeAsync(0);
		expect(invitations.lists).toBe(1);
	});

	it("leaves an overview's count alone when a read from before it answers", async () => {
		const early = Promise.withResolvers<never>();
		lists.mockReturnValueOnce(early.promise);
		const looking = invitations.look(user);
		invitations.took('lists', 0);
		early.resolve(waiting(2));
		await looking;
		expect(invitations.lists).toBe(0);
	});

	it('keeps the count of a half that failed and asks for it at the next return', async () => {
		await invitations.look(user);
		lists.mockRejectedValueOnce(new Error('down'));
		await invitations.look(user);
		expect(invitations.lists).toBe(1);
		lists.mockResolvedValue(waiting(5));
		await invitations.look(user);
		expect(invitations.lists).toBe(5);
	});
});
