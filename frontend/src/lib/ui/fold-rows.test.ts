import { describe, expect, it } from 'vitest';
import { foldRows } from './fold-rows.js';

describe('foldRows', () => {
	it('leaves nothing out when two lines hold everything', () => {
		expect(foldRows([100, 100, 100, 100], 210, 80, 10)).toEqual([]);
	});

	it('fills the second line past an item too wide beside the toggle', () => {
		// Line one: 0, 1. Line two room: 300 - 90 - 10 = 200: 2 (170) fits,
		// 3 (150) does not, 4 (20) does, 5 (40) does not.
		expect(foldRows([140, 140, 170, 150, 20, 40], 300, 90, 10)).toEqual([3, 5]);
	});

	it('skips a first item too wide and takes the narrow ones after it', () => {
		expect(foldRows([140, 140, 250, 60, 60, 200], 300, 90, 10)).toEqual([2, 5]);
	});

	it('lets a narrow item up onto the first line past one it leaves out', () => {
		// Shown items flow as a wrapping row does: with 1 (140) left out, 2
		// (82) stands on line one beside 0, so line two starts at 3.
		expect(foldRows([150, 140, 82, 60, 70, 70], 266, 120, 8)).toEqual([1, 5]);
	});
});
