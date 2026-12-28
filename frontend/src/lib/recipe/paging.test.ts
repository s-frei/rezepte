import { describe, expect, it } from 'vitest';
import { allPages, appendPage, isLastPage } from './paging.js';

const cards = (...ids: string[]) => ids.map((id) => ({ id }));

describe('appendPage', () => {
	it('adds what the page brings below what is shown', () => {
		expect(appendPage(cards('a', 'b'), cards('c', 'd'))).toEqual(cards('a', 'b', 'c', 'd'));
	});

	it('drops a card already shown, moved onto the next page', () => {
		expect(appendPage(cards('a', 'b'), cards('b', 'c'))).toEqual(cards('a', 'b', 'c'));
	});

	it('keeps the first of a card the pages repeat', () => {
		expect(appendPage([], cards('a', 'b', 'a'))).toEqual(cards('a', 'b'));
	});
});

describe('isLastPage', () => {
	it('ends on the page that reaches the total', () => {
		expect(isLastPage({ page: 2, limit: 24, total: 48 })).toBe(true);
		expect(isLastPage({ page: 1, limit: 24, total: 25 })).toBe(false);
	});

	it('ends when the total shrank below the pages read', () => {
		expect(isLastPage({ page: 2, limit: 24, total: 30 })).toBe(true);
	});
});

describe('allPages', () => {
	it('reads to the last page and lists a moved card once', async () => {
		const pages = [cards('a', 'b'), cards('b', 'c'), cards('d')];
		const asked: number[] = [];
		const all = await allPages(async (page) => {
			asked.push(page);
			return { items: pages[page - 1], page, limit: 2, total: 5 };
		});
		expect(all).toEqual(cards('a', 'b', 'c', 'd'));
		expect(asked).toEqual([1, 2, 3]);
	});

	it('asks for the pages after the first together', async () => {
		let out = 0;
		let most = 0;
		await allPages(async (page) => {
			most = Math.max(most, ++out);
			await Promise.resolve();
			out--;
			return { items: cards(String(page)), page, limit: 1, total: 4 };
		});
		expect(most).toBe(3);
	});

	it('asks once for a list of one page, or of none', async () => {
		let asked = 0;
		const none = await allPages(async () => (asked++, { items: [], limit: 100, total: 0 }));
		expect(none).toEqual([]);
		expect(asked).toBe(1);
	});
});
