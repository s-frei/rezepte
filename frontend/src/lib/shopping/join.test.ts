import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { roundScaled } from '#lib/recipe/scale.js';
import { bought } from './need';
import { join, listAmount, type ListBlock } from './join';

vi.mock('#lib/paraglide/runtime.js', async (original) => ({
	...(await original<typeof import('#lib/paraglide/runtime.js')>()),
	getLocale: () => 'en'
}));

/** A dough of 3 servings. */
const lines = [
	{ key: '0:0', name: 'Flour', quantity: 500, unit: 'g' },
	{ key: '0:1', name: 'Yeast', quantity: 1, unit: 'cube' }
];
const all = new Set(['0:0', '0:1']);
/** A block whose items have the amounts the service answers with. */
const block = (need: number, whole: boolean, over: Partial<ListBlock> = {}): ListBlock => ({
	need,
	whole,
	base: 3,
	batch: 3,
	items: Object.fromEntries(
		lines.map(({ key, quantity, unit }) => [
			key,
			{ unit, checked: false, quantity: roundScaled((quantity * bought(need, 3, whole)) / 3, unit) }
		])
	),
	...over
});
const amounts = (j: ReturnType<typeof join>) => j.lines.map((l) => `${l.amount} ${l.name}`);

const GROWS = 'Already on the list, the amounts grow with it';

