import { goto, invalidate } from '$app/navigation';
import { back } from '#lib/page-transition.js';

/**
 * The address of the history entry before this one. Reads the Navigation
 * API, so it holds after a reload and on a deep link; null without it or
 * without a previous entry.
 */
export function previousUrl(): URL | null {
	if (typeof navigation === 'undefined' || !navigation.currentEntry) return null;
	const url = navigation.entries()[navigation.currentEntry.index - 1]?.url;
	return url ? new URL(url) : null;
}

/**
 * Whether the history entry before this one is `href`. What its query holds
 * beyond `href`'s own is ignored: the overview's search, a plan's week and
 * the cook step live in replaced queries. What `href` asks for has to be
 * there: `/` is not the way back to `/?scope=collections`.
 */
export function cameFrom(href: string): boolean {
	const to = new URL(href, location.href);
	const from = previousUrl();
	return (
		from?.pathname === to.pathname &&
		[...to.searchParams].every(([key, value]) => from.searchParams.get(key) === value)
	);
}

/** The leave in flight: a second call while it runs joins it, so two
 * failures in a row (two 404s) step back once, not twice. */
let leaving: Promise<void> | null = null;

/**
 * Leaves a page that is done (saved, canceled, deleted, gone) for `href`
 * without leaving its entry behind: a step back when the previous entry is
 * `href`, else `href` replaces it. `entry` is what that entry has to match
 * when its query may say something else than `href`'s, as a cook step does.
 */
export function leaveTo(href: string, entry = href): Promise<void> {
	leaving ??= leave(href, entry).finally(() => (leaving = null));
	return leaving;
}

async function leave(href: string, entry: string): Promise<void> {
	// A link pressed earlier preloaded its page, and SvelteKit serves that
	// preload to the next navigation to it, popstate or `goto`, however old:
	// after a delete it still held the deleted list. An invalidation that
	// matches nothing reruns no load and drops the preload.
	await invalidate(() => false, true);
	if (cameFrom(entry)) {
		const landed = new Promise((done) => addEventListener('popstate', done, { once: true }));
		back();
		await landed;
	} else await goto(href, { replace: true });
}

/**
 * An `onclick` for a link to `href` that leaves the page with `leaveTo`;
 * a modified or non-primary click still opens the link as the browser would.
 */
export function leaveOnClick(href: string): (event: MouseEvent) => void {
	return (event) => {
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button) return;
		event.preventDefault();
		void leaveTo(href);
	};
}
