import { fontsLoaded, look, measuringCopy, stagedCopy, watch } from '#lib/layout-pass.js';

/**
 * A text may also break after a comma, slash, semicolon or underscore a
 * letter follows without a space ("Sahne,Knoblauch"), so a run of words
 * typed without spaces breaks where a reader would, not between two
 * letters: the pieces between those places, laid out with a `<wbr>`.
 */
export const pieces = (text: string): string[] => text.split(/(?<=[,;/_])(?=\p{L})/u);

/** The font size and hyphenation `fitWords` decides on. */
export type Fit = { size: string; hyphens: 'manual' | 'auto'; limit?: string };

const pixels = (length: string) => parseFloat(length) || 0;
const words = (text: string) => text.split(/\s+/).flatMap(pieces);

/** Lays a copy out as wide as its text needs with no word broken but at its hyphens. */
function narrow(copy: HTMLElement, text?: string) {
	if (text !== undefined) copy.textContent = text;
	Object.assign(copy.style, {
		display: 'block',
		width: 'min-content',
		paddingInlineEnd: '0',
		overflowWrap: 'normal'
	});
}
/** The width a copy's text needs with no word broken but at its hyphens. */
export function widest(copy: HTMLElement, text?: string) {
	narrow(copy, text);
	return copy.getBoundingClientRect().width;
}

/** A copy's line height per font size, as it was laid out: `setFit` keeps it. */
const leading = (copy: HTMLElement) => pixels(copy.style.lineHeight) / pixels(copy.style.fontSize);
function setFit(copy: HTMLElement, fit: Fit, lineHeight: number): Fit {
	copy.style.fontSize = fit.size;
	if (lineHeight) copy.style.lineHeight = String(lineHeight);
	copy.style.hyphens = fit.hyphens;
	if (fit.limit) copy.style.setProperty('hyphenate-limit-chars', fit.limit);
	return fit;
}
/** The text in a copy, with the breaks of `pieces`. */
function fill(copy: HTMLElement, text: string) {
	copy.replaceChildren(
		...pieces(text).flatMap((piece, i) => (i ? [document.createElement('wbr'), piece] : [piece]))
	);
}

/**
 * The size at which a title's longest word fits its line, whole: `base`, or
 * as much smaller as it takes, down to `least`. Nothing knows a title's
 * language, so a word the browser cannot hyphenate broke between two
 * letters, and one it can was split though it had room. A word too long
 * even at `least` gains nothing from a smaller size: `base` then,
 * hyphenated, but no word shorter than it (`limit`). The line is the whole
 * one: the room kept at its end may depend on the answer. Measured on
 * `copy`, laid out as `layout`; leaves the copy in the fit.
 */
function fitWords(
	copy: HTMLElement,
	layout: string,
	text: string,
	base: string,
	least: string
): Fit {
	copy.style.cssText = layout;
	const lineHeight = leading(copy);
	const room = pixels(copy.style.width);
	const set = (fit: Fit) => setFit(copy, fit, lineHeight);
	set({ size: least, hyphens: 'manual' });
	const floor = pixels(getComputedStyle(copy).fontSize);
	let size = pixels(base);
	// Not one step: an optically sized face gets wider as it gets smaller.
	for (let need; size >= floor; size = Math.floor((size * room * 100) / need) / 100) {
		set({ size: `${size}px`, hyphens: 'manual' });
		need = widest(copy);
		if (need <= room) break;
	}
	let limit = '';
	if (size < floor) {
		set({ size: base, hyphens: 'manual' });
		const whole = words(text).filter((word) => widest(copy, word) <= room);
		limit = `${Math.max(0, ...whole.map((word) => word.length)) + 1} 4 4`;
	}
	copy.style.cssText = layout;
	return set(
		limit ? { size: base, hyphens: 'auto', limit } : { size: `${size}px`, hyphens: 'manual' }
	);
}

/**
 * The text as it is drawn where a word is wider than the line and the
 * browser knows no hyphen for it (a German title in the English app): with
 * a soft hyphen between its syllables, so the break shows a hyphen. It says
 * nothing about the language, which nobody knows, and stays out of the text
 * that is read aloud and copied. Leaves the copy as it was laid out.
 */
function softened(copy: HTMLElement, text: string): string {
	// Not its `cssText`: WebKit does not read back all it writes there, and the
	// copy lost its clamp.
	const { display, width, paddingInlineEnd, overflowWrap } = copy.style;
	const room = pixels(copy.style.width) - pixels(copy.style.paddingInlineEnd);
	const drawn =
		widest(copy, text) > room ? softenWords(text, (word) => widest(copy, word) > room) : text;
	Object.assign(copy.style, { display, width, paddingInlineEnd, overflowWrap });
	return drawn;
}
/** The text with soft hyphens in its words that are `tooWide`, but in no web
 * or e-mail address, which a hyphen drawn into it would change. */
export const softenWords = (text: string, tooWide: (word: string) => boolean): string =>
	text.replace(/\S+/g, (run) =>
		ADDRESS.test(run)
			? run
			: pieces(run)
					.map((word) => (tooWide(word) ? word.replace(SOFT_BREAKS, '\u00AD') : word))
					.join('')
	);
const ADDRESS = /:\/\/|\S@\S|[\p{L}\p{N}]\.\p{L}{2}/u;
/** Where a syllable starts in most languages written in Latin letters: before
 * a consonant, or a group that is spoken as one ("ch", "schn", after another
 * consonant "pl" or "kn"), that a vowel follows; never inside one, nor "ck".
 * "sch" ends a word after "i" ("Fisch-markt"), and "-schen" may be "Rös-chen".
 * Four letters on each side, as the browser's own hyphens leave them. */
