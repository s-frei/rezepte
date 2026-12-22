/**
 * Lands the reader on something a link pointed at: scrolls `target` to the
 * middle (smoothly unless reduced motion asks otherwise), focuses `focus`
 * without scrolling again and lights `lit` up once (`animate-flash`, itself
 * off under reduced motion). The plan's stamp jump and the settings' deep
 * link both go through here.
 */
export function revealAndFlash(
	target: HTMLElement,
	focus: HTMLElement = target,
	lit: Element = target
) {
	const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
	target.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'instant' });
	focus.focus({ preventScroll: true });
	lit.classList.add('motion-safe:animate-flash');
	setTimeout(() => lit.classList.remove('motion-safe:animate-flash'), 1800);
}

/** The scroll box `element` sits in below the page, if any: cook mode's step, a sheet's body. */
export function scrollBox(element: HTMLElement): HTMLElement | null {
	for (let at = element.parentElement; at && at !== document.body; at = at.parentElement) {
		if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
	}
	return null;
}
