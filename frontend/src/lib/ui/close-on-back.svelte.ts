import { untrack } from 'svelte';

// The platform's close request (Android's Back); Chromium only, not yet in
// TypeScript's DOM types.
type CloseWatcher = { onclose: (() => void) | null; destroy(): void };
type CloseWatchers = { CloseWatcher?: new () => CloseWatcher };

/**
 * Closes the calling layer on the platform's close request (Android's Back)
 * while `isOpen()` holds: one watcher per open layer, the newest closing
 * first. A layer that refuses (`isOpen()` still holds after `close()`) gets
 * a fresh watcher, as a used one is spent. Call it during init.
 */
export function closeOnBack(isOpen: () => boolean, close: () => void) {
	// Only the boolean is tracked: an open value replaced while open (the
	// cook page's side photo) keeps its watcher.
	const on = $derived(isOpen());
	let rearm = $state(0);
	$effect(() => {
		void rearm;
		const Watcher = (window as CloseWatchers).CloseWatcher;
		if (!on || !Watcher) return;
		const watcher = new Watcher();
		watcher.onclose = () =>
			untrack(() => {
				close();
				if (isOpen()) rearm++;
			});
		return () => watcher.destroy();
	});
}
