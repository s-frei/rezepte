/** A list that scrolls inside a sheet or dialog fades out at its foot, so it
 * never ends on a sliver of the next row, and at its top once scrolled
 * (`list-fade` in app.css). A row focused by the keyboard scrolls clear of
 * both fades. */
export const listFade = 'list-fade pb-6 scroll-pt-6 scroll-pb-10';

/** Less of a row than this above the list's foot is lost in the fade. */
const SEEN = 36;

/**
 * Keeps the foot of a `listFade` list of uneven rows (`rows`, a selector) on
 * a row: where it falls between two, the fade has nothing to show and the
 * list reads as complete. `ontrim` gets the pixels the caller takes off the
 * list's height; returns the cleanup.
 */
export function endOnRow(
	list: HTMLElement,
	rows: string,
	ontrim: (px: number) => void
): () => void {
	let trim = 0;
	const measure = () => {
		const foot = list.clientHeight + trim;
		let next = 0;
		if (list.scrollHeight > foot) {
			const all = [...list.querySelectorAll<HTMLElement>(rows)];
			const top = (row: HTMLElement) => row.offsetTop - list.offsetTop;
			const last = all.findLastIndex((row) => top(row) + SEEN <= foot);
			// 8px off the row's foot is its padding: the cut goes through its text.
			if (last >= 0 && last < all.length - 1)
				next = Math.max(0, foot - (top(all[last]) + all[last].offsetHeight - 8));
		}
		if (next === trim) return;
		trim = next;
		ontrim(trim);
		// Once more: a resize the trim cancels out leaves the size the observer
		// saw last, and it stays silent.
		requestAnimationFrame(measure);
	};
	const observer = new ResizeObserver(measure);
	observer.observe(list);
	for (const child of list.children) observer.observe(child);
	return () => observer.disconnect();
}
