import type { Attachment } from 'svelte/attachments';

/**
 * Marks the nearest `.scroll-fades` box around a scroller with
 * `data-above` / `data-below` while text is out of sight there, so the
 * utility's fades show only then. `track` is read in an inner effect, so a
 * value set from outside (no scroll, no resize) measures again without
 * attaching the listener and observer anew on every keystroke. It hands the
 * scroller's top padding to the top fade as `--fade-solid`: text scrolled
 * into that padding is covered outright, not merely faded, so no sliver of a
 * line (or of the excess twin's tint behind it) peeks under the box's edge.
 */
export function scrollFades(track?: () => unknown): Attachment<HTMLElement> {
	return (node) => {
		const box = node.closest<HTMLElement>('.scroll-fades');
		if (!box) return;
		const measure = () => {
			box.toggleAttribute('data-above', node.scrollTop > 0);
			box.toggleAttribute('data-below', node.scrollTop + node.clientHeight < node.scrollHeight - 1);
		};
		const resize = () => {
			box.style.setProperty('--fade-solid', getComputedStyle(node).paddingTop);
			measure();
		};
		$effect(() => {
			track?.();
			measure();
		});
		node.addEventListener('scroll', measure, { passive: true });
		const observer = new ResizeObserver(resize);
		observer.observe(node);
		return () => {
			node.removeEventListener('scroll', measure);
			observer.disconnect();
		};
	};
}
