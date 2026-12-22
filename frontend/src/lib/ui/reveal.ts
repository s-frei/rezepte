const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Lands the reader on something a link pointed at: scrolls `target` to the
 * middle (smoothly unless reduced motion asks otherwise), focuses `focus`
 * without scrolling again and lights `lit` up once (`animate-flash`, itself
 * off under reduced motion). The plan's stamp jump and the settings' deep
 * link both go through here; a block taller than the screen takes `jumpTo`.
 */
export function revealAndFlash(
	target: HTMLElement,
	focus: HTMLElement = target,
	lit: Element = target
) {
	target.scrollIntoView({ block: 'center', behavior: reduced() ? 'instant' : 'smooth' });
	focus.focus({ preventScroll: true });
	lit.classList.add('motion-safe:animate-flash');
	setTimeout(() => lit.classList.remove('motion-safe:animate-flash'), 1800);
}

/**
 * The layer a `jumpTo` target lights, behind its content and reaching 10px
 * past its sides, so the rows keep their place.
 */
export const LIT =
	'relative isolate before:absolute before:-inset-x-2.5 before:inset-y-0 before:-z-10 before:rounded-lg data-lit:before:motion-safe:animate-flash data-lit:before:motion-reduce:bg-accent';

/**
 * Scrolls `block` to the top of what it scrolls in (clear of a bar with
 * `scroll-mt-*`), focuses `focus` in it and lights the block once (`LIT`),
 * or, with reduced motion, marks it without fading.
 * Returns what stops a jump still waiting to light.
 */
export function jumpTo(block: HTMLElement, focus: HTMLElement | null): () => void {
	// The top, not the middle: a recipe's block is often taller than the
	// screen, and centered, its title scrolled away.
	block.scrollIntoView({
		block: 'start',
		behavior: reduced() ? 'instant' : 'smooth'
	});
	focus?.focus({ preventScroll: true });
	// Lit once it stands still, so its brightest moment is seen: 150ms after
	// the last scroll, or 400ms after the tap when nothing scrolls. Not
	// `scrollend`: a navigation's own scroll ends one before this one starts,
	// and older Safari has none.
	const stop = () => {
		clearTimeout(still);
		removeEventListener('scroll', moved, true);
	};
	const light = () => {
		stop();
		block.dataset.lit = '';
		setTimeout(() => delete block.dataset.lit, 1800);
	};
	let still = setTimeout(light, 400);
	const moved = () => {
		clearTimeout(still);
		still = setTimeout(light, 150);
	};
	// Captured: a dialog's own scroller does not bubble its scrolls.
	addEventListener('scroll', moved, { capture: true, passive: true });
	return stop;
}

/** The scroll box `element` sits in below the page, if any: cook mode's step, a sheet's body. */
export function scrollBox(element: HTMLElement): HTMLElement | null {
	for (let at = element.parentElement; at && at !== document.body; at = at.parentElement) {
		if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
	}
	return null;
}
