import { describe, expect, it } from 'vitest';
import {
	clampServings,
	parseServings,
	SERVINGS_MAX,
	SERVINGS_MIN,
	servingsKey,
	servingsParam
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

describe('parseServings', () => {
	it('parses a stored number inside the range, whole or a part', () => {
		expect(parseServings('2.5')).toBe(2.5);
		expect(parseServings('0.333')).toBe(0.333);
		expect(parseServings('6')).toBe(6);
		expect(parseServings('99')).toBe(99);
	});

	it('returns null for anything else', () => {
		expect(parseServings(null)).toBeNull();
		expect(parseServings('')).toBeNull();
		expect(parseServings('abc')).toBeNull();
		expect(parseServings('0')).toBeNull();
		expect(parseServings('100')).toBeNull();
		expect(parseServings('99.5')).toBeNull();
		expect(parseServings('0.3333')).toBeNull();
	});
});

describe('servingsParam', () => {
	it('clamps a whole number into the range', () => {
		expect(servingsParam('6')).toBe(6);
		expect(servingsParam('0')).toBe(SERVINGS_MIN);
		expect(servingsParam('120')).toBe(SERVINGS_MAX);
	});

	it('keeps a part of a serving', () => {
		expect([servingsParam('2.5'), servingsParam('0.333')]).toEqual([2.5, 0.333]);
		expect(servingsParam('120.5')).toBe(SERVINGS_MAX);
	});

	it('ignores anything else', () => {
		expect(servingsParam(null)).toBeNull();
		expect(servingsParam('')).toBeNull();
		expect(servingsParam('-2')).toBeNull();
		expect(servingsParam('vier')).toBeNull();
	});
});
