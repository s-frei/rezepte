import { expect, test } from 'bun:test';
import { problems, type Manifest } from './manifest';
import { DARK, render } from './shell';
import { tokensCss } from './tokens';

const manifest: Manifest = {
	issue: 12,
	title: 'Link a recipe <from> a line',
	rounds: [
		{ changes: ['First round'] },
		{ changes: ['1C added'] }
	],
	mockups: [
		{
			title: 'Unfolded line',
			variants: [
				{ letter: 'A', name: 'Indented', state: 'chosen', reason: 'Reads in order', screens: [{ phone: { light: 'a.png' } }] },
				{ letter: 'B', name: 'As a card', state: 'dropped', reason: 'Too heavy on a phone', screens: [{}] },
				{ letter: 'C', name: 'Sheet', round: 2, screens: [{ html: 'c.html' }] }
			]
		},
		{ title: 'Share page', variants: [{ letter: 'A', name: 'Only one', screens: [{}] }] }
	]
};

test('a sound manifest has no problems; a broken one names each', () => {
	expect(problems(manifest)).toEqual([]);
	const broken = structuredClone(manifest);
	broken.mockups[0].variants[1].reason = '';
	broken.mockups[0].variants[2].letter = 'A';
	broken.mockups[0].variants[2].round = 3;
	broken.mockups[1].variants[0].screens = [{ html: 'x.html', phone: { light: 'x.png' } }];
	expect(problems(broken)).toEqual([
		'mockups[0].variants[1].reason (a dropped variant says why in one sentence): missing or not text',
		'mockups[0].variants[2].letter: A is used twice; a letter is never given out again',
		'mockups[0].variants[2].round: the number of the round that last changed it, 1 to 2',
		'mockups[1].variants[0].screens[0]: either html or pictures, not both'
	]);
});

test('wrong types are named instead of crashing the shell', () => {
	expect(problems(null)).toEqual(['the file must hold one object']);
	const odd: any = structuredClone(manifest);
	odd.rounds = [{}, { changes: ['x'] }];
	odd.mockups[0].decide = 'one thing';
	odd.mockups[0].variants[0].screens = [{ phone: 'a.png' }, null];
	odd.mockups[1].variants[0].state = 'dropped';
	odd.mockups[1].variants[0].reason = 'No longer needed';
	expect(problems(odd)).toEqual([
		'rounds[0].changes: a list of sentences',
		'mockups[0].decide: a list of sentences',
		'mockups[0].variants[0].screens[0].phone: must be { "light": "file", "dark": "file" }',
		'mockups[0].variants[0].screens[1]: must be an object',
		'mockups[1]: every variant is dropped; a mockup keeps at least one'
	]);
});

test('the shell shows every variant as a tab, dropped ones marked, and carries no script', () => {
	const html = render(manifest, {
		look: '',
		built: 'develop abc',
		resolve: (s, device, theme) => (s.phone?.[theme] && device === 'phone' ? { kind: 'image', src: 'data:x' } : { kind: 'missing' })
	});
	expect(html).not.toContain('<script');
	expect(html).toContain('Link a recipe &lt;from&gt; a line');
	expect(html).toContain('id="v1A" checked'); // the chosen one opens
	expect(html).toContain('id="v1C"');
	expect(html).toContain('<label class="was"><input type="radio" name="v1" id="v1B">'); // dropped: a tab of its own
	expect(html).toContain('<p class="why"><b>Dropped</b>Too heavy on a phone</p>');
	expect(html).toContain('1 of 2 settled');
	expect(html).toContain('<figcaption>Phone · 360 px</figcaption>'); // no date in the shell
	expect(html).toContain('<span data-r="A">1A</span>');
	expect(html).toContain('<span data-r="A">2</span>'); // a single variant goes by its number
	expect(html).toContain('nav-item settled');
	expect(html).toContain('<p class="why won"><b>Chosen</b>Reads in order</p>');
	expect(html).toContain('id="m2" checked'); // mockup 1 is settled: the page opens on the next open one
	expect(html).toContain('<label class="card" for="m1">'); // the overview opens a mockup without script
	expect(html.match(/<em class="new">New<\/em>/g)).toHaveLength(2); // 1C: its tab and its overview row
	expect(html.match(/<img /g)).toHaveLength(2); // the frame and the overview thumbnail
	expect(html).toContain(`.thumb .d-dark,${DARK} .thumb .d-light{display:none}`); // one thumbnail, the theme's
	expect(html).toContain(`${DARK} .thumb .d-dark{display:block}`);
});

test('tokens come from the @theme block, dark ones from the dark block', () => {
	const css = tokensCss(
		`@theme {\n\t--color-*: initial;\n\t/* note; with a semicolon */\n\t--color-text: #2b2118;\n\t--scrim-hold: 58%;\n\t--shadow-card:\n\t\t0 1px 2px red,\n\t\t0 8px 24px blue;\n}\n:root[data-theme='dark'] {\n\t--color-text: #f3ebe0;\n}`,
		DARK
	);
	expect(css).toBe(`:root{--color-text:#2b2118;--shadow-card:0 1px 2px red, 0 8px 24px blue}\n${DARK}{--color-text:#f3ebe0}`);
});
