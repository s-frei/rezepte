import { beforeEach, describe, expect, it, vi } from 'vitest';

let locale: 'en' | 'de' = 'en';
vi.mock('#lib/paraglide/runtime.js', () => ({
	getLocale: () => locale,
	experimentalStaticLocale: undefined
}));

const {
	formatDate,
	formatDay,
	formatFactor,
	formatMinutes,
	formatQuantity,
	formatServings,
	formatTime,
	servingsUnit
} = await import('./format');

// Every test starts in English; a test that needs German sets `locale = 'de'`
// itself. Without this reset, a locale left over from an earlier test would
// leak into the next one, since `locale` is shared module state for the
// whole file.
beforeEach(() => {
	locale = 'en';
});

describe('formatQuantity', () => {
	it('renders null as an empty string', () => {
		expect(formatQuantity(null, 'g')).toBe('');
		expect(formatQuantity(null, null)).toBe('');
	});

	it.each(['g', null])('renders whole numbers plain (%s)', (unit) => {
		expect(formatQuantity(0, unit)).toBe('0');
		expect(formatQuantity(2, unit)).toBe('2');
		expect(formatQuantity(500, unit)).toBe('500');
	});

	it.each([
		[0.5, '½'],
		[1.5, '1\u00a0½'],
		[0.25, '¼'],
		[2.25, '2\u00a0¼'],
		[0.75, '¾'],
		[0.33, '⅓'],
		[1.33, '1\u00a0⅓'],
		[0.67, '⅔'],
		[4 + 2 / 3, '4\u00a0⅔'],
		[-1.5, '-1\u00a0½']
	])('renders %f as %s in any unit and language', (quantity, expected) => {
		for (const unit of ['kg', 'TL', null]) {
			for (locale of ['en', 'de'] as const) {
				expect(formatQuantity(quantity, unit)).toBe(expected);
			}
		}
	});

	it.each([
		[1.1, '1.1', '1,1'],
		[0.4, '0.4', '0,4'],
		[0.2, '0.2', '0,2'],
		[0.03, '0.03', '0,03'],
		[0.004, '0.004', '0,004'],
		[0.0025, '0.0025', '0,0025'],
		[0.00333, '0.0033', '0,0033'],
		[1250.5, '1250\u00a0½', '1250\u00a0½'],
		[1250.4, '1250.4', '1250,4'],
		[0.125, '0.13', '0,13'],
		[1.456, '1.46', '1,46'],
		[1.999, '2', '2'],
		[-1.1, '-1.1', '-1,1']
	])('keeps the number of a weight or volume: %f', (quantity, en, de) => {
		for (const unit of ['g', 'kg', 'mg', 'ml', 'cl', 'dl', 'l', 'L', ' Kg ']) {
			locale = 'en';
			expect(formatQuantity(quantity, unit)).toBe(en);
			locale = 'de';
			expect(formatQuantity(quantity, unit)).toBe(de);
		}
	});

	// Either side of each middle between two neighbors, and the middle itself,
	// which goes to the simpler one.
	it.each([
		[0.001, '⅛'],
		[0.0625, '⅛'],
		[0.1, '⅛'],
		[0.18, '⅛'],
		[3 / 16, '¼'],
		[0.2, '¼'],
		[0.29, '¼'],
		[7 / 24, '⅓'],
		[0.3, '⅓'],
		[0.41, '⅓'],
		[5 / 12, '½'],
		[0.42, '½'],
		[0.58, '½'],
		[7 / 12, '½'],
		[0.59, '⅔'],
		[0.6, '⅔'],
		[0.7, '⅔'],
		[17 / 24, '⅔'],
		[0.71, '¾'],
		[0.87, '¾'],
		[0.875, '1'],
		[0.9, '1'],
		[0.999, '1'],
		[1.05, '1'],
		[1.0625, '1'],
		[1.07, '1\u00a0⅛'],
		[1.45, '1\u00a0½'],
		[1.9, '2'],
		[9.95, '10'],
		[-0.2, '-¼'],
		[-1.9, '-2']
	])('reads anything else as the nearest kitchen fraction: %f is %s', (quantity, expected) => {
		for (const unit of [null, '', 'TL', 'tsp', 'Prise', 'Stück', 'Bund']) {
			for (locale of ['en', 'de'] as const) {
				expect(formatQuantity(quantity, unit)).toBe(expected);
			}
		}
	});
});

