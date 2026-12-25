import { describe, expect, it } from 'vitest';
import { cssEase, cssMs } from './ease';

describe('cssEase', () => {
	it('follows the curve and keeps its ends', () => {
		const glide = cssEase('cubic-bezier(0.4, 0, 0.2, 1)');
		expect(glide(0)).toBeCloseTo(0, 4);
		expect(glide(1)).toBeCloseTo(1, 4);
		// The standard curve is past 3/4 of the way at half the time.
		expect(glide(0.5)).toBeGreaterThan(0.75);
		expect(glide(0.5)).toBeLessThan(0.85);
	});

	it('reads anything else as linear', () => {
		expect(cssEase('ease')(0.3)).toBe(0.3);
	});
});

describe('cssMs', () => {
	it('reads milliseconds and the seconds a build shortens them to', () => {
		expect(cssMs('240ms')).toBe(240);
		expect(cssMs(' .24s')).toBeCloseTo(240);
		expect(cssMs('0s')).toBe(0);
		expect(cssMs('')).toBe(0);
	});
});
