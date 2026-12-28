import { expect, test } from 'bun:test';
import { slow } from './slow-tests';

test('names the tests over 40 % of their budget, the nearest to it first', () => {
	const at = (title: string, ms: number, budget = 30_000) => ({ title, ms, budget });
	expect(
		slow([at('quick', 12_000), at('slow', 12_100), at('late', 29_000), at('ocr', 30_000, 90_000)])
	).toEqual(['29.0s of 30s  late', '12.1s of 30s  slow']);
});
