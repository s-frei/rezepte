import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import type { PageLoad } from './$types';

// Waits for the root layout, so a signed-out visit goes to the login with
// this page as `next`. The page decides itself whether the viewer may see
// the person: it needs the people list for that, and loads it with the rest.
// Only the viewer's own name needs no list: it leads to the profile, which
// reads the people itself (`personPageTarget` says the same once they are there).
export const load: PageLoad = async ({ params, parent }) => {
	const { user } = await parent();
	if (user?.username === params.username) redirect(307, resolve('/settings'));
	return { username: params.username, viewer: user };
};
