import { describe, expect, it } from 'vitest';
import {
	clampServings,
	needParam,
	needText,
	parseServings,
	SERVINGS_MAX,
	SERVINGS_MIN,
	servingsKey,
	servingsParam,
	stepServings
} from './servings';

describe('servingsKey', () => {
	it('prefixes the recipe id', () => {
		expect(servingsKey('0192abcd')).toBe('rezepte-servings:0192abcd');
	});
});

describe('clampServings', () => {
	it('keeps values inside the range', () => {
		expect(clampServings(1)).toBe(1);
		expect(clampServings(4)).toBe(4);
		expect(clampServings(99)).toBe(99);
	});

	it('clamps to the bounds', () => {
		expect(clampServings(0)).toBe(SERVINGS_MIN);
		expect(clampServings(-3)).toBe(SERVINGS_MIN);
		expect(clampServings(100)).toBe(SERVINGS_MAX);
		expect(clampServings(Number.POSITIVE_INFINITY)).toBe(SERVINGS_MAX);
	});

	it('rounds to whole servings and treats NaN as the minimum', () => {
		expect(clampServings(2.6)).toBe(3);
		expect(clampServings(Number.NaN)).toBe(SERVINGS_MIN);
	});
});

describe('stepServings', () => {
	it('steps whole servings and stops at the bounds', () => {
		expect([stepServings(4, 1), stepServings(4, -1)]).toEqual([5, 3]);
		expect([stepServings(1, -1), stepServings(99, 1)]).toEqual([1, 99]);
	});

	it('takes a need above the range down, never up', () => {
		expect([stepServings(144, -1), stepServings(144, 1)]).toEqual([143, 144]);
	});

	it('goes from a fraction to the whole number beside it', () => {
		expect([stepServings(2.5, 1), stepServings(2.5, -1)]).toEqual([3, 2]);
		expect([stepServings(0.333, 1), stepServings(0.333, -1)]).toEqual([1, 0.333]);
		expect([stepServings(0.999, 1), stepServings(2.001, -1)]).toEqual([2, 1]);
	});
});

describe('parseServings', () => {
	it('parses a stored whole number inside the range', () => {
		expect(parseServings('6')).toBe(6);
		expect(parseServings('99')).toBe(99);
	});

	it('returns null for anything else', () => {
		expect(parseServings(null)).toBeNull();
		expect(parseServings('')).toBeNull();
		expect(parseServings('abc')).toBeNull();
		expect(parseServings('0')).toBeNull();
		expect(parseServings('100')).toBeNull();
		expect(parseServings('2.5')).toBeNull();
	});
});

describe('servingsParam', () => {
	it('clamps a whole number into the range', () => {
		expect(servingsParam('6')).toBe(6);
		expect(servingsParam('0')).toBe(SERVINGS_MIN);
		expect(servingsParam('120')).toBe(SERVINGS_MAX);
	});

	it('ignores anything else', () => {
		expect(servingsParam(null)).toBeNull();
		expect(servingsParam('')).toBeNull();
		expect(servingsParam('-2')).toBeNull();
		expect(servingsParam('vier')).toBeNull();
		expect(servingsParam('2.5')).toBeNull();
	});
});

describe('needParam', () => {
	it('reads what needText wrote, close enough that no gram is lost', () => {
		const need = needParam(needText(4 / 3))!;
		expect(Math.round((3000 * need) / 4)).toBe(1000);
		expect([needText(2), needText(1.5), needParam('144')]).toEqual(['2', '1.5', 144]);
	});

	it.each([null, '', '0', '-1', 'x', '100001'])('is no need: %s', (raw) => {
		expect(needParam(raw)).toBeNull();
	});
});
