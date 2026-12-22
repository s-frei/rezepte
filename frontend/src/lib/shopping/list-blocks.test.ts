import { describe, expect, it, vi } from 'vitest';
import type { LinkedOnList, ShoppingList } from '#lib/api/shopping.js';
import { blockOf, known } from './list-blocks.svelte';

describe('blockOf', () => {
	const items = Array.from({ length: 300 }, (_, i) => ({ id: `i${i}`, checked: i === 299 }));
	const list = {
		entries: [{ recipeId: 'dough', baseServings: 3, linked: { need: 2, whole: false, for: [] } }],
		items
	} as unknown as ShoppingList;
	const linked = [
		{
			recipeId: 'dough',
			batch: 3,
			items: [
				{ group: 0, index: 0, itemId: 'i299' },
				{ group: 0, index: 1, itemId: 'gone' }
			]
		}
	] as unknown as LinkedOnList[];

	it('has the items of a block by the key of their line', () => {
		const block = blockOf(known(list, linked), 'dough');
		expect(block).toMatchObject({ need: 2, whole: false, base: 3, batch: 3 });
		expect(block?.items).toEqual({ '0:0': items[299] });
		expect(blockOf(known(list, linked), 'other')).toBeUndefined();
	});

	// What a tick in an add dialog costs: the list's items are read once, when
	// its answer arrives, and never searched per line or per picked ingredient.
	it('does not search the list’s items for a line', () => {
		const on = known(list, linked);
		for (const method of ['find', 'filter', 'some', 'findIndex'] as const)
			vi.spyOn(items, method).mockImplementation(() => {
				throw new Error(`items.${method}`);
			});
		expect(blockOf(on, 'dough')?.items['0:0']).toBe(items[299]);
	});
});
