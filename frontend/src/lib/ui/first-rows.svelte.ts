import type { Attachment } from 'svelte/attachments';

/** How many rows are mounted at first, and how many each step adds. */
export const ROWS_STEP = 30;

/**
 * The rows of a long list that are mounted: the first ones, and a step more
 * whenever `more` - attached to an element after the last row - comes
 * within a screen of its scroller's end, by scrolling or by the focus
 * moving down the rows. Another `all` (a search, an order, a file) starts
 * over, at the top. Ticks and totals go by the data, never by these rows.
 */
export function firstRows<T>(all: () => T[]) {
	let limit = $derived.by(() => {
		all();
		return ROWS_STEP;
	});
	const rows = $derived(all().slice(0, limit));
	const more: Attachment<HTMLElement> = (node) => {
		if (rows.length <= ROWS_STEP && node.parentElement) node.parentElement.scrollTop = 0;
		// Read here, so the observer starts anew after each step: one that
		// left the end in reach is followed by the next.
		if (rows.length >= all().length) return;
		const observer = new IntersectionObserver(
			([entry]) => {
				if (entry.isIntersecting) limit += ROWS_STEP;
			},
			{ root: node.parentElement, rootMargin: '0px 0px 100% 0px' }
		);
		observer.observe(node);
		return () => observer.disconnect();
	};
	return {
		get rows() {
			return rows;
		},
		more
	};
}
