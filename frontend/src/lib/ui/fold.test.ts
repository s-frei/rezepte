import { describe, expect, it } from 'vitest';
import { overflows } from './fold.js';

describe('overflows', () => {
	it('folds a text that hides two lines or more', () => {
		expect(overflows(144, 24, 4)).toBe(true);
	});

	it('leaves a text one line longer, give or take a rounded pixel', () => {
		expect(overflows(121, 24, 4)).toBe(false);
	});

	it('counts a fractional line height whole', () => {
		expect(overflows(123, 24.5, 4)).toBe(false);
	});
});
