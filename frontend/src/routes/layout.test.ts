import { isRedirect } from '@sveltejs/kit';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
// The member's shell is a chunk of its own, and compiling it is no part of this.
vi.mock('#lib/components/shell/AppShell.svelte', () => ({ default: {} }));
vi.mock('#lib/paths.js', () => ({ resolvePath: (path: string) => path }));
vi.mock('#lib/paraglide/runtime.js', () => ({ getLocale: () => 'en', setLocale: vi.fn() }));

const { session } = await import('#lib/auth.svelte.js');
const { load } = await import('./+layout');

type LoadEvent = Parameters<typeof load>[0];
const run = async (path: string) =>
	load({
		url: new URL(path, 'http://rezepte.local'),
		route: { id: path }
	} as unknown as LoadEvent);

const sam = { id: 'u1', username: 'sam', locale: 'en' };
/** What `GET /auth/me` answers; null is the 401 of nobody signed in. */
let signedIn: typeof sam | null = null;
let asked: string[] = [];

beforeEach(() => {
	asked = [];
	signedIn = null;
	vi.stubGlobal('fetch', async (url: string) => {
		asked.push(url.replace('/api/v1', ''));
		if (url.endsWith('/auth/accounts')) return Response.json([]);
		return signedIn ? Response.json(signedIn) : Response.json({}, { status: 401 });
	});
});
afterEach(() => {
	session.user = null;
	session.takeGone();
	vi.unstubAllGlobals();
});

it('asks who is signed in once on the way from a page to the login', async () => {
	const thrown = await run('/').then(
		() => null,
		(error: unknown) => error
	);
	expect(isRedirect(thrown) && thrown.location).toBe('/login?next=%2F');
	// The redirect runs the load again, for the login page.
	await expect(run('/login')).resolves.toEqual({ user: null });
	expect(asked).toEqual(['/auth/me', '/auth/accounts']);
});

it('does not ask after a sign-out or a 401 mid-use, which already said so', async () => {
	signedIn = sam;
	await run('/');
	// signOut and redirectSignedOut clear the session, then navigate.
	session.user = null;
	signedIn = null;
	asked = [];
	await expect(run('/login')).resolves.toEqual({ user: null });
	expect(asked).toEqual([]);
});

it('asks again on the next visit, and on any page that needs a session', async () => {
	signedIn = sam;
	await run('/');
	session.user = null;
	await run('/switch');
	// Someone signed in meanwhile (another tab, a provider): a sign-in page sees them.
	await expect(run('/login')).resolves.toMatchObject({ user: { id: 'u1' } });

	session.user = null;
	// Not a sign-in page: what is known does not open it, the service is asked.
	signedIn = null;
	const thrown = await run('/lists').then(
		() => null,
		(error: unknown) => error
	);
	expect(isRedirect(thrown)).toBe(true);
	signedIn = sam;
	session.user = null;
	await expect(run('/lists')).resolves.toMatchObject({ user: { id: 'u1' } });
});
