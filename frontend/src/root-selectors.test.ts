import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Every stylesheet as written: each component, and app.css from the disk,
// since Vitest hands a test an empty text for a stylesheet.
const sources = {
	...import.meta.glob<string>('/src/**/*.svelte', {
		query: '?raw',
		import: 'default',
		eager: true
	}),
	css: readFileSync(new URL('./app.css', import.meta.url), 'utf8')
};
/** Without its comments, which name what they forbid. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|^\s*\/\/.*$/gm, '');
const found = (selector: RegExp) =>
	Object.values(sources).flatMap((text) => code(text).match(selector) ?? []);

// A selector on the root that the browser must ask again for the whole
// document: 500 titles measured under one took 45 s to open on a phone.
describe('selectors on the root', () => {
	// Chromium matches it anew after every element inserted anywhere. A
	// component marks the root instead, as `EditorBar` does (`data-under-bar`).
	it('never ask what the document has', () => {
		expect(found(/(?:html|body|:root)[^\s{,>+~]*:has\(/g)).toEqual([]);
	});

	// A change to the attribute restyles every element, so it changes only
	// where that is the point: a new theme, a page left through a dialog.
	it('reach for every element in two places only', () => {
		expect(found(/(?:html|body|:root)\[[^\]]*\]\s+\*/g).sort()).toEqual([
			'html[data-page-covered] *',
			'html[data-theme-transition] *'
		]);
	});
});
