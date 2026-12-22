import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ShoppingList } from '#lib/api/shopping.js';
import { bought, leaving, withoutHidden } from './need';

// The rows the service's rule (service/internal/shopping/linked.go) is tested
// against too, so the two cannot drift apart.
const vectors: { need: number; batch: number; whole: boolean; bought: number }[] = JSON.parse(
	readFileSync(
		new URL('../../../../service/internal/shopping/testdata/need.json', import.meta.url),
		'utf8'
	)
);

describe('bought', () => {
	it.each(vectors)('$need of $batch servings, whole $whole, is $bought', (v) => {
		expect(bought(v.need, v.batch, v.whole)).toBeCloseTo(v.bought, 10);
	});
});

/** Two tartes that need 1 and 2 of the dough's 3 servings; the first also needs a sauce. */
const make = (whole = false) =>
	({
		id: 'l',
		entries: [
			{
				id: 'tarte',
				links: [
					{ entryId: 'dough', title: 'Dough' },
					{ entryId: 'sauce', title: 'Sauce' }
				]
			},
			{
				id: 'dough',
				baseServings: 3,
				links: [],
				linked: {
					need: 3,
					bought: 3,
					whole,
					for: [
						{ entryId: 'tarte', title: 'Tarte', need: 1 },
						{ entryId: 'pizza', title: 'Pizza', need: 2 }
					]
				}
			},
			{
				id: 'sauce',
				baseServings: 4,
				links: [],
				linked: {
					need: 1,
					bought: 1,
					whole: false,
					for: [{ entryId: 'tarte', title: 'Tarte', need: 1 }]
				}
			},
			{ id: 'pizza', links: [{ entryId: 'dough', title: 'Dough' }] }
		],
		items: [
			{ id: 'broccoli', entryId: 'tarte', quantity: 1 },
			{ id: 'flour', entryId: 'dough', quantity: 500 },
			{ id: 'salt', entryId: 'dough', quantity: null },
			{ id: 'milk', entryId: 'sauce', quantity: 100 },
			{ id: 'cheese', entryId: 'pizza', quantity: 200 },
			{ id: 'soap', entryId: null, quantity: 1 }
		]
	}) as unknown as ShoppingList;

const ids = (l: { id: string }[]) => l.map((x) => x.id);

describe('leaving', () => {
	it.each([
		['shrinks', false, ['Dough']],
		['bought whole keeps its amounts', true, []]
	])('tells a block that goes from one that %s', (_, whole, changed) => {
		const list = make(whole);
		list.entries.forEach((e) => (e.title = e.id[0].toUpperCase() + e.id.slice(1)));
		expect(leaving(list, list.entries[0])).toEqual({ gone: ['Sauce'], changed });
	});

	it('names a recipe that had nothing but the block, not one that stood empty before', () => {
		const list = make();
		list.entries.push({ id: 'empty', links: [] } as unknown as (typeof list.entries)[number]);
		list.entries.forEach((e) => (e.title = e.id[0].toUpperCase() + e.id.slice(1)));
		list.items = list.items.filter((i) => i.id !== 'cheese');
		const dough = list.entries[1];
		expect(leaving(list, dough)).toEqual({ gone: ['Pizza'], changed: [] });
	});
});

describe('withoutHidden', () => {
	it('lowers a shared block, moves it behind who still needs it and drops an unshared one', () => {
		const got = withoutHidden(make(), ['tarte']);
		expect(ids(got.entries)).toEqual(['pizza', 'dough']);
		expect(got.entries[1].linked).toMatchObject({ need: 2, bought: 2 });
		expect(got.entries[1].linked?.for.map((n) => n.entryId)).toEqual(['pizza']);
		expect(got.items.map((i) => [i.id, i.quantity])).toEqual([
			['flour', 333],
			['salt', null],
			['cheese', 200],
			['soap', 1]
		]);
	});

	it('keeps the amounts of a block bought as a whole recipe', () => {
		const got = withoutHidden(make(true), ['tarte']);
		expect(got.entries[1].linked).toMatchObject({ need: 2, bought: 3 });
		expect(got.items.find((i) => i.id === 'flour')?.quantity).toBe(500);
	});

	it('leaves the pointer of a removed block, without a target', () => {
		const got = withoutHidden(make(), ['dough']);
		expect(ids(got.entries)).toEqual(['tarte', 'sauce', 'pizza']);
		expect(got.entries[0].links.map((l) => l.entryId)).toEqual([null, 'sauce']);
	});

	it('keeps an entry without items while a recipe it links is on the list', () => {
		expect(ids(withoutHidden(make(), ['cheese']).entries)).toContain('pizza');
		expect(ids(withoutHidden(make(), ['cheese', 'flour', 'salt']).entries)).toEqual([
			'tarte',
			'sauce'
		]);
	});
});
