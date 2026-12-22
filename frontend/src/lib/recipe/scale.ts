import { formatNumber, formatQuantity, tidy, typedQuantity } from './format';
import { dimensionOf, fromBase, isWeighed, toBase, type Dimension } from './measures';

/**
 * Servings scaling. The recipe's stored `servings` is the baseline `from`,
 * the user's choice is `to`. Units are free text; only g and kg, ml and l
 * trade places, where a scaled amount reads better in the other.
 */

/**
 * Multiplies a quantity from `from` servings to `to` servings. The identity
 * case returns the stored value itself (no `x * n / n` floating-point
 * drift), as does a non-positive base or target, which cannot occur with a
 * valid recipe (1-99) but must not produce `Infinity` or `NaN`.
 */
export function scaleQuantity(quantity: number, from: number, to: number): number {
	if (from === to || from <= 0 || to <= 0) {
		return quantity;
	}
	return (quantity * to) / from;
}

/**
 * Rounds a scaled quantity as far as the arithmetic has to: in a unit other
 * than mg, g, kg, ml, cl, dl or l it is a whole number from 10 on. Below that,
 * and in those units, it stays exact, so nothing scales to 0 and sums stay
 * true; how it reads is `readScaled`'s.
 */
export function roundScaled(quantity: number, unit: string | null): number {
	return isWeighed(unit) || Math.abs(quantity) < 10
		? quantity
		: Math.sign(quantity) * Math.round(Math.abs(quantity));
}

/**
 * A quantity to the gram or milliliter, in its own unit: 0.667 kg. Below ten
 * to a tenth, 3.5 g; mg as it is. For a field or a line of text that keeps
 * numbers.
 */
export function toTheGram(quantity: number, unit: string | null): number {
	const base = toBase(quantity, unit);
	if (!isWeighed(unit) || base < 1 || unit?.trim().toLowerCase() === 'mg') return quantity;
	return tidy(base, base < 10 ? 1 : 0) / toBase(1, unit);
}

/** An amount as it reads: the number in words, its value, and the unit it is in. */
export type Reading = { text: string; value: number; unit: string };

/**
 * Grams or milliliters as a cook reads them: whole ones, from a kilo or liter
 * up that with at most `decimals` (`1.3 kg`). Less than one keeps a telling
 * digit, so it never reads 0.
 */
export function readBase(base: number, dimension: Dimension, decimals = 1): Reading {
	const step = 1000 / 10 ** decimals;
	const { quantity, unit } = fromBase(
		base < 1 ? tidy(base, 1) : base < 999.5 ? Math.round(base) : Math.round(base / step) * step,
		dimension
	);
	return { text: formatNumber(quantity), value: quantity, unit };
}

/**
 * How a scaled amount reads. A weight or volume is a round number in the
 * small unit (`667 g`, `67 ml`) and never a fraction, whether the recipe says
 * g or kg; mg, cl and dl keep their unit with at most one decimal. Anything
 * else is a kitchen fraction (`formatQuantity`) in its own unit. A shopping
 * list asks for two `decimals` from a kilo on: 1 kg and 40 g is 1.04 kg to buy.
 */
export function readScaled(quantity: number, unit: string | null, decimals = 1): Reading {
	const kind = dimensionOf(unit);
	const own = unit ?? '';
	if (kind !== 'mass' && kind !== 'volume') {
		const value = roundScaled(quantity, unit);
		return { text: formatQuantity(value, unit), value, unit: own };
	}
	if (/^(mg|cl|dl)$/i.test(own.trim())) {
		const value = tidy(quantity, 1);
		return { text: formatNumber(value), value, unit: own };
	}
	const reading = readBase(toBase(quantity, unit), kind, decimals);
	// "L" stays "L" while the unit does not change.
	return own.trim().toLowerCase() === reading.unit ? { ...reading, unit: own } : reading;
}

/**
 * What an ingredient row shows for `to` servings on a recipe written for
 * `from`. At the baseline the stored value reads as the author typed it
 * (`typedQuantity`), never rounded. Null without a quantity.
 */
export function readFor(
	quantity: number | null,
	unit: string | null,
	from: number,
	to: number
): Reading | null {
	if (quantity === null) return null;
	return from === to
		? { text: typedQuantity(quantity, unit), value: quantity, unit: unit ?? '' }
		: readScaled(scaleQuantity(quantity, from, to), unit);
}
