import { describe, expect, it, vi } from 'vitest';
import { strToU8, unzipSync, zipSync, type UnzipOptions } from 'fflate';
import {
	linkedFirst,
	packClosing,
	packFolder,
	readCollections,
	readExport,
	readPicture,
	twinsOf
} from './zip';

// Records every entry the code under test lets fflate inflate.
const inflated: string[] = [];
vi.mock('fflate', async (importOriginal) => {
	const real = await importOriginal<typeof import('fflate')>();
	return {
		...real,
		unzipSync: (data: Uint8Array, opts?: UnzipOptions) =>
			real.unzipSync(data, {
				filter: (f) => {
					const keep = opts?.filter ? opts.filter(f) : true;
					if (keep) inflated.push(f.name);
					return keep;
				}
			})
	};
});

const recipe = (over: Record<string, unknown> = {}) =>
	strToU8(
		JSON.stringify({
			format: 'rezepte.recipe',
			version: 1,
			title: 'Focaccia',
			tags: ['bread'],
			images: ['1.jpg', '2.jpg'],
			cover: '2.jpg',
			...over
		})
	);

describe('readExport', () => {
	it('reads one row per folder, with the cover bytes', () => {
		const zip = zipSync({
			'focaccia/recipe.json': recipe(),
			'focaccia/1.jpg': new Uint8Array([1]),
			'focaccia/2.jpg': new Uint8Array([2]),
			'__MACOSX/focaccia/._1.jpg': new Uint8Array([9])
		});
		const rows = readExport(zip);
		expect(rows).toEqual([
			{
				folder: 'focaccia',
				title: 'Focaccia',
				tags: ['bread'],
				imageCount: 2,
				cover: new Uint8Array([2]),
				links: [],
				error: null
			}
		]);
	});

	it('lists the folders a recipe links, each once', () => {
		const line = (linkedRecipeId?: unknown) => ({ name: 'x', linkedRecipeId });
		const zip = zipSync({
			'tarte/recipe.json': recipe({
				ingredientGroups: [
					{ ingredients: [line('dough'), line(), line(null), line(3)] },
					{ ingredients: [line('custard'), line('dough')] }
				]
			}),
			'odd/recipe.json': recipe({
				ingredientGroups: [null, { ingredients: 'x' }, { ingredients: [null] }]
			})
		});
		expect(readExport(zip).map((r) => r.links)).toEqual([['dough', 'custard'], []]);
	});

	it('marks a newer version and an unknown format as not importable', () => {
		const zip = zipSync({
			'a/recipe.json': recipe({ version: 2 }),
			'b/recipe.json': recipe({ format: 'other' })
		});
		const rows = readExport(zip);
		expect(rows.map((r) => r.error)).toEqual(['newer-version', 'unknown-format']);
	});

	it('marks a missing, non-number or zero version as unsupported', () => {
		const zip = zipSync({
			'a/recipe.json': recipe({ version: undefined }),
			'b/recipe.json': recipe({ version: '1' }),
			'c/recipe.json': recipe({ version: 0 })
		});
		const rows = readExport(zip);
		expect(rows.map((r) => r.error)).toEqual([
			'unsupported-version',
			'unsupported-version',
			'unsupported-version'
		]);
	});

	it('inflates only recipe.json and the cover, and returns no other photo', () => {
		const zip = zipSync({
			'focaccia/recipe.json': recipe(),
			'focaccia/1.jpg': new Uint8Array([1]),
			'focaccia/2.jpg': new Uint8Array([2])
		});
		inflated.length = 0;
		const rows = readExport(zip);
		expect(inflated.sort()).toEqual(['focaccia/2.jpg', 'focaccia/recipe.json']);
		expect(Array.isArray(rows)).toBe(true);
		expect(Object.keys(rows[0]).sort()).toEqual([
			'cover',
			'error',
			'folder',
			'imageCount',
			'links',
			'tags',
			'title'
		]);
		expect(rows[0].cover).toEqual(new Uint8Array([2]));
	});

	it('marks a recipe.json that is not an object as unreadable', () => {
		const zip = zipSync({
			'a/recipe.json': strToU8('null'),
			'b/recipe.json': strToU8('3'),
			'c/recipe.json': strToU8('{')
		});
		const rows = readExport(zip);
		expect(rows.map((r) => r.error)).toEqual(['unreadable', 'unreadable', 'unreadable']);
	});

	it('throws on a file that is not a zip', () => {
		expect(() => readExport(new Uint8Array([1, 2, 3]))).toThrow();
	});
});

