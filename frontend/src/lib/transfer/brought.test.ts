import { beforeEach, describe, expect, it, vi } from 'vitest';

const data = new Map<string, string>();
let written = 0;
vi.mock('#lib/storage.js', () => ({
	load: (k: string) => data.get(k) ?? null,
	save: (k: string, v: string | null) => {
		if (v === null) return void data.delete(k);
		written += v.length;
		data.set(k, v);
	}
}));
const { broughtBy, fileMark, remember } = await import('./brought');

beforeEach(() => {
	data.clear();
	written = 0;
});

describe('brought', () => {
	it('knows the last file again, and no other', () => {
		remember('a', 'dough', '1');
		remember('a', 'cake', '2');
		expect(broughtBy('a')).toEqual(
			new Map([
				['dough', '1'],
				['cake', '2']
			])
		);
		expect(broughtBy('b')).toEqual(new Map());
		remember('b', 'soup', '3');
		expect(broughtBy('a')).toEqual(new Map());
		expect(broughtBy('b')).toEqual(new Map([['soup', '3']]));
		// The first file's notes are gone, not left behind.
		expect(data.size).toBe(2);
	});

	it('takes any word as a folder, and the later recipe for one noted twice', () => {
		remember('a', 'constructor', '1');
		remember('a', 'a\n"b', '2');
		remember('a', 'constructor', '3');
		expect(broughtBy('a')).toEqual(
			new Map([
				['constructor', '3'],
				['a\n"b', '2']
			])
		);
	});

	it('knows nothing from an entry it did not write', () => {
		for (const raw of ['no json', '3', '{"mark":"a","recipes":[["dough","1"]]}']) {
			data.set('rezepte-import', raw);
			expect(broughtBy('a')).toEqual(new Map());
		}
		data.set('rezepte-import', '{"mark":"a","count":2}');
		data.set('rezepte-import-1', 'no json');
		expect(broughtBy('a')).toEqual(new Map());
	});

	it('writes as much for the last recipe of an import as for the first', () => {
		const sizes: number[] = [];
		for (let i = 0; i < 500; i++) {
			const before = written;
			remember('a', `folder-${1000 + i}`, `id-${1000 + i}`);
			sizes.push(written - before);
		}
		// But for the digits of its number.
		expect(sizes[499]).toBeLessThan(sizes[0] + 8);
		expect(broughtBy('a').size).toBe(500);
	});

	it('tells files apart by their bytes', () => {
		const one = new Uint8Array([1, 2, 3]);
		expect(fileMark(one)).toBe(fileMark(new Uint8Array([1, 2, 3])));
		expect(fileMark(one)).not.toBe(fileMark(new Uint8Array([0, 1, 2, 3])));
		expect(fileMark(one)).not.toBe(fileMark(new Uint8Array([1, 2, 4])));
	});
});
