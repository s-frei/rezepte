import { describe, expect, it } from 'vitest';
import { leftOut, linkedBy, tick, tickEach, type Ticks } from './linked';

const links: Record<string, string[]> = {
	cake: ['dough', 'custard'],
	dough: ['spice'],
	spice: [],
	a: ['b'],
	b: ['a'],
	// A diamond: both sides stand on the base.
	top: ['left', 'right'],
	left: ['base'],
	right: ['base'],
	base: []
};
const of = (...picked: string[]) => leftOut(picked, (id) => links[id] ?? []);

describe('leftOut', () => {
	it('names what a pick links, and what that links in turn, each once', () => {
		expect(of('cake')).toEqual(['dough', 'custard', 'spice']);
		expect(of('cake', 'dough')).toEqual(['custard', 'spice']);
	});

	it('names nothing for a pick that is whole', () => {
		expect(of('spice')).toEqual([]);
		expect(of('cake', 'dough', 'spice', 'custard')).toEqual([]);
	});

	it('names the base of a diamond once', () => {
		expect(of('top')).toEqual(['left', 'right', 'base']);
		expect(of('top', 'left')).toEqual(['right', 'base']);
	});

	it('ends on a circle', () => {
		expect(of('a')).toEqual(['b']);
	});
});

describe('tick', () => {
	/** The ticked rows after each step: `+id` ticks, `-id` unticks. */
	const after = (steps: string, held: string[] = [], start: Ticks = new Map()) =>
		[
			...steps
				.split(' ')
				.reduce(
					(ticks, step) =>
						tick(ticks, step.slice(1), step[0] === '+', (id) =>
							held.includes(id) ? null : (links[id] ?? null)
						),
					start
				)
				.keys()
		].sort();

	it('takes a whole chain along and back', () => {
		expect(after('+cake')).toEqual(['cake', 'dough', 'spice']);
		expect(after('+cake -cake')).toEqual([]);
		// The middle of the chain takes back what only it needed.
		expect(after('+cake -dough')).toEqual(['cake']);
	});

	it('leaves what the user ticked, and what that links', () => {
		expect(after('+dough +cake -cake')).toEqual(['dough', 'spice']);
		expect(after('+spice +cake -cake')).toEqual(['spice']);
	});

	it('keeps the base of a diamond while one side needs it', () => {
		expect(after('+top -left')).toEqual(['base', 'right', 'top']);
		expect(after('+top -left -right')).toEqual(['top']);
		expect(after('+left +right -left')).toEqual(['base', 'right']);
	});

	it('takes back a circle whose rows only need each other', () => {
		expect(after('+a -a')).toEqual([]);
	});

	it('neither ticks nor walks through a row that is not imported now', () => {
		expect(after('+cake', ['dough'])).toEqual(['cake']);
	});

	it('leaves the tick of a row already imported', () => {
		const start: Ticks = new Map([
			['cake', 'own'],
			['dough', 'link']
		]);
		expect(after('-cake', ['dough'], start)).toEqual(['dough']);
	});
});

describe('linkedBy', () => {
	const row = (folder: string, ...links: string[]) => ({
		folder,
		title: folder.toUpperCase(),
		links
	});

	it('names, per folder, the rows that link it, in their order', () => {
		const rows = [row('cake', 'dough', 'custard'), row('dough', 'spice'), row('pie', 'dough')];
		expect([...linkedBy(rows)]).toEqual([
			['dough', ['CAKE', 'PIE']],
			['custard', ['CAKE']],
			['spice', ['DOUGH']]
		]);
	});

	it('names no row for itself, and takes any word as a folder', () => {
		expect(linkedBy([row('a', 'a')]).size).toBe(0);
		expect(linkedBy([row('a', 'constructor')]).get('constructor')).toEqual(['A']);
	});

	it('says what asking row by row said', () => {
		const rows = Array.from({ length: 60 }, (_, i) =>
			row(`r${i}`, `r${(i * 7) % 60}`, `r${(i + 1) % 60}`, `r${i % 5}`)
		).map((r) => ({ ...r, links: [...new Set(r.links)] }));
		const by = linkedBy(rows);
		for (const r of rows)
			expect(by.get(r.folder) ?? []).toEqual(
				rows.filter((o) => o !== r && o.links.includes(r.folder)).map((o) => o.title)
			);
	});

	it('reads each link once', () => {
		let reads = 0;
		const rows = Array.from({ length: 500 }, (_, i) => ({
			folder: `r${i}`,
			title: `R${i}`,
			get links() {
				reads++;
				return ['r0'];
			}
		}));
		linkedBy(rows);
		expect(reads).toBe(500);
	});
});

describe('tickEach', () => {
	it('ticks what turning each on in turn ticks', () => {
		// Every third row cannot be imported, and the links run in circles.
		const all = Array.from({ length: 40 }, (_, i) => `r${i}`);
		const linksOf = (id: string) => {
			const i = Number(id.slice(1));
			return i % 3 === 0 ? null : [`r${(i * 7) % 40}`, `r${(i + 1) % 40}`, 'gone'];
		};
		for (const ids of [all, all.filter((_, i) => i % 4 === 1), ['r5'], []]) {
			let turns: Ticks = new Map();
			for (const id of ids) turns = tick(turns, id, true, linksOf);
			expect(new Map([...tickEach(ids, linksOf)].sort())).toEqual(new Map([...turns].sort()));
		}
	});
});
