import { describe, expect, it, vi } from 'vitest';
import type { Collection, CollectionRecipe } from '#lib/api/collections.js';
import {
	draftOf,
	isDirty,
	leftOut,
	pictureSteps,
	tickedFirst,
	toInput,
	untouched,
	withTakenOut,
	type Draft
} from './draft';

const recipe = (id: string): CollectionRecipe => ({
	id,
	slug: id,
	title: id,
	coverImageId: null,
	coverWidth: null,
	coverHeight: null,
	coverFocus: null
});

const base: Draft = {
	title: '  Omas Weihnachtsbäckerei ',
	description: 'Wie sie backte.',
	editPolicy: 'default',
	recipes: [recipe('a'), recipe('b'), recipe('c')],
	picture: null
};
const center = { x: 0.5, y: 0.5 };
const file = new File(['x'], 'p.jpg', { type: 'image/jpeg' });
const stored = { key: 'p1', src: '/p1', width: 1600, height: 1200, focus: center };

describe('toInput', () => {
	it('trims the title and lists the recipes in their order', () => {
		expect(toInput(base)).toEqual({
			title: 'Omas Weihnachtsbäckerei',
			description: 'Wie sie backte.',
			editPolicy: 'default',
			recipeIds: ['a', 'b', 'c']
		});
	});
});

describe('isDirty', () => {
	it('is false for an untouched draft and true after a reorder', () => {
		expect(isDirty(base, { ...base, recipes: [...base.recipes] })).toBe(false);
		expect(
			isDirty(base, { ...base, recipes: [base.recipes[2], base.recipes[0], base.recipes[1]] })
		).toBe(true);
	});
	it('is true for another lock, picture or point', () => {
		const pictured = { ...base, picture: stored };
		expect(isDirty(base, { ...base, editPolicy: 'locked' })).toBe(true);
		expect(isDirty(base, pictured)).toBe(true);
		expect(isDirty(pictured, base)).toBe(true);
		expect(isDirty(pictured, { ...base, picture: { ...stored, focus: { ...center } } })).toBe(
			false
		);
		expect(isDirty(pictured, { ...base, picture: { ...stored, key: 'p2', file } })).toBe(true);
		expect(isDirty(pictured, { ...base, picture: { ...stored, focus: { x: 0.5, y: 0.2 } } })).toBe(
			true
		);
	});
});

describe('withTakenOut', () => {
	it('puts rows back where they stood, whichever is undone first', () => {
		// a, then b, taken out of x a b y.
		let order = ['x', 'a', 'b', 'y'];
		order = withTakenOut(order, ['x', 'b', 'y']);
		expect(order).toEqual(['x', 'a', 'b', 'y']);
		expect(withTakenOut(order, ['x', 'y'])).toEqual(['x', 'a', 'b', 'y']);
		// a is back already, b still out.
		expect(withTakenOut(order, ['x', 'a', 'y'])).toEqual(['x', 'a', 'b', 'y']);
	});
	it('follows the row before it when that was moved', () => {
		expect(withTakenOut(['a', 'b', 'c'], ['c', 'a'])).toEqual(['c', 'a', 'b']);
	});
	it('searches the list only for the rows it puts back', () => {
		const order = Array.from({ length: 200 }, (_, i) => `r${i}`);
		const includes = vi.spyOn(Array.prototype, 'includes');
		const indexOf = vi.spyOn(Array.prototype, 'indexOf');
		const back = withTakenOut(
			order,
			order.filter((id) => id !== 'r7' && id !== 'r150')
		);
		const searches = includes.mock.calls.length + indexOf.mock.calls.length;
		includes.mockRestore();
		indexOf.mockRestore();
		expect(back).toEqual(order);
		expect(searches).toBe(2);
	});
	it('starts the list when nothing stood before it', () => {
		expect(withTakenOut(['a', 'b'], ['b'])).toEqual(['a', 'b']);
	});
});

describe('draftOf', () => {
	it('starts a new collection empty on Default', () => {
		expect(draftOf(null)).toEqual({
			title: '',
			description: '',
			editPolicy: 'default',
			recipes: [],
			picture: null
		});
	});
});

describe('pictureSteps', () => {
	const none = { ...base, picture: null };
	const withStored = { ...base, picture: stored };
	it('uploads a new file, and sets its focus only when it is not the center', () => {
		expect(pictureSteps(none, { ...base, picture: { ...stored, key: 'n', file } })).toEqual([
			'upload'
		]);
		expect(
			pictureSteps(withStored, {
				...base,
				picture: { ...stored, key: 'n', file, focus: { x: 0.2, y: 0.8 } }
			})
		).toEqual(['upload', 'focus']);
	});
	it('removes a removed picture and sets a moved focus', () => {
		expect(pictureSteps(withStored, none)).toEqual(['remove']);
		expect(
			pictureSteps(withStored, { ...base, picture: { ...stored, focus: { x: 0.3, y: 0.5 } } })
		).toEqual(['focus']);
	});
	it('does nothing when the picture is untouched or there is none', () => {
		expect(pictureSteps(withStored, { ...base, picture: { ...stored } })).toEqual([]);
		expect(pictureSteps(none, none)).toEqual([]);
	});
});

describe('leftOut', () => {
	const stored = { id: 'x', recipes: [recipe('a'), recipe('b')] };
	it('names a collection whose members are all still in, and what is new', () => {
		expect(leftOut(stored, new Set(['b', 'a']))).toEqual({ notInCollection: 'x', exclude: [] });
		expect(leftOut(stored, new Set(['a', 'b', 'c']))).toEqual({
			notInCollection: 'x',
			exclude: ['c']
		});
	});
	it('names each recipe once a member was taken out, or without a collection', () => {
		expect(leftOut(stored, new Set(['a', 'c']))).toEqual({ exclude: ['a', 'c'] });
		expect(leftOut(null, new Set(['c']))).toEqual({ exclude: ['c'] });
	});
});

it('tickedFirst puts the ticked ones in front, each once', () => {
	const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(recipe);
	// `d` is ticked and not among those listed.
	expect(tickedFirst([d, b], [a, b, c])).toEqual([d, b, a, c]);
});

it('untouched ends with any work on a collection, not with a recipe taken out', () => {
	const made = {
		title: 'Grill',
		description: '',
		editPolicy: 'default',
		picture: null,
		recipes: [recipe('a')]
	} as unknown as Collection;
	expect(untouched(made, { ...made })).toBe(true);
	expect(untouched(made, { ...made, recipes: [] })).toBe(true);
	const picture = { id: 'p', width: 1, height: 1, focus: { x: 0.5, y: 0.5 } };
	for (const work of [
		{ title: 'Grillen' },
		{ description: 'Für den Sommer' },
		{ editPolicy: 'locked' as const },
		{ picture },
		{ recipes: [recipe('a'), recipe('b')] }
	])
		expect(untouched(made, { ...made, ...work }), JSON.stringify(work)).toBe(false);
});
