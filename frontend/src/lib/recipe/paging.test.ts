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
});