describe('join', () => {
	it('says of an unticked recipe that nothing is added, and offers no whole ones', () => {
		const none = new Set<string>();
		const got = join(lines, none, 1, 3, true, block(1, false));
		expect(got.says).toEqual([['Nothing of it is added'], ['On the list: 1 serving']]);
		expect([got.wholeSwitch, got.grows, got.picked.size]).toEqual([null, null, 0]);
		expect(join(lines, none, 1, 3, false).says).toEqual([['Nothing of it is added']]);
	});

	it('starts a block with what is needed, or a whole recipe', () => {
		const part = join(lines, all, 1, 3, false);
		expect(part.grows).toBeNull();
		expect(part.says).toEqual([['1 of 3 servings']]);
		expect(amounts(part)).toEqual(['167 g Flour', '⅓ cube Yeast']);
		expect(part.wholeSwitch).toBe('Buy the whole recipe');
		const whole = join(lines, all, 1, 3, true);
		expect(whole.says).toEqual([['3 servings', '1 of them needed']]);
		expect(amounts(whole)).toEqual(['500 g Flour', '1 cube Yeast']);
	});

	it('keeps the number of a typed need until it is added to others', () => {
		expect(join(lines, all, 2.6, 6, false, undefined, true).says).toEqual([
			['2.6 of 6\u00a0servings']
		]);
		const none = new Set<string>();
		const off = join(lines, none, 1, 3, false, block(2.6, false, { typed: true }));
		expect(off.says.at(-1)).toEqual(['On the list: 2.6\u00a0servings']);
		expect(join(lines, all, 1, 3, false, block(1.6, false), true).says.at(-1)).toEqual([
			'Then 2\u00a0⅔\u00a0servings, 1 of them new'
		]);
		const six = block(5.6, false, { base: 6, batch: 6 });
		expect(join(lines, all, 2.6, 6, false, six, true).says.at(-1)).toEqual([
			'Then 8\u00a0¼\u00a0servings, 2.6 of them new'
		]);
		expect(join(lines, all, 2.6, 6, false, six).says.at(-1)).toEqual([
			'Then 8\u00a0¼\u00a0servings, 2\u00a0⅔ of them new'
		]);
	});

	it('offers no switch where the need is whole recipes, and does not keep it on', () => {
		const got = join(lines, all, 6, 3, true);
		expect(got.says).toEqual([['6 servings']]);
		expect([got.wholeSwitch, got.whole]).toEqual([null, false]);
	});

	it('adds nothing while the whole recipe on the list covers it', () => {
		const got = join(lines, all, 1, 3, false, block(1, true));
		expect(got.enough).toBe(true);
		expect(got.lines).toEqual([]);
		expect(got.says).toEqual([['Enough already', '2 of 3 needed']]);
		expect(got.wholeSwitch).toBeNull();
	});

	it('adds the next whole recipe once the need passes the one on the list', () => {
		const got = join(lines, all, 3, 3, false, block(1, true));
		expect(got.enough).toBe(false);
		expect(got.grows).toBe('6 servings');
		expect(got.says).toEqual([[GROWS], ['Then 6 servings, 4 needed']]);
		expect(amounts(got)).toEqual(['500 g Flour', '1 cube Yeast']);
		expect(got.wholeSwitch).toBeNull();
	});

	it('adds only the need to a block that is not whole, or fills it up', () => {
		const part = join(lines, all, 1, 3, false, block(1, false));
		expect(part.says).toEqual([[GROWS], ['Then 2 servings, 1 of them new']]);
		expect(amounts(part)[0]).toBe('167 g Flour');
		expect(join(lines, all, 2, 3, false, block(1, false)).says.at(-1)).toEqual([
			'Then 3 servings, 2 of them new'
		]);
		expect(join(lines, all, 4, 3, false, block(1, false)).says.at(-1)).toEqual([
			'Then 5 servings, 4 of them new'
		]);
		const filled = join(lines, all, 1, 3, true, block(1, false));
		expect(filled.says).toEqual([[GROWS], ['Then 3 servings, 2 needed']]);
		expect(amounts(filled)[0]).toBe('333 g Flour');
	});

	it('keeps a line the block has with it, and brings a missing one back in full', () => {
		const flour = { '0:0': block(1, true).items['0:0'] };
		const got = join(lines, new Set(['0:1']), 3, 3, false, block(1, true, { items: flour }));
		expect(got.lines.map((l) => l.locked)).toEqual([true, false]);
		expect(amounts(got)).toEqual(['500 g Flour', '2 cube Yeast']);
		expect([...got.picked]).toEqual(['0:0', '0:1']);
		expect(join(lines, new Set(), 3, 3, false, block(1, true)).picked.size).toBe(0);
	});

	it('says a ticked line opens again exactly where the service opens it', () => {
		const rows: {
			quantity: number | null;
			unit: string | null;
			batch: number;
			before: number;
			after: number;
			grows: boolean;
		}[] = JSON.parse(
			readFileSync(
				new URL('../../../../service/internal/shopping/testdata/grows.json', import.meta.url),
				'utf8'
			)
		);
		expect(rows.length).toBeGreaterThan(0);
		for (const { quantity, unit, batch, before, after, grows } of rows) {
			if (after < before) continue; // an add never lowers
			const thing = { key: '0:0', name: 'Thing', quantity, unit };
			const shown = quantity && roundScaled((quantity * before) / batch, unit);
			const on: ListBlock = {
				need: before,
				whole: false,
				base: batch,
				batch,
				items: { '0:0': { quantity: shown, unit, checked: true } }
			};
			const got = join([thing], all, after - before, batch, false, on);
			expect([thing, after, got.lines[0].ticked]).toEqual([
				thing,
				after,
				grows ? 'opens' : 'stays'
			]);
		}
		expect(join(lines, all, 1, 3, false, block(1, false)).lines[0].ticked).toBeNull();
	});

	it('grows an item by its own amount when the recipe says another one since', () => {
		const old = { '0:0': { unit: 'g', checked: false, quantity: 1000 } };
		const got = join(lines, all, 3, 3, false, block(1, true, { items: old }));
		expect(amounts(got)[0]).toBe('1000 g Flour');
	});

	it('counts in the servings the recipe has now', () => {
		const recounted = block(2, true, { base: 6, batch: 6 });
		expect(join(lines, all, 1, 3, false, recounted).says).toEqual([
			['Enough already', '2 of 3 needed']
		]);
	});

	it('buys whole recipes of the size the block has', () => {
		// The need becomes 4 of the block's servings; its recipes make 3, today's make 6.
		const got = join(lines, all, 1, 3, false, block(2, true, { batch: 6 }));
		expect(got.says).toEqual([[GROWS], ['Then 3 servings, 2 needed']]);
	});
});

describe('listAmount', () => {
	it('reads as on the list', () => {
		expect(listAmount({ quantity: 1.5, unit: 'kg' }, 8, 3)).toBe('563 g');
		expect(listAmount({ quantity: 500, unit: 'g' }, 3, 6)).toBe('1 kg');
		expect(listAmount({ quantity: 1, unit: null, linkedAs: 'servings' }, 1, 2)).toBe('2 servings');
		expect(listAmount({ quantity: 1, unit: null, linkedAs: 'recipes' }, 2, 1)).toBe('½ ×');
		expect(listAmount({ quantity: null, unit: null }, 3, 6)).toBe('');
	});
});
