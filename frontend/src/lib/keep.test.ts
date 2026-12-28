import { describe, expect, it } from 'vitest';
import { keep } from './keep';

const item = {
	id: 'a',
	name: 'Onion',
	quantity: 1 as number | null,
	checked: false,
	addedBy: { id: 'u', displayName: 'Ute' } as { id: string; displayName: string } | null,
	for: [{ entryId: 'e', need: 2 }]
};
const list = (items: object[]) => ({ id: 'l', revision: 1, items });

describe('keep', () => {
	it('hands back the old object of an entry that reads the same', () => {
		const old = list([item, { ...item, id: 'b' }]);
		const next = structuredClone({ ...old, revision: 2 });
		next.items.reverse();
		const kept = keep(old, next);
		expect(kept).toEqual(next);
		expect(kept.items[0]).toBe(old.items[1]);
		expect(kept.items[1]).toBe(old.items[0]);
	});

	it.each([
		{ name: 'Leek' },
		{ quantity: null },
		{ checked: true },
		{ addedBy: null },
		{ addedBy: { id: 'u', displayName: 'Uta' } },
		{ for: [{ entryId: 'e', need: 3 }] },
		{ for: [] },
		{ note: 'red' }
	])('takes the new entry when only %o differs', (change) => {
		const next = list([{ ...structuredClone(item), ...change }]);
		expect(keep(list([item]), next).items[0]).toBe(next.items[0]);
	});

	it('takes an entry the old value did not have, and drops one that is gone', () => {
		const next = list([{ ...item, id: 'c' }]);
		expect(keep(list([item]), next)).toEqual(next);
	});
});
