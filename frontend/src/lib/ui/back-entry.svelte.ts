import { untrack } from 'svelte';
import { pushState } from '$app/navigation';
import { page } from '$app/state';
import { closeOnBack } from './close-on-back.svelte.js';

type Name = NonNullable<App.PageState['over']>;

/**
 * Gives the calling layer a history entry of its own while `isOpen()` holds,
 * so the browser's Back closes it also where the page below was loaded by its
 * address and Back would leave the app; Forward onto it opens it again.
 * `closeOnBack` is Android's. The page restores `page.state.over` after a
 * reload, which keeps the entry but not its state.
 *
 * Returns the entry's own way back: resolved once the page below is on top,
 * which a navigation out of the open layer waits for. Call it during init.
 */
export function backEntry(name: Name, isOpen: () => boolean, setOpen: (open: boolean) => void) {
	let entered = false;
	/** The entry on its way: a close before it is there waits, or Back would do nothing later. */
	let landed: Promise<unknown> = Promise.resolve();
	/** Its own Back on the way; the layer may be open again, or closed again, when that lands. */
	let leaving: Promise<unknown> | null = null;

	function enter() {
		entered = true;
		untrack(() => {
			if (page.state.over !== name) landed = pushState('', { ...page.state, over: name });
		});
	}

	async function leave(): Promise<unknown> {
		await landed;
		if (leaving) return leaving;
		if (isOpen() || page.state.over !== name) return;
		leaving = new Promise((done) => addEventListener('popstate', done, { once: true }));
		history.back();
		return leaving;
	}

	$effect(() => {
		if (!isOpen()) void untrack(leave);
		else if (!entered) enter();
	});
	$effect(() => {
		const here = page.state.over === name;
		if (here === entered) return;
		if (here) setOpen(true);
		else {
			entered = false;
			const reopened = !!leaving && untrack(isOpen);
			leaving = null;
			if (reopened) enter();
			else untrack(() => setOpen(false));
		}
	});
	closeOnBack(isOpen, () => setOpen(false));
	return leave;
}
