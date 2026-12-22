import { untrack } from 'svelte';

/**
 * How many of the app's dialogs and sheets (`BaseDialog`, `BottomSheet`,
 * the filter panel) are open. The layout reads it to show toasts at the top
 * while one is, so a toast never covers its actions. Menus (`MenuContent`)
 * count apart: only on a phone does a toast meet their entries.
 */
let count = $state(0);
let menus = $state(0);

export const openDialogs = {
	get any(): boolean {
		return count > 0;
	},
	get menu(): boolean {
		return menus > 0;
	}
};

/** Counts the calling dialog while `isOpen()` holds; call it during init. */
export function countWhileOpen(isOpen: () => boolean) {
	$effect(() => {
		if (!isOpen()) return;
		// Untracked: reading `count` here would rerun the effect on its own write.
		untrack(() => count++);
		return () => untrack(() => count--);
	});
}

/** Counts a menu, which is mounted only while it is open, as an attachment. */
export const countMenu = () => {
	untrack(() => menus++);
	return () => untrack(() => menus--);
};

/**
 * Keeps a dialog open on a press Bits UI takes for one outside it. One in the
 * toaster acts on what the dialog shows (Undo). One inside a dialog is never
 * outside: after a touch outside, Bits UI waits for its click with a listener
 * it adds a moment late, so a quick tap leaves it waiting, and the next click
 * anywhere, in the sheet too, closes the sheet.
 */
export function keepOpen(event: Event) {
	const inside = (at: EventTarget | null) =>
		at instanceof Element && at.closest('[data-sonner-toaster], [data-dialog-content]') !== null;
	if (event.type !== 'click') {
		if (inside(event.target)) event.preventDefault();
		return;
	}
	// The path, since what was tapped may be gone already ("New collection …"
	// turns into its form). Only marked as prevented for Bits UI, which reads
	// nothing else: `preventDefault` would take the tap's own effect away, a
	// label's tick or a form's submit.
	if (event.composedPath().some(inside))
		Object.defineProperty(event, 'defaultPrevented', { value: true });
}