export const SOFT_BREAKS =
	/(?<=\p{L}{4})(?<!c(?=[hk])|[pst](?=h)|[bcdfgkpt](?=[lr])|(?<!c)k(?=n)|(?<!ir?)sch(?=[lmnrw]))(?=((?<!ir?)sch(?!en)[lmnrw]?|(?<!s)ch|(?<![aeiouyà-æè-ïò-öø-ýœ])([bgp][lr]|(?<!c)kn)|(?![aeiouyà-æè-ïò-öø-ýœ])\p{Script=Latin})[aeiouyà-æè-ïò-öø-ýœ])(?=\p{L}{4})/giu;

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
 * `set` gets what to draw in the text's place: the cut, or the text with
 * its `softened` words, or `null` when the text can stand as it is. Runs in
 * the page's one layout pass (`watch`, `#lib/layout-pass`).
 *
 * Most texts stand as they are, so the pass first asks only that, of every
 * text at once: each stages two copies, one as the text is laid out and one
 * as narrow as its widest word, and all are read after a single layout. A
 * copy per text, written and read in turn, laid the measurer out three
 * times per title, 6,000 times for a collection of 500. Only a text that
 * does not stand goes on to `cut`, which starts over on a copy of its own.
 *
 * With `fit` the text first takes the size its longest word needs
 * (`fitWords`), from its parent's size down to `least`, or without a
 * `least` keeps its own and only its words whole. That changes the text's own
 * height, so `fit.ruler`, as wide as the text and without a height, is
 * watched in its place: a write that resizes what the pass watches is a
 * "ResizeObserver loop".
 */
export function watchCut(
	full: () => string,
	set: (cut: string | null) => void,
	pad: () => string,
	fit?: { least?: string; ruler: Element | null; set: (fit: Fit) => void }
): (element: HTMLElement) => () => void {
	return (element: HTMLElement) => {
		const whole = full().trim();
		const room = pad();
		const fills = (copy: HTMLElement) => copy.scrollHeight <= copy.clientHeight + 1;
		const fits = (copy: HTMLElement, text: string) => {
			fill(copy, text);
			return fills(copy);
		};
		let fitted: Fit | null = null;
		const cutAt = (text: string, end: number) =>
			`${text.slice(0, end).replace(/[\s,;:./_\-–—\u00AD]+$/, '')}…`;
		const cut = (layout: string, base: string) =>
			measuringCopy(element, false, (copy) => {
				copy.style.cssText = layout;
				fits(copy, whole);
				if (fit) fitted = fitWords(copy, layout, whole, base, fit.least ?? base);
				const text = fitted?.hyphens === 'manual' ? whole : softened(copy, whole);
				// Only a clamp cuts: tight leading alone makes a text's ink
				// taller than its box.
				if (fits(copy, text) || copy.style.display === 'block') return text === whole ? null : text;
				// A cut fills its lines up to the "…", so it breaks plainly:
				// `text-pretty` laid one cut out on three lines here and on
				// two in the drawn layer (WebKit), which left a line empty.
				copy.style.textWrap = 'wrap';
				const lines = copy.clientHeight;
				let low = 1;
				let high = text.length - 1;
				while (low < high) {
					const mid = Math.ceil((low + high) / 2);
					if (fits(copy, cutAt(text, mid))) low = mid;
					else high = mid - 1;
				}
				const word = text.slice(0, low + 1).search(/\s\S*$/);
				return word > 0 && fits(copy, cutAt(text, word)) && copy.clientHeight === lines
					? cutAt(text, word)
					: cutAt(text, low);
			});
		return watch(
			() => {
				// The used width, not `clientWidth` (`look`): that one is
				// rounded, and a copy half a pixel wider than the text fits a
				// line the text does not.
				const layout = look(element, room);
				const sized = fit?.least ? element.parentElement! : element;
				const base = fit ? getComputedStyle(sized).fontSize : '';
				let shortened: string | null = null;
				// What `cut` answers for a text that stands: its words whole at
				// the full size, and nothing to draw in its place.
				const stands: Fit | null = fit ? { size: `${pixels(base)}px`, hyphens: 'manual' } : null;
				let line: HTMLElement;
				let word: HTMLElement;
				let least: HTMLElement;
				const copy = (size = stands?.size) => {
					const staged = stagedCopy(element);
					staged.style.cssText = layout;
					if (stands && size) setFit(staged, { ...stands, size }, leading(staged));
					return staged;
				};
				return {
					settled: fontsLoaded(element, `${whole}…-`),
					stage: () => {
						fill((line = copy()), whole);
						word = copy();
						if (stands) fill(word, whole);
						narrow(word, stands ? undefined : whole);
						least = fit?.least ? copy(fit.least) : line;
					},
					probe: () => {
						// The whole line for a word's size, the line without the
						// kept room for its hyphens: as `fitWords` and `softened`.
						const width =
							pixels(line.style.width) - (stands ? 0 : pixels(line.style.paddingInlineEnd));
						if (
							(!stands || pixels(base) >= pixels(getComputedStyle(least).fontSize)) &&
							word.getBoundingClientRect().width <= width &&
							fills(line)
						) {
							fitted = stands;
							return;
						}
						return () => void (shortened = cut(layout, base));
					},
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
