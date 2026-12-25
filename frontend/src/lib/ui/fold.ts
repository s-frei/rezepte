import type { Attachment } from 'svelte/attachments';

/**
 * Whether a text `scrollHeight` px tall is worth folding to `lines` lines:
 * one line more stays, since the button would cost the line it hides. The
 * pixel spares a rounded height.
 */
export function overflows(scrollHeight: number, lineHeight: number, lines: number): boolean {
	return scrollHeight > (lines + 1) * lineHeight + 1;
}

/**
 * Tells `set` whether the element's text is worth folding to `lines()`
 * lines (`overflows`), for a "Show more" that shows only when there is more. A clamped box keeps its
 * height whatever the text does, so besides its size it watches its text
 * (another recipe's description) and the web font swapping in
 * (`fonts.ready`). Reading `lines()` here measures afresh when it changes.
 */
export function foldable(lines: () => number, set: (on: boolean) => void): Attachment<HTMLElement> {
	return (el) => {
		const count = lines();
		const measure = () =>
			set(overflows(el.scrollHeight, parseFloat(getComputedStyle(el).lineHeight), count));
		const resized = new ResizeObserver(measure);
		resized.observe(el);
		const changed = new MutationObserver(measure);
		changed.observe(el, { characterData: true, childList: true, subtree: true });
		void document.fonts.ready.then(measure);
		return () => {
			resized.disconnect();
			changed.disconnect();
		};
	};
}
