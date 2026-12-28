import { describe, expect, it } from 'vitest';
import { comesAlong, nothingNew, tickedOf, type TransferCollection } from './collections';

const collection = (reasons: (string | null)[]): TransferCollection => ({
	slug: 'k',
	title: 'K',
	recipes: reasons.map((reason, i) => ({ key: `r${i}`, title: `R${i}`, thumb: null, reason }))
});

describe('tickedOf', () => {
	it('counts the recipes without a reason', () => {
		expect(tickedOf(collection([null, 'not ticked', null]))).toBe(2);
		expect(tickedOf(collection([]))).toBe(0);
	});

	it('counts a list of recipes once, however often it is asked', () => {
		let reads = 0;
		const c = collection([null, 'not ticked', null]);
		c.recipes = c.recipes.map(({ reason, ...r }) => ({
			...r,
			get reason() {
				reads++;
				return reason;
			}
		}));
		for (let i = 0; i < 8; i++) expect(tickedOf(c)).toBe(2);
		expect(reads).toBe(3);
	});
});

describe('comesAlong', () => {
	it('is false without a ticked recipe, even when taken', () => {
		expect(comesAlong(collection(['not ticked']), { k: true })).toBe(false);
	});
	it('is false when unticked', () => {
		expect(comesAlong(collection([null]), { k: false })).toBe(false);
	});
	it('is true when take has no entry', () => {
		expect(comesAlong(collection([null]), {})).toBe(true);
	});
	it('starts unticked when the collection is here with all of them', () => {
		const c = { ...collection([null]), plan: { exists: true, added: 0 } };
		expect(comesAlong(c, {})).toBe(false);
		expect(comesAlong(c, { k: true })).toBe(true);
	});
	it('starts ticked when the collection gets new recipes', () => {
		expect(comesAlong({ ...collection([null]), plan: { exists: true, added: 1 } }, {})).toBe(true);
	});
	it('starts ticked when the collection is missing', () => {
		expect(comesAlong({ ...collection([null]), plan: { exists: false, added: 0 } }, {})).toBe(true);
	});
	it('stays ticked once this import wrote it', () => {
		const c = {
			...collection([null]),
			plan: { exists: true, added: 0 },
			written: { recipes: [], held: new Set<string>(), href: '/collections/k' as const }
		};
		expect(nothingNew(c)).toBe(false);
		expect(comesAlong(c, {})).toBe(true);
	});
});
