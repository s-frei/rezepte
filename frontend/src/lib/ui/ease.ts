import { prefersReducedMotion } from 'svelte/motion';
import type { TransitionConfig } from 'svelte/transition';

/**
 * A CSS `cubic-bezier(x1, y1, x2, y2)` as an easing function of time, for
 * a Svelte transition that must move as the CSS around it does: Svelte
 * bakes its easing into the keyframes, so a token like `--ease-glide`
 * cannot be handed over as CSS. Anything else reads as linear.
 */
export function cssEase(value: string): (t: number) => number {
	const p = value
		.match(/cubic-bezier\(([^)]+)\)/)?.[1]
		.split(',')
		.map(Number);
	if (!p || p.length !== 4 || p.some(Number.isNaN)) return (t) => t;
	const [x1, y1, x2, y2] = p;
	const at = (a: number, b: number, s: number) =>
		3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
	return (t) => {
		// x grows with s on [0, 1] for every x1, x2 in [0, 1]: bisect for it.
		let lo = 0;
		let hi = 1;
		for (let i = 0; i < 20; i++) {
			const mid = (lo + hi) / 2;
			if (at(x1, x2, mid) < t) lo = mid;
			else hi = mid;
		}
		return at(y1, y2, (lo + hi) / 2);
	};
}

/**
 * A CSS time in milliseconds, 0 for anything else. The build writes `240ms`
 * as `.24s`, so the unit counts: `parseFloat` alone reads a quarter of a
 * millisecond there, and only the dev server moves right.
 */
export function cssMs(value: string): number {
	const [, n, unit] = value.trim().match(/^([\d.]+)(ms|s)$/) ?? [];
	return n ? Number(n) * (unit === 's' ? 1000 : 1) : 0;
}

/** The app's glide as a Svelte transition takes it, from the tokens; at once
 * under reduced motion. */
export function glidePace(el: Element): { duration: number; easing: (t: number) => number } {
	const style = getComputedStyle(el);
	return {
		duration: prefersReducedMotion.current ? 0 : cssMs(style.getPropertyValue('--duration-glide')),
		easing: cssEase(style.getPropertyValue('--ease-glide'))
	};
}

/**
 * One thing turns into another in the same place, both at once, at the
 * glide's pace; they lie in one cell of an `isolate` grid. `plus-lighter`
 * adds the two up to a true dissolve: faded one after the other, or plainly
 * over each other, the page's ground shone through half way and the whole
 * place blinked. Most of it happens in the glide's fast middle: drawn out,
 * one's text lay in the other's. Bare text, whose ground stays, takes
 * `apart`: the one is gone as the other comes, so neither is read through
 * the other. What was dimmed leaves from there.
 */
export function dissolve(el: Element, { apart = false } = {}): TransitionConfig {
	const full = Number(getComputedStyle(el).opacity);
	const [rise, start] = apart ? [2, 1] : [2.5, 0.75];
	return {
		...glidePace(el),
		css: (t) =>
			`opacity: ${full * Math.min(1, Math.max(0, rise * t - start))}; mix-blend-mode: plus-lighter`
	};
}

/** The app's glide as an element's `animate` takes it, from the tokens. */
export function glideTiming(el: Element): { duration: number; easing: string } {
	const style = getComputedStyle(el);
	return {
		duration: cssMs(style.getPropertyValue('--duration-glide')),
		easing: style.getPropertyValue('--ease-glide').trim() || 'ease'
	};
}

/** Whether nothing may move in `el`: reduced motion or a hidden copy. */
export const motionless = (el: Element) => prefersReducedMotion.current || !!el.closest('[inert]');

/** Also in a plate that holds its height still (`data-still`, OverviewSearch). */
const atOnce = (el: Element) => motionless(el) || !!el.closest('[data-still]');

/**
 * Attached to a box around one element, the box glides to every new height
 * (or width) that element takes, clipped on the way, whatever changed it:
 * from where the box stands at that moment, also in the middle of a glide.
 * The one mover of its height: a second fold inside it would multiply. The
 * element's size must not depend on the box's: `w-max` for a width.
 */
export function glides(axis: 'height' | 'width' = 'height') {
	return (box: HTMLElement) => {
		const content = box.firstElementChild!;
		const read = (el: Element) => el.getBoundingClientRect()[axis];
		const still = axis === 'height' ? atOnce : motionless;
		let last: number | undefined;
		let glide: Animation | undefined;
		const follow = (size: number) => {
			const before = last ?? size;
			last = size;
			if (Math.abs(before - size) < 1) return;
			const now = glide && glide.playState !== 'finished' ? read(box) : undefined;
			glide?.cancel();
			glide = undefined;
			if (still(box)) return;
			const to = read(box);
			const from = now ?? to + before - size;
			glide = box.animate(
				[from, to].map((at) => ({ [axis]: `${at}px`, overflow: 'clip' })),
				{ ...glideTiming(box), id: `glide-${axis}` }
			);
		};
		// Where the box starts, and what resizes without a change of the
		// document (a wrap, a font), told without a read of the layout.
		const sizes = new ResizeObserver(([entry]) =>
			follow(entry.borderBoxSize[0][axis === 'height' ? 'blockSize' : 'inlineSize'])
		);
		sizes.observe(content);
		// A change of the document right away: by the next frame's callbacks,
		// which hold a card in place, the box must stand where it glides from.
		const changes = new MutationObserver(() => {
			if (last !== undefined && !still(box)) follow(read(content));
		});
		changes.observe(content, {
			subtree: true,
			childList: true,
			characterData: true,
			attributeFilter: ['class', 'style']
		});
		box.toggleAttribute('data-glides', axis === 'height');
		return () => {
			sizes.disconnect();
			changes.disconnect();
		};
	};
}

/**
 * Leaves a picture of `el` where it stands, as visible as it is right now,
 * fading out over `share` of the glide while `el` itself already shows what
 * comes next. A picture knows no way back, so a change of mind halfway
 * leaves a second one and nothing has to be undone. Its parent is
 * positioned, inside the box that clips it (`glides`). None is left where
 * nothing may glide (`stop`).
 */
export function leavePicture(el: HTMLElement, share = 1, stop = atOnce(el)): Animation | undefined {
	if (stop) return;
	const { duration } = glideTiming(el);
	const picture = el.cloneNode(true) as HTMLElement;
	picture.inert = true;
	picture.setAttribute('aria-hidden', 'true');
	for (const node of [picture, ...picture.querySelectorAll('[id]')]) node.removeAttribute('id');
	// A copy takes over neither what was typed nor how far it was scrolled.
	const typed = el.querySelector('input')?.value;
	if (typed) picture.querySelector('input')!.value = typed;
	// The rounded offset sizes cut a label that fits to an ellipsis.
	const { width, height, opacity } = getComputedStyle(el);
	Object.assign(picture.style, {
		position: 'absolute',
		margin: '0',
		left: `${el.offsetLeft}px`,
		top: `${el.offsetTop}px`,
		width,
		height
	});
	// Gone at rest: a fade can end a frame before the page gets to remove it.
	picture.style.opacity = '0';
	el.parentElement!.append(picture);
	const fade = picture.animate({ opacity: [opacity, '0'] }, duration * share);
	fade.finished.catch(() => {}).finally(() => picture.remove());
	return fade;
}
