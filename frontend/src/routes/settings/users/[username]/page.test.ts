import { isRedirect } from '@sveltejs/kit';
import { expect, it, vi } from 'vitest';
import { load } from './+page';

vi.mock('$app/paths', () => ({ resolve: (route: string) => route }));

type LoadEvent = Parameters<typeof load>[0];
const viewer = { id: 'u1', username: 'mila', role: 'user' };
const run = async (username: string) =>
	load({ params: { username }, parent: async () => ({ user: viewer }) } as unknown as LoadEvent);

it('sends the viewer from their own name to the profile before the page reads the people', async () => {
	const thrown = await run('mila').then(
		() => null,
		(error: unknown) => error
	);
	expect(isRedirect(thrown) && thrown.location).toBe('/settings');
});

it('leaves anyone else to the page, which needs the people to decide', async () => {
	await expect(run('jonas')).resolves.toEqual({ username: 'jonas', viewer });
});
