import { expect, it } from 'vitest';
import { SOFT_BREAKS } from './title-cut.js';

it.each([
	// Broke inside "schn", "schm" and "kn", or a letter too late.
	'geschnet-zeltem',
	'Zwie-bel-schmalz-brot',
	'Zucker-schnecken',
	'Weih-nachts-plätz-chen',
	'Donau-dampf-schiff-fahrt',
	'Semmel-knödel',
	'Zwie-bel-ku-chen',
	'Zucker-rübe',
	// "sch" ends a word here, and "s" before "-chen".
	'Fleisch-markt',
	'Back-fisch-nu-deln',
	'Kirsch-mar-me-lade',
	'Blumen-kohl-röschen',
	// English words, no worse than before.
	'straw-berry',
	'butter-milk',
	'marsh-mallow',
	'pumper-nickel',
	'pepper-corns',
	'ginger-bread',
	'arti-chokes',
	// No rule knows where "Wochen" ends.
	'Hütten-wo-che-nende'
])('a word too wide for its line can break as %s', (word) => {
	expect(word.replaceAll('-', '').replace(SOFT_BREAKS, '-')).toBe(word);
});
