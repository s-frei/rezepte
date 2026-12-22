import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { formatQuantity, readAs } from './format';
import { dimensionOf, isWeighed, toBase } from './measures';
import { readBase, readFor, roundScaled, scaleQuantity, toTheGram } from './scale';

// readFor calls through to format.ts, which is locale-aware; pin the locale explicitly rather than relying on
// Paraglide's baseLocale default, so this file states its assumption instead
// of inheriting it.
vi.mock('#lib/paraglide/runtime.js', () => ({
	getLocale: () => 'en',
	experimentalStaticLocale: undefined
}));

// The rows the service's Go port (service/internal/shopping/scale.go) is
// tested against too, so the two cannot drift apart.
const vectors: {
	round: { quantity: number; unit: string; want: number }[];
	scale: { quantity: number; from: number; to: number; want: number }[];
	scaled: { quantity: number; unit: string; from: number; to: number; want: number }[];
	reads: { quantity: number; unit: string; want: number }[];
} = JSON.parse(
	readFileSync(
		new URL('../../../../service/internal/shopping/testdata/scale.json', import.meta.url),
		'utf8'
	)
);

describe('scaleQuantity', () => {
	it.each(vectors.scale)(
		'scales $quantity from $from to $to servings',
		({ quantity, from, to, want }) => {
			expect(scaleQuantity(quantity, from, to)).toBeCloseTo(want, 10);
		}
	);
});

describe('scaled, as a list reads an item', () => {
	// The stored value as typed at the base servings, rounded once they change.
	it.each(vectors.scaled)(
		'$quantity $unit from $from to $to servings is $want',
		({ quantity, unit, from, to, want }) => {
			const got = from === to ? quantity : roundScaled(scaleQuantity(quantity, from, to), unit);
			expect(got).toBeCloseTo(want, 10);
		}
	);
});

describe('roundScaled', () => {
	// What is counted or spooned stays exact below 10, a weight or volume always.
	it.each(vectors.round)('rounds $quantity $unit to $want', ({ quantity, unit, want }) => {
		expect(roundScaled(quantity, unit)).toBeCloseTo(want, 10);
	});
});

describe('what a list reads', () => {
	// A weight or volume in grams or milliliters.
	it.each(vectors.reads)('reads $quantity $unit as $want', ({ quantity, unit, want }) => {
		const kind = dimensionOf(unit);
		if (!kind || !isWeighed(unit)) return expect(readAs(quantity)).toBeCloseTo(want, 10);
		const { value, unit: reads } = readBase(toBase(quantity, unit), kind, 2);
		expect(toBase(value, reads)).toBeCloseTo(want, 10);
	});
});

const text = (...line: Parameters<typeof readFor>) => {
	const reading = readFor(...line);
	return reading && `${reading.text} ${reading.unit}`.trim();
};