describe('packFolder', () => {
	it('keeps only the folder, uncompressed', () => {
		const zip = zipSync({
			'a/recipe.json': recipe(),
			'a/1.jpg': new Uint8Array([1]),
			'ab/recipe.json': recipe(),
			'b/recipe.json': recipe()
		});
		const out = unzipSync(packFolder(zip, 'a'));
		expect(Object.keys(out).sort()).toEqual(['a/1.jpg', 'a/recipe.json']);
	});
});

describe('linkedFirst', () => {
	const order = (links: Record<string, string[]>) =>
		linkedFirst(Object.entries(links).map(([folder, to]) => ({ folder, links: to }))).map(
			(r) => r.folder
		);

	it('puts a linked recipe before the ones that link it, through a chain', () => {
		expect(order({ a: [], tarte: ['dough'], b: [], dough: ['spice'], spice: [] })).toEqual([
			'a',
			'spice',
			'dough',
			'tarte',
			'b'
		]);
	});

	it('leaves out folders that are not in the list and ends on a circle', () => {
		expect(order({ a: ['b', 'gone'], b: ['a'], c: ['c'] })).toEqual(['b', 'a', 'c']);
	});
});

const collections = (value: unknown) => strToU8(JSON.stringify(value));

const head = { format: 'rezepte.collections', version: 1 };
const listed = (zip: Uint8Array) => readCollections(zip).collections;

describe('readCollections', () => {
	it('reads titles and folders of collections.json', () => {
		const zip = zipSync({
			'a/recipe.json': recipe(),
			'collections.json': collections({
				format: 'rezepte.collections',
				version: 1,
				collections: [
					{ slug: 'k', title: 'K', description: '', recipes: ['b', 'a'] },
					{ slug: 'l', title: 'L', description: '', recipes: ['a'] }
				]
			})
		});
		expect(listed(zip)).toEqual([
			{ slug: 'k', title: 'K', folders: ['b', 'a'] },
			{ slug: 'l', title: 'L', folders: ['a'] }
		]);
	});

	it('says when collections.json cannot be read as a whole, and nothing when it is missing', () => {
		const error = (value: Uint8Array) =>
			readCollections(zipSync({ 'collections.json': value })).error;
		expect(readCollections(zipSync({ 'a/recipe.json': recipe() }))).toEqual({
			collections: [],
			error: null
		});
		expect(error(strToU8('not json'))).toBe('unreadable');
		expect(error(collections(null))).toBe('unreadable');
		expect(error(collections({ ...head, collections: 5 }))).toBe('unreadable');
		expect(error(collections({ ...head, version: 2, collections: [] }))).toBe('newer-version');
		expect(error(collections({ ...head, format: 'x', collections: [] }))).toBe('unknown-format');
	});

	it('skips an entry that is no collection', () => {
		const skipped = zipSync({
			'collections.json': collections({
				...head,
				collections: [{ slug: 'x', recipes: ['a'] }, null, { slug: 'k', title: 'K', recipes: [] }]
			})
		});
		expect(listed(skipped)).toEqual([{ slug: 'k', title: 'K', folders: [] }]);
	});

	/** `zip` with the compression method of its collections.json replaced. */
	const unknownMethod = (zip: Uint8Array) => {
		const out = Buffer.from(zip);
		// The entry's record in the central directory: its name starts 46
		// bytes in, the method is at 10.
		const at = out.lastIndexOf('collections.json') - 46;
		out.writeUInt16LE(99, at + 10);
		return new Uint8Array(out);
	};
	const one = { ...head, collections: [{ slug: 'k', title: 'K', recipes: ['a'] }] };

	it('reads nothing from an entry that cannot be inflated', () => {
		const zip = zipSync({ 'a/recipe.json': recipe(), 'collections.json': collections(one) });
		expect(listed(zip)).toHaveLength(1);
		expect(readCollections(unknownMethod(zip))).toEqual({ collections: [], error: 'unreadable' });
		// Deflated bytes that are none.
		const bad = Buffer.from(zip);
		const data = bad.indexOf('collections.json') + 'collections.json'.length;
		bad.fill(0xff, data, data + 8);
		expect(readCollections(new Uint8Array(bad)).error).toBe('unreadable');
	});

	it('skips an entry without a usable slug or with one already seen', () => {
		const zip = zipSync({
			'collections.json': collections({
				...head,
				collections: [
					{ title: 'No slug', recipes: ['a'] },
					{ slug: '', title: 'Empty', recipes: ['a'] },
					{ slug: 7, title: 'Number', recipes: ['a'] },
					{ slug: 'k', title: 'First', recipes: ['a'] },
					{ slug: 'k', title: 'Second', recipes: ['b'] }
				]
			})
		});
		expect(listed(zip)).toEqual([{ slug: 'k', title: 'First', folders: ['a'] }]);
	});

	it('lists a folder once', () => {
		const zip = zipSync({
			'collections.json': collections({
				...head,
				collections: [{ slug: 'k', title: 'K', recipes: ['b', 'a', 'b'] }]
			})
		});
		expect(listed(zip)[0].folders).toEqual(['b', 'a']);
	});

	it('does not inflate a collections.json over 8 MiB', () => {
		const pad = (n: number) => collections({ ...one, pad: 'x'.repeat(n) });
		expect(listed(zipSync({ 'collections.json': pad(1 << 21) }))).toHaveLength(1);
		inflated.length = 0;
		expect(readCollections(zipSync({ 'collections.json': pad(8 << 20) })).error).toBe('unreadable');
		expect(inflated).toEqual([]);
	});
});

