import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecipeCard } from '#lib/api/recipes.js';

type Call = {
	q: string;
	signal: AbortSignal;
	answer: (items: RecipeCard[], total?: number) => void;
	fail: () => void;
};
const calls: Call[] = [];
vi.mock('#lib/api/recipes.js', () => ({
	listRecipes: (params: { q: string }, opts: { signal: AbortSignal }) =>
		new Promise((resolve, reject) =>
			calls.push({
				q: params.q,
				signal: opts.signal,
				answer: (items, total = items.length) => resolve({ items, total }),
				fail: () => reject(new Error('offline'))
			})
		)
}));

const { RecipeSearch } = await import('./recipe-search.svelte');
const card = (title: string) => ({ id: title, title }) as RecipeCard;

describe('RecipeSearch', () => {
	beforeEach(() => {
		calls.length = 0;
		vi.useFakeTimers();
	});
	afterEach(() => vi.useRealTimers());

	it('sends one request for keys typed in a row, with the last text', async () => {
		const search = new RecipeSearch({ limit: 8 });
		search.query = 'ka';
		await vi.advanceTimersByTimeAsync(100);
		search.query = 'kar';
		await vi.advanceTimersByTimeAsync(200);
		expect(calls.map((c) => c.q)).toEqual(['kar']);
	});

	it('ignores a slower older answer and is pending until the last one is in', async () => {
		const search = new RecipeSearch({ limit: 8 });
		search.query = 'a';
		expect(search.pending).toBe(true);
		await vi.advanceTimersByTimeAsync(200);
		search.query = 'ab';
		await vi.advanceTimersByTimeAsync(200);
		expect(calls).toHaveLength(2);
		expect(calls[0].signal.aborted).toBe(true);
		calls[1].answer([card('Abendbrot')]);
		await vi.advanceTimersByTimeAsync(0);
		expect(search.pending).toBe(false);
		calls[0].answer([card('Apfelkuchen')]);
		await vi.advanceTimersByTimeAsync(0);
		expect(search.found.map((r) => r.title)).toEqual(['Abendbrot']);
		expect(search.answered).toBe('ab');
	});

	it('tells a failed search from one without a hit', async () => {
		const search = new RecipeSearch({ limit: 8 });
		search.query = 'a';
		await vi.advanceTimersByTimeAsync(200);
		calls[0].fail();
		await vi.advanceTimersByTimeAsync(0);
		expect(search.pending).toBe(false);
		expect(search.failed).toBe(true);
		search.query = 'ab';
		await vi.advanceTimersByTimeAsync(200);
		calls[1].answer([]);
		await vi.advanceTimersByTimeAsync(0);
		expect(search.failed).toBe(false);
	});

	it('counts the hits beyond its limit', async () => {
		const search = new RecipeSearch({ limit: 1 });
		search.query = 'a';
		await vi.advanceTimersByTimeAsync(200);
		calls[0].answer([card('Apfelkuchen')], 73);
		await vi.advanceTimersByTimeAsync(0);
		expect(search.total).toBe(73);
	});
});