describe('formatMinutes', () => {
	it('renders null as an empty string', () => {
		expect(formatMinutes(null)).toBe('');
	});

	it('renders under an hour as minutes', () => {
		expect(formatMinutes(0)).toBe('0 min');
		expect(formatMinutes(30)).toBe('30 min');
		expect(formatMinutes(59)).toBe('59 min');
	});

	it('renders exactly one hour without a minutes part', () => {
		expect(formatMinutes(60)).toBe('1 hr');
	});

	it('renders an hour with a remainder', () => {
		expect(formatMinutes(90)).toBe('1 hr 30 min');
	});

	it('renders multiple hours without a remainder', () => {
		expect(formatMinutes(120)).toBe('2 hr');
	});

	it('renders multiple hours with a remainder', () => {
		expect(formatMinutes(125)).toBe('2 hr 5 min');
	});

	it('writes hours and minutes as a clock when compact', () => {
		expect(formatMinutes(150, true)).toBe('2:30 hr');
		expect(formatMinutes(125, true)).toBe('2:05 hr');
		expect(formatMinutes(120, true)).toBe('2 hr');
		expect(formatMinutes(30, true)).toBe('30 min');
		locale = 'de';
		expect(formatMinutes(1460, true)).toBe('24:20 Std');
	});
});

describe('formatFactor', () => {
	it.each([
		[4, 6, '1.5'],
		[4, 8, '2'],
		[4, 2, '0.5'],
		[4, 5, '1.25'],
		[3, 7, '2.33'],
		[4, 4, '1']
	])('renders %d → %d servings as ×%s in English', (from, to, expected) => {
		expect(formatFactor(from, to)).toBe(expected);
	});

	it.each([
		[4, 6, '1,5'],
		[4, 8, '2'],
		[4, 2, '0,5'],
		[4, 5, '1,25'],
		[3, 7, '2,33'],
		[4, 4, '1']
	])('renders %d → %d servings as ×%s in German', (from, to, expected) => {
		locale = 'de';
		expect(formatFactor(from, to)).toBe(expected);
	});
});

describe('servingsUnit and formatServings', () => {
	it('uses the singular for exactly one', () => {
		expect(servingsUnit(1)).toBe('serving');
		// By what reads there: "1 serving" for 1.04, "1 ⅛ servings" for 1.1.
		expect(servingsUnit(1.04)).toBe('serving');
		expect(servingsUnit(1.1)).toBe('servings');
		expect(servingsUnit(0.045)).toBe('serving');
		expect(formatServings(1)).toBe('1 serving');
	});

	it('uses the plural otherwise', () => {
		expect(servingsUnit(4)).toBe('servings');
		expect(formatServings(4)).toBe('4 servings');
		expect(formatServings(0)).toBe('0 servings');
	});
});

describe('formatDate', () => {
	it('renders an English long date', () => {
		expect(formatDate('2026-03-03T09:15:00Z')).toBe('March 3, 2026');
		expect(formatDate('2026-09-12T07:45:00Z')).toBe('September 12, 2026');
	});

	it('renders a German long date', () => {
		locale = 'de';
		expect(formatDate('2026-03-03T09:15:00Z')).toBe('3. März 2026');
		expect(formatDate('2026-09-12T07:45:00Z')).toBe('12. September 2026');
	});

	it('renders an unusable value as an empty string', () => {
		expect(formatDate('')).toBe('');
		expect(formatDate('not a date')).toBe('');
	});
});

describe('formatDay', () => {
	// Local noon, so the day is the same in every time zone the test runs in.
	const sunday = new Date(2026, 8, 27, 12);

	it('names an English day with its weekday', () => {
		expect(formatDay(sunday)).toBe('Sunday, September 27');
	});

	it('names a German day with its weekday', () => {
		locale = 'de';
		expect(formatDay(sunday)).toBe('Sonntag, 27. September');
	});

	it('leaves the weekday out when asked to', () => {
		expect(formatDay(sunday, { weekday: false })).toBe('September 27');
		locale = 'de';
		expect(formatDay(sunday, { weekday: false })).toBe('27. September');
	});
});

describe('formatTime', () => {
	it('writes the time of day, with one formatter per locale however often it is asked', () => {
		const built = vi.spyOn(Intl, 'DateTimeFormat');
		const at = new Date('2026-10-03T19:42:00');
		const times = Array.from({ length: 60 }, () => formatTime(at));
		locale = 'de';
		times.push(formatTime(at), formatTime(at.getTime()));
		const formatters = built.mock.calls.length;
		built.mockRestore();
		expect(formatters).toBeLessThanOrEqual(2);
		expect(new Set(times.slice(0, 60))).toEqual(new Set(['07:42 PM']));
		expect(times.slice(60)).toEqual(['19:42', '19:42']);
	});
});
