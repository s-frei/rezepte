import { describe, expect, it } from 'vitest';
import { coverMotifs, namedMotif } from './motif';

const named = (title: string, tags: string[] = []) => namedMotif({ title, tags });

describe('namedMotif', () => {
	it('reads a compound title by its last part', () => {
		expect(named('Linseneintopf')).toBe('bowl');
		expect(named('Kürbissuppe')).toBe('bowl');
		expect(named('Bananenbrot')).toBe('bread');
		expect(named('Pfefferminztee')).toBe('cup');
		expect(named('Schokokuchen')).toBe('coupe');
		expect(named('Lentil soup')).toBe('bowl');
		expect(named('Brotsalat')).toBe('salad');
		expect(named('Kartoffelsalat')).toBe('salad');
		expect(named('Bandnudeln mit Pilzen')).toBe('pasta');
		expect(named('Spaghetti Carbonara')).toBe('pasta');
		expect(named('Nudelsuppe')).toBe('bowl');
	});

	it('does not match inside or at the start of a word', () => {
		expect(named('Steak mit Kräuterbutter')).toBeNull();
		expect(named('Suppengrün')).toBeNull();
	});

	it('takes inflected words and puts pancakes before cakes', () => {
		expect(named('Tees', [])).toBe('cup');
		expect(named('Pfannkuchen')).toBe('pan');
		expect(named('Pancakes')).toBe('pan');
	});

	it('lets the title decide before the tags', () => {
		expect(named('Bananenbrot', ['süß', 'backen'])).toBe('bread');
		expect(named('Rumpsteak', ['fleisch'])).toBeNull();
		expect(named('Grießbrei', ['getränke'])).toBe('cup');
	});
});

describe('coverMotifs', () => {
	const text = (id: string, title = 'Gericht') => ({ id, title, tags: [], coverImageId: null });

	it('gives neutral neighbors different motifs, skipping photo cards', () => {
		const cards = [
			text('a'),
			{ ...text('p'), coverImageId: 'img' },
			text('b'),
			text('c'),
			text('d')
		];
		const motifs = coverMotifs(cards);
		expect(motifs.has('p')).toBe(false);
		const run = ['a', 'b', 'c', 'd'].map((id) => motifs.get(id));
		expect(new Set(run).size).toBe(4);
	});

	it('reads a card it has seen no second time when more arrive', () => {
		let reads = 0;
		const counted = (id: string, title: string) => ({
			...text(id),
			get title() {
				reads++;
				return title;
			}
		});
		const first = Array.from({ length: 24 }, (_, i) => counted(`r${i}`, i % 2 ? 'Tee' : 'Gericht'));
		const before = coverMotifs(first);
		expect(reads).toBe(24);
		const after = coverMotifs([...first, counted('new', 'Brot')]);
		expect(reads).toBe(25);
		expect([...after].slice(0, 24)).toEqual([...before]);
		expect(after.get('new')).toBe('bread');
	});

	it('keeps a named motif even next to the same one', () => {
		const motifs = coverMotifs([text('a', 'Tee'), text('b', 'Kaffee')]);
		expect([motifs.get('a'), motifs.get('b')]).toEqual(['cup', 'cup']);
	});

	it('never changes an earlier card when more arrive', () => {
		const first = [text('a'), text('b')];
		const more = coverMotifs([...first, text('c')]);
		const before = coverMotifs(first);
		expect([more.get('a'), more.get('b')]).toEqual([before.get('a'), before.get('b')]);
	});
});