describe('readFor', () => {
	it('is null without a quantity', () => {
		expect(readFor(null, 'g', 4, 8)).toBeNull();
	});

	// What somebody typed is theirs: only a converted amount is rounded.
	it.each([
		[2.6, null, '2.6', '5\u00a0¼'],
		[1.1, 'cup', '1.1 cup', '2\u00a0¼ cup'],
		[2.2, 'lb', '2.2 lb', '4\u00a0⅓ lb'],
		[14.2, 'oz', '14.2 oz', '28 oz'],
		[0.1, 'TL', '0.1 TL', '¼ TL'],
		[1.9, 'EL', '1.9 EL', '3\u00a0¾ EL'],
		[0.125, 'TL', '⅛ TL', '¼ TL'],
		[0.33, 'Bund', '⅓ Bund', '⅔ Bund']
	])('keeps %s %s as typed at its own servings: %s', (quantity, unit, typed, doubled) => {
		expect(text(quantity, unit, 4, 4)).toBe(typed);
		expect(text(quantity, unit, 4, 8)).toBe(doubled);
	});

	it('does not scale, round or convert the stored value at the baseline', () => {
		expect(text(1.33, 'kg', 3, 3)).toBe('1\u00a0⅓ kg');
		expect(text(1.45, 'kg', 4, 4)).toBe('1.45 kg');
		expect(text(0.5, 'l', 4, 4)).toBe('½ l');
		expect(text(1250, 'g', 4, 4)).toBe('1250 g');
	});

	it.each([
		// The owner's own: 2 kg plums for 12, shown for 4.
		[2, 'kg', 12, 4, '667 g'],
		[2, 'kg', 12, 8, '1.3 kg'],
		[2000, 'g', 12, 4, '667 g'],
		[200, 'ml', 12, 4, '67 ml'],
		[0.5, 'l', 4, 2, '250 ml'],
		[0.5, 'L', 4, 12, '1.5 L'],
		[0.5, 'kg', 4, 8, '1 kg'],
		[200, 'g', 4, 8, '400 g'],
		[500, 'g', 4, 12, '1.5 kg'],
		[7, 'g', 3, 1, '2 g'],
		[0.1, 'g', 30, 1, '0.003 g'],
		[0.004, 'kg', 4, 2, '2 g'],
		// Their units stay, one decimal at most.
		[1, 'dl', 4, 1, '0.3 dl'],
		[5, 'cl', 4, 2, '2.5 cl'],
		[100, 'mg', 4, 8, '200 mg']
	])('reads %s %s from %d to %d as %s', (quantity, unit, from, to, expected) => {
		expect(text(quantity, unit, from, to)).toBe(expected);
	});

	it.each([
		[1.33, null, 3, 6, '2\u00a0⅔'],
		[1, null, 4, 6, '1\u00a0½'],
		[2, null, 4, 3, '1\u00a0½'],
		[1, null, 4, 3, '¾'],
		[1, null, 4, 1, '¼'],
		[1, null, 6, 1, '⅛'],
		[1, 'TL', 22, 1, '⅛ TL'],
		[1, 'TL', 11, 5, '½ TL'],
		[4, 'Prise', 7, 1, '½ Prise'],
		[6, 'EL', 7, 1, '¾ EL'],
		[1, 'TL', 40, 1, '⅛ TL']
	])('reads %s %s from %d to %d as %s', (quantity, unit, from, to, expected) => {
		expect(text(quantity, unit, from, to)).toBe(expected);
	});

	it('never writes a scaled weight or volume as a fraction, nor as nothing', () => {
		for (const unit of ['g', 'kg', 'ml', 'l', 'cl', 'dl', 'mg'])
			for (const quantity of [0.1, 0.25, 0.5, 1, 1.5, 2, 125, 250])
				for (let from = 1; from <= 12; from++)
					for (let to = 1; to <= 12; to++)
						if (from !== to)
							expect(readFor(quantity, unit, from, to)?.text).toMatch(/^(?!0$)\d+(\.\d+)?$/);
	});

	it('reads the fraction off the real amount, not off a rounded one', () => {
		for (let quantity = 1; quantity <= 6; quantity++)
			for (let from = 1; from <= 24; from++)
				for (let to = 1; to <= 24; to++) {
					const real = scaleQuantity(quantity, from, to);
					if (real < 10)
						expect(readFor(quantity, 'TL', from, to)?.text).toBe(formatQuantity(real, 'TL'));
				}
	});
});

describe('toTheGram', () => {
	it.each([
		[2 / 3, 'kg', 0.667],
		[333.33, 'g', 333],
		[0.4, 'g', 0.4],
		[3.5, 'g', 3.5],
		[0.0035, 'kg', 0.0035],
		[9.96, 'g', 10],
		[1500, 'mg', 1500],
		[2 / 3, 'TL', 2 / 3]
	])('%d %s is %d', (quantity, unit, want) => {
		expect(toTheGram(quantity, unit)).toBeCloseTo(want, 10);
	});
});
