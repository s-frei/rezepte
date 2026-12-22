import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import type {
	CollectionCard as CollectionCardData,
	CollectionRecipe
} from '#lib/api/collections.js';
import { tintFor } from '#lib/recipe/placeholder.js';
import CollectionCard from './CollectionCard.svelte';

const mara = {
	id: 'u1',
	username: 'mara',
	displayName: 'Mara',
	color: 'clay',
	avatarId: null
} satisfies CollectionCardData['createdBy'];

const recipe = (i: number): CollectionRecipe => ({
	id: `r${i}`,
	slug: `recipe-${i}`,
	title: `Recipe ${i}`,
	coverImageId: null,
	coverWidth: null,
	coverHeight: null,
	coverFocus: null
});

const card = (over: Partial<CollectionCardData> = {}): CollectionCardData => {
	const recipeCount = over.recipeCount ?? 0;
	return {
		id: 'c1',
		slug: 'sunday-roasts',
		title: 'Sunday roasts',
		description: '',
		picture: null,
		locked: false,
		canEdit: true,
		createdBy: mara,
		preview: Array.from({ length: Math.min(recipeCount, 5) }, (_, i) => recipe(i)),
		...over,
		recipeCount
	};
};

const draw = (over: Partial<CollectionCardData> = {}) =>
	render(CollectionCard, { props: { collection: card(over) } }).body;

// The cut and the container queries need a DOM, which the unit project
// lacks; the overview's e2e covers them.
describe('CollectionCard', () => {
	it('names the count on the tab', () => {
		expect(draw()).toContain('No recipes yet');
		expect(draw({ recipeCount: 1 })).toContain('1 recipe');
		expect(draw({ recipeCount: 12 })).toContain('12\u00a0recipes');
	});

	it('tints the shelf by its own id', () => {
		for (const id of ['c1', 'c2', 'c3']) expect(draw({ id })).toContain(tintFor(id));
	});

	it('has no band without recipes', () => {
		expect(draw()).not.toContain('data-band');
		expect(draw({ recipeCount: 2 })).toContain('data-band');
	});

	it('counts the rest on the last tile', () => {
		const body = draw({ recipeCount: 12 });
		// "+10" in the third slot, "+9" in the fourth, "+8" in the fifth, each for its card width.
		expect(body).toMatch(/>\s*\+10\s*</);
		expect(body).toMatch(/>\s*\+9\s*</);
		expect(body).toMatch(/>\s*\+8\s*</);
	});

	it('shows no "+N" while every recipe fits', () => {
		expect(draw({ recipeCount: 3 })).not.toMatch(/>\s*\+\d+\s*</);
	});

	it('captions with the description, or not at all', () => {
		expect(draw()).not.toContain('data-caption');
		expect(draw({ description: 'Sonntags' })).toMatch(
			/data-caption[^>]*>(<!--[^>]*-->|\s)*<p[^>]*>(<!--[^>]*-->)*Sonntags/
		);
	});

	it('links the title to the collection', () => {
		const body = draw();
		expect(body).toContain('href="/collections/sunday-roasts"');
		expect(body).toMatch(/role="img" aria-label="Added by Mara"/);
	});

	it('marks a locked one on the tab', () => {
		expect(draw({ locked: true })).toContain('Locked');
		expect(draw()).not.toContain('Locked');
	});
});
