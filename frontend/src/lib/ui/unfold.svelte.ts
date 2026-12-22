import { untrack } from 'svelte';
import { prefersReducedMotion } from 'svelte/motion';
import { glidePace, glideTiming } from './ease.js';
import { scrollBox } from './reveal.js';

/**
 * The transition of what unfolds in place: it grows from `from`, the height
 * of what it lies on and hides at once (cook mode's timers and recipe list), or
 * out of nothing, and shrinks back.
 * `clip`, not `hidden`, which the focus or a jump into it would scroll.
 * At the glide's pace, as is what moves with it (`Thread`'s ring, a name's
 * book). A margin on it would collapse through this box, so the box is a
 * `flow-root`.
 */
export function unfold(node: HTMLElement, { from = 0 } = {}) {
	const full = node.getBoundingClientRect().height;
	return {
		...glidePace(node),
		css: (t: number) =>
			`overflow: clip; height: ${from + (full - from) * t}px; opacity: ${from ? 1 : Math.min(1, t * 2.5)}`
	};
}

/** How much of an element a sheet or dialog that scrolls has room for: its height, but not past the fold or the buttons pinned there (`data-dialog-foot`). */
function seen(node: HTMLElement | undefined) {
	const box = node && scrollBox(node);
	if (!box) return node?.offsetHeight;
	const foot = box.querySelector('[data-dialog-foot]')?.getBoundingClientRect().top ?? Infinity;
	const end = Math.min(box.getBoundingClientRect().bottom, foot);
	return Math.round(Math.min(node.offsetHeight, end - node.getBoundingClientRect().top));
}

/**
 * Lets an element whose height goes with `key` glide to its new one instead of
 * moving all around it in one frame. Call it during init. With `grows` it leaves
 * a shorter one to what folds inside, which still has its height by then.
 * `glides` follows every change of size, so it would multiply such a fold.
 */
export function glideHeight(
	el: () => HTMLElement | undefined,
	key: () => unknown,
	{ grows = false } = {}
) {
	let from: number | undefined;
	let glide: Animation | undefined;
	$effect.pre(() => {
		key();
		from = seen(untrack(el));
	});
	$effect(() => {
		key();
		const node = untrack(el);
		// One still on its way would answer for the new height.
		glide?.cancel();
		const to = seen(node);
		const moves = node && from && to && from > 0 && to > 0 && (grows ? to > from : to !== from);
		if (!moves || prefersReducedMotion.current) return;
		glide = node.animate([{ height: `${from}px` }, { height: `${to}px` }], glideTiming(node));
	});
}
