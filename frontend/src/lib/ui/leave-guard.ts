import { onMount } from 'svelte';
import { beforeNavigate } from '$app/navigation';
import type { Path } from '$app/types';
import { session } from '#lib/auth.svelte.js';
import { leaveTo } from '#lib/history.js';
import { back } from '#lib/page-transition.js';
import { resolvePath } from '#lib/paths.js';
import { putDraft, takeDraft, type ImportedDraft } from '#lib/recipe/draft.js';

/**
 * A navigation the guard held back: where it went, how far a Back went
 * (negative), and the import riding on it. The import waits here and goes on
 * with `proceed`: a navigation given up takes it along, so it never turns up
 * in a later "New recipe".
 */
export type Blocked = {
	href: string;
	delta: number | null;
	routeId: string | null;
	draft: ImportedDraft | null;
};

/**
 * An editor's guard against losing changes, called during component init.
 * While `dirty()` holds, a navigation inside the app is canceled and
 * handed to `onblocked`, which asks; closing the tab or reloading gets the
 * browser's own warning, since a dialog of ours would never be seen. A 401
 * sends the browser to the login page with the form unsaveable, so that
 * navigation passes, and so does one `lets` names. `bypass()` steps aside
 * for good, after a save or a "Discard".
 */
export function leaveGuard(
	dirty: () => boolean,
	onblocked: (to: Blocked | null) => void,
	lets?: (to: URL) => boolean
): { bypass(): void } {
	let bypassed = false;
	beforeNavigate((navigation) => {
		if (session.user === null || bypassed || !dirty()) return;
		if (navigation.type === 'leave') return;
		const to = navigation.to;
		if (to && lets?.(to.url)) return;
		navigation.cancel();
		onblocked(
			to
				? {
						href: `${to.url.pathname}${to.url.search}${to.url.hash}`,
						delta: navigation.type === 'popstate' ? (navigation.delta ?? null) : null,
						routeId: to.route.id,
						draft: takeDraft()
					}
				: null
		);
	});
	onMount(() => {
		const warn = (event: BeforeUnloadEvent) => {
			if (!bypassed && dirty()) event.preventDefault();
		};
		addEventListener('beforeunload', warn);
		return () => removeEventListener('beforeunload', warn);
	});
	return {
		bypass() {
			bypassed = true;
		}
	};
}

/**
 * Goes where a held-back navigation was headed, or to `fallback` when none
 * was: a Back takes its own steps, a forward step or a link replaces the
 * editor.
 */
export function proceed(to: Blocked | null, fallback: string): void {
	if (to?.draft) putDraft(to.draft);
	if (to?.delta != null && to.delta < 0) back(-to.delta);
	// `href` is a URL SvelteKit itself was navigating to, so an internal path.
	else void leaveTo(to ? resolvePath(to.href.slice(1) as Path) : fallback);
}
