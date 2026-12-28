import { isRedirect } from '@sveltejs/kit';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { load } from './+page';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$app/paths', () => ({ resolve: (route: string) => route }));

type LoadEvent = Parameters<typeof load>[0];
const run = async (role: 'admin' | 'user') =>
	load({ parent: async () => ({ user: { role } }) } as unknown as LoadEvent);

let asked: string[] = [];
beforeEach(() => {
	asked = [];
	vi.stubGlobal('fetch', async (url: string) => {
		asked.push(url);
		return Response.json({ mailEnabled: true });
	});
});
afterEach(() => vi.unstubAllGlobals());

it('reads the settings for an admin', async () => {
	await expect(run('admin')).resolves.toEqual({ settings: { mailEnabled: true } });
	expect(asked).toEqual(['/api/v1/settings']);
});

it('sends a member to the profile without reading the settings it reads itself', async () => {
	const thrown = await run('user').then(
		() => null,
		(error: unknown) => error
	);
	expect(isRedirect(thrown) && thrown.location).toBe('/settings');
	expect(asked).toEqual([]);
});
