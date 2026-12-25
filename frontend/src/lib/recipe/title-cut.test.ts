import { describe, expect, it } from 'vitest';
import { softenWords } from './title-cut';

describe('softenWords', () => {
	/** The text with its soft hyphens to be seen. */
	const soften = (text: string, room = 12) =>
		softenWords(text, (word) => word.length > room).replaceAll('\u00AD', '|');

	it('hyphenates only the words that are too wide', () => {
		expect(soften('Omas  Kartoffelsuppe,Rindersuppe\nmit Speck')).toBe(
			'Omas  Kartof|fel|suppe,Rindersuppe\nmit Speck'
		);
	});

	it('takes a "$" as text', () => {
		expect(soften('Kosten$&Nutzenrechnungen $$')).toBe('Kosten$&Nutzen|rech|nungen $$');
	});

	it('hyphenates a word that another too wide one begins', () => {
		const [short, long] = ['Donaudampfschifffahrt', 'Donaudampfschifffahrtskapitän'];
		expect(soften(`${short} ${long}`)).toBe(`${soften(short)} ${soften(long)}`);
		expect(soften(long).split('|').length).toBeGreaterThan(soften(short).split('|').length);
	});

	it.each([
		'https://kuechengeheimnisse/kartoffelsuppe',
		'www.kuechengeheimnisse.example/kartoffelsuppe',
		'(kuechengeheimnisse.example)',
		'kuechengeheimnisse@kartoffelsuppe'
	])('leaves the address %s whole', (address) => {
		expect(soften(`${address} Kartoffelsuppe`)).toBe(`${address} Kartof|fel|suppe`);
	});
});
