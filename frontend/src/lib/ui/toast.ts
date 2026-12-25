import { toast } from 'svelte-sonner';

/**
 * Takes the errors off the screen, as a new attempt starts: what they say is
 * about the one before. The other toasts keep their Undo.
 */
export function dismissErrors() {
	for (const { id, type } of toast.getActiveToasts()) if (type === 'error') toast.dismiss(id);
}

/**
 * A title as a toast says it, cut short, so a phone's toast stays within
 * three lines beside its Undo, long German words included.
 */
export function shortTitle(title: string, max = 32): string {
	const chars = [...title];
	return chars.length > max
		? `${chars
				.slice(0, max - 1)
				.join('')
				.trimEnd()}…`
		: title;
}
