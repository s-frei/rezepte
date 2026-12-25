import { describe, expect, it } from 'vitest';
import { inCollections, NAV_PLACES, navPlace } from './shell.svelte';

/** Every page route's id, the way SvelteKit names it in `page.route.id`. */
const routeIds = Object.keys(import.meta.glob('/src/routes/**/+page.svelte')).map(
	(path) => path.replace('/src/routes', '').replace('/+page.svelte', '') || '/'
);

describe('navPlace', () => {
	it('marks the overview as Recipes', () => {
		expect(navPlace('/', false)).toBe('recipes');
	});

	it('marks the shopping lists as Lists', () => {
		expect(navPlace('/lists', false)).toBe('lists');
	});

	it('marks the week as the same place as the lists', () => {
		expect(navPlace('/plans', false)).toBe('lists');
	});

	it('marks every settings page as You', () => {
		expect(navPlace('/settings', false)).toBe('you');
		expect(navPlace('/settings/mail', false)).toBe('you');
	});

	it('shows no bar on a page with its own action bar', () => {
		expect(navPlace('/recipes/[slug]/edit', false)).toBeNull();
	});

	it('shows no bar on a path no route matches', () => {
		expect(navPlace(null, false)).toBeNull();
	});

	it('shows no bar while the error page is up', () => {
		expect(navPlace('/', true)).toBeNull();
	});

	// A new route has to decide whether it carries the bar; left out, it
	// would fall back to no bar without anyone having chosen that.
	it('every page route is in the nav table', () => {
		expect(routeIds.length).toBeGreaterThan(10);
		for (const id of routeIds) expect(Object.hasOwn(NAV_PLACES, id), id).toBe(true);
	});
});

describe('inCollections', () => {
	const at = (id: string | null, path: string) => inCollections(id, new URL(path, 'http://x'));

	it('follows the switch on the overview', () => {
		expect(at('/', '/')).toBe(false);
		expect(at('/', '/?scope=collections&q=a')).toBe(true);
	});

	it('holds on every page of a collection and nowhere else', () => {
		for (const id of routeIds.filter((id) => id !== '/'))
			expect(at(id, '/'), id).toBe(id.startsWith('/collections'));
		expect(at(null, '/collections/x/y')).toBe(false);
	});
});
