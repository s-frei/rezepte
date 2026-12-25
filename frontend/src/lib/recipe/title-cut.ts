import { look, measuringCopy, watch } from '#lib/layout-pass.js';

/**
 * A text may also break after a comma, slash, semicolon or underscore a
 * letter follows without a space ("Sahne,Knoblauch"), so a run of words
 * typed without spaces breaks where a reader would, not between two
 * letters: the pieces between those places, laid out with a `<wbr>`.
 */
export const pieces = (text: string): string[] => text.split(/(?<=[,;/_])(?=\p{L})/u);

/** The font size and hyphens `fitWords` decides on. */
export type Fit = { size: string; hyphens: 'manual' | 'auto' };

const pixels = (length: string) => parseFloat(length) || 0;

/**
 * The size at which a title's longest word fits its line, whole: `base`, or
 * as much smaller as it takes, down to `least`. Nothing knows a title's
 * language, so a word the browser cannot hyphenate broke between two
 * letters, and one it can was split though it had room. A word too long
 * even at `least` gains nothing from a smaller size: `base` then, hyphenated.
 * Measured on `copy`, laid out as `layout`; leaves the copy in the fit.
 */
function fitWords(copy: HTMLElement, layout: string, base: string, least: string): Fit {
	copy.style.cssText = layout;
	const lineHeight = pixels(copy.style.lineHeight) / pixels(copy.style.fontSize);
	const room = pixels(copy.style.width) - pixels(copy.style.paddingInlineEnd);
	const set = (size: string, hyphens: Fit['hyphens']): Fit => {
		copy.style.fontSize = size;
		if (lineHeight) copy.style.lineHeight = String(lineHeight);
		copy.style.hyphens = hyphens;
		return { size, hyphens };
	};
	set(least, 'manual');
	const floor = pixels(getComputedStyle(copy).fontSize);
	Object.assign(copy.style, { display: 'block', width: 'min-content', paddingInlineEnd: '0' });
	let size = pixels(base);
	// Not one step: an optically sized face gets wider as it gets smaller.
	for (let need; size >= floor; size = Math.floor((size * room * 100) / need) / 100) {
		set(`${size}px`, 'manual');
		need = copy.getBoundingClientRect().width;
		if (need <= room) break;
	}
	copy.style.cssText = layout;
	return size >= floor ? set(`${size}px`, 'manual') : set(base, 'auto');
}

/**
 * Where to cut a text that needs more lines than its element's own
 * `line-clamp` allows. The cut is the longest start of the text that fits
 * with a "…", found by halving, without the punctuation it would end on; it
 * goes back to the last whole word when that still fills every line, so a
 * long word does not leave a line empty, and the "…" never follows a
 * hyphen. Measured on a hidden copy of the element in the off-flow measurer
 * (`measuringCopy`), so the halving lays out the measurer, never the list:
 * measuring the text itself would bring the whole text back, and the cut,
 * back and forth. The caller keeps the whole text in place, transparent,
 * which sets its height and is what assistive tech reads, and draws the cut
 * as a layer over it, so a cut measured at an old width never changes the
 * card's height while it lasts. The copy takes `pad` at its inline end, so
 * a cut leaves that room after its "…".
 *
 * `set` gets the cut, or `null` when the whole text fits. Runs in the page's
 * one layout pass (`watch`, `#lib/layout-pass`).
 *
 * With `fit` the text first takes the size its longest word needs
 * (`fitWords`), from its parent's size down. That changes the text's own
 * height, so `fit.ruler`, as wide as the text and without a height, is
 * watched in its place: a write that resizes what the pass watches is a
 * "ResizeObserver loop".
 */
export function watchCut(
	full: () => string,
	set: (cut: string | null) => void,
	pad: () => string,
	fit?: { least: string; ruler: Element | null; set: (fit: Fit) => void }
): (element: HTMLElement) => () => void {
	return (element: HTMLElement) => {
		const whole = full().trim();
		const room = pad();
		const fits = (copy: HTMLElement, text: string) => {
			copy.replaceChildren(
				...pieces(text).flatMap((piece, i) =>
					i ? [document.createElement('wbr'), piece] : [piece]
				)
			);
			return copy.scrollHeight <= copy.clientHeight + 1;
		};
		let fitted: Fit | null = null;
		const cutAt = (end: number) => `${whole.slice(0, end).replace(/[\s,;:./_\-–—]+$/, '')}…`;
		const cut = (layout: string, base: string) =>
			measuringCopy(element, false, (copy) => {
				copy.style.cssText = layout;
				if (fit) {
					fits(copy, whole);
					fitted = fitWords(copy, layout, base, fit.least);
				}
				// Only a clamp cuts: tight leading alone makes a text's ink
				// taller than its box.
				if (fits(copy, whole) || copy.style.display === 'block') return null;
				// A cut fills its lines up to the "…", so it breaks plainly:
				// `text-pretty` laid one cut out on three lines here and on
				// two in the drawn layer (WebKit), which left a line empty.
				copy.style.textWrap = 'wrap';
				const lines = copy.clientHeight;
				let low = 1;
				let high = whole.length - 1;
				while (low < high) {
					const mid = Math.ceil((low + high) / 2);
					if (fits(copy, cutAt(mid))) low = mid;
					else high = mid - 1;
				}
				const word = whole.slice(0, low + 1).search(/\s\S*$/);
				return word > 0 && fits(copy, cutAt(word)) && copy.clientHeight === lines
					? cutAt(word)
					: cutAt(low);
			});
		return watch(
			() => {
				// The used width, not `clientWidth` (`look`): that one is
				// rounded, and a copy half a pixel wider than the text fits a
				// line the text does not.
				const layout = look(element, room);
				const base = fit ? getComputedStyle(element.parentElement!).fontSize : '';
				let shortened: string | null = null;
				return {
					probe: () => (shortened = cut(layout, base)),
					write: () => {
						if (fitted) fit?.set(fitted);
						set(shortened);
					}
				};
			},
			fit ? fit.ruler : element
		);
	};
}
