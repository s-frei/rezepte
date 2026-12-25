import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ goto: vi.fn(), invalidate: vi.fn() }));
vi.mock('#lib/page-transition.js', () => ({ back: vi.fn() }));

import { cameFrom, previousUrl } from './history';

const origin = 'https://rezepte.test';
const at = (...paths: string[]) =>
	vi.stubGlobal('navigation', {
		currentEntry: { index: paths.length - 1 },
		entries: () => paths.map((path) => ({ url: origin + path }))
	});

beforeEach(() => vi.stubGlobal('location', { href: `${origin}/recipes/soup` }));
afterEach(() => vi.unstubAllGlobals());

test('a plain path matches whatever query the previous entry carries', () => {
	at('/', '/recipes/soup');
	expect(cameFrom('/')).toBe(true);
	at('/?q=soup&tag=quick', '/recipes/soup');
	expect(cameFrom('/')).toBe(true);
	at('/recipes/soup?servings=6', '/recipes/soup/cook');
	expect(cameFrom('/recipes/soup')).toBe(true);
	expect(cameFrom('/')).toBe(false);
});

test('a query in the link has to be in the previous entry', () => {
	at('/?scope=collections&q=oma', '/collections/oma');
	expect(cameFrom('/?scope=collections')).toBe(true);
	at('/?q=oma', '/collections/oma');
	expect(cameFrom('/?scope=collections')).toBe(false);
	at('/?scope=recipes', '/collections/oma');
	expect(cameFrom('/?scope=collections')).toBe(false);
});

test('nothing matches without a previous entry or the Navigation API', () => {
	at('/recipes/soup');
	expect(previousUrl()).toBeNull();
	expect(cameFrom('/')).toBe(false);
	vi.stubGlobal('navigation', undefined);
	expect(cameFrom('/')).toBe(false);
});