describe('readPicture', () => {
	it('is null without a picture and for one that cannot be read', () => {
		const picture = new Uint8Array(99).fill(7);
		const zip = Buffer.from(
			zipSync({
				'collection-k.jpg': picture,
				'collection-l.jpg': picture,
				'collection-big.jpg': new Uint8Array((10 << 20) + 1)
			})
		);
		zip.writeUInt16LE(99, zip.lastIndexOf('collection-l.jpg') - 36);
		const read = (slug: string) => readPicture(new Uint8Array(zip), slug);
		expect(read('k')).toEqual(picture);
		expect(read('l')).toBeNull();
		expect(read('big')).toBeNull();
		expect(read('none')).toBeNull();
	});
});

describe('packClosing', () => {
	it('packs the closing request', () => {
		const list = collections({ format: 'rezepte.collections', version: 1, collections: [] });
		const picture = new Uint8Array([7, 8, 9]);
		const zip = zipSync({
			'a/recipe.json': recipe(),
			'b/recipe.json': recipe(),
			'collections.json': list,
			'collection-k.jpg': picture,
			'collection-l.jpg': picture,
			'other.txt': strToU8('x')
		});
		const out = unzipSync(packClosing(zip, new Map([['a', 'id-a']]), 'k'));
		expect(Object.keys(out).sort()).toEqual([
			'collection-k.jpg',
			'collections.json',
			'created.json'
		]);
		expect(out['collections.json']).toEqual(list);
		expect(out['collection-k.jpg']).toEqual(picture);
		expect(JSON.parse(new TextDecoder().decode(out['created.json']))).toEqual({
			recipes: { a: 'id-a' },
			selected: ['k']
		});
	});

	it('throws for its own damaged picture, not for another', () => {
		const zip = Buffer.from(
			zipSync({ 'collection-k.jpg': new Uint8Array(99), 'collection-l.jpg': new Uint8Array(99) })
		);
		zip.writeUInt16LE(99, zip.lastIndexOf('collection-k.jpg') - 36);
		expect(() => packClosing(new Uint8Array(zip), new Map(), 'k')).toThrow();
		expect(() => packClosing(new Uint8Array(zip), new Map(), 'l')).not.toThrow();
	});
});

describe('twinsOf', () => {
	const rows = [
		{ folder: 'soup', title: 'Soup' },
		{ folder: 'soup-2', title: ' soup' },
		{ folder: 'bread', title: 'Bread' }
	];
	const one = { id: '1', title: 'SOUP' };
	const two = { id: '2', title: 'Soup' };

	it('compares titles without case and surrounding space', () => {
		const cake = { id: '3', title: '  Äpfel Kuchen ' };
		expect(twinsOf([{ folder: 'cake', title: 'äpfel kuchen' }], [cake], [])).toEqual(
			new Map(Object.entries({ cake }))
		);
	});

	it('lets a recipe here stand for one of two rows with its title', () => {
		expect(twinsOf(rows, [one], [])).toEqual(new Map(Object.entries({ soup: one })));
		expect(twinsOf(rows, [one, two], [])).toEqual(
			new Map(Object.entries({ soup: one, 'soup-2': two }))
		);
	});

	it('skips a recipe that is taken or listed twice', () => {
		expect(twinsOf(rows, [one, one, two], [])).toEqual(
			new Map(Object.entries({ soup: one, 'soup-2': two }))
		);
		expect(twinsOf(rows, [one, two], ['1'])).toEqual(new Map(Object.entries({ soup: two })));
	});

	it('prefers the recipe its collection holds, whatever row comes first', () => {
		const soup = [{ folder: 'soup', title: 'Soup' }];
		expect(twinsOf(soup, [one, two], [], (_, id) => id === '2').get('soup')).toBe(two);
		const both = twinsOf(rows, [one, two], [], (f, id) => f === 'soup-2' && id === '1');
		expect([both.get('soup'), both.get('soup-2')]).toEqual([two, one]);
	});
});
