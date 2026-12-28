import { tick } from 'svelte';

/**
 * One `ResizeObserver` for every overview card's measures, which runs them
 * in phases: every measure reads the live page first, then each probes a
 * copy in the off-flow measurer, and only then do they all write. A
 * measure that writes before the next one reads makes the browser lay the
 * whole overview out once per card; this way a delivery lays it out at
 * most twice.
 *
 * A probe that writes a copy and then reads it lays the measurer out once
 * per measure. So a measure may `stage` its copies first (`stagedCopy`),
 * writing only: every probe then reads after one layout, and returns what
 * is left to do, on a `measuringCopy` of its own, for the few that need it.
 * `settled` says that no web font still to load can change the answer, so
 * a font's arrival leaves the measure out.
 */
export type Measured = {
	stage?: () => void;
	probe?: () => void | (() => void);
	write?: () => void;
	settled?: boolean;
} | void;
/** Reads the page, never writes it; what it returns runs once every measure has read. */
export type Measure = () => Measured;
export type Watch = (measure: Measure, ...elements: (Element | null)[]) => () => void;

/**
 * Runs every measure's reads, then every stage, every probe and what the
 * probes left, then every write. A measure that throws is reported and
 * skipped, so one broken card breaks only itself.
 */
export function runPass(measures: Iterable<Measure>) {
	const safely = <T>(run: () => T) => {
		try {
			return run();
		} catch (error) {
			reportError(error);
		}
	};
	const read = [...measures].map((measure) => safely(measure));
	for (const done of read) if (done?.stage) safely(done.stage);
	const left = read.map((done) => done?.probe && safely(done.probe));
	// Before the rest: with every staged copy still in, each layout of the
	// measurer cost as much as there were copies.
	measurer?.replaceChildren();
	for (const rest of left) if (typeof rest === 'function') safely(rest);
	for (const done of read) if (done?.write) safely(done.write);
}

/**
 * `watch` runs a measure whenever one of its elements changes size (the
 * observer's first call comes before the first paint), and again whenever
 * web fonts finish loading: a face changes every width, and a text may keep
 * its size while its lines break elsewhere. A face can start loading long
 * after the cards are in, when a text first needs it (a toast's weight), so
 * a measure that had all its faces (`settled`) is left out: a list of 500
 * titles was measured again for a weight none of them uses. `loadingdone`
 * says so everywhere but in WebKit, which never fires it; there a pass that
 * ran while a face was loading waits for `fonts.ready`, which elsewhere
 * follows the event and then runs nothing.
 */
export function createPass(
	Observer: typeof ResizeObserver,
	fonts?: Pick<FontFaceSet, 'addEventListener' | 'ready' | 'status'>
): { watch: Watch; afterPass: (place: () => void) => () => void } {
	const placers = new Set<() => void>();
	const measures = new Map<Element, Set<Measure>>();
	// Observed, the first delivery still to come.
	const fresh = new Set<Element>();
	const queued = new Set<Measure>();
	const observer = new Observer((entries) => {
		const due = new Set<Measure>();
		for (const { target } of entries) {
			fresh.delete(target);
			for (const measure of measures.get(target) ?? []) due.add(measure);
		}
		run(due);
	});
	const settled = new WeakSet<Measure>();
	const pass = (due: Iterable<Measure>) => {
		runPass(
			[...due].map((measure) => () => {
				const done = measure();
				if (done?.settled) settled.add(measure);
				else settled.delete(measure);
				return done;
			})
		);
		// `tick`: the writes are state, in the document once Svelte is done.
		if (placers.size) void tick().then(() => placers.forEach((place) => place()));
	};
	const runOpen = () => {
		const all = new Set([...measures.values()].flatMap((set) => [...set]));
		pass([...all].filter((measure) => !settled.has(measure)));
	};
	let waiting = false;
	let heard = false;
	fonts?.addEventListener('loadingdone', () => {
		heard = true;
		runOpen();
	});
	const run = (due: Iterable<Measure>) => {
		pass(due);
		if (waiting || fonts?.status !== 'loading') return;
		waiting = true;
		heard = false;
		void fonts.ready.then(() => {
			waiting = false;
			// Not `run`: Chromium's `ready` can still be the last, resolved
			// one here, and waiting on it again would never end.
			if (!heard) runOpen();
		});
	};
	// A measure attached again for elements that stay observed (new text, new
	// room for the marks) gets no delivery of its own: it runs after the
	// update that attached it, still before the frame paints, since
	// microtasks drain before the observer delivers.
	const request = (measure: Measure) => {
		queued.add(measure);
		if (queued.size > 1) return;
		queueMicrotask(() => {
			const due = [...queued];
			queued.clear();
			run(due);
		});
	};
	const watch: Watch = (measure, ...elements) => {
		const watched = elements.filter((element): element is Element => element !== null);
		for (const element of watched) {
			let set = measures.get(element);
			if (!set) {
				measures.set(element, (set = new Set()));
				observer.observe(element);
				fresh.add(element);
			}
			set.add(measure);
		}
		// Only a first delivery to every element is sure to run it.
		if (!watched.every((element) => fresh.has(element))) request(measure);
		return () => {
			queued.delete(measure);
			for (const element of watched) measures.get(element)?.delete(measure);
			// Unobserved once the update is done: an attachment that runs
			// again keeps its observation, rather than starting over with a
			// fresh delivery.
			queueMicrotask(() => {
				for (const element of watched) {
					if (measures.get(element)?.size !== 0) continue;
					measures.delete(element);
					fresh.delete(element);
					observer.unobserve(element);
				}
			});
		};
	};
	const afterPass = (place: () => void) => {
		placers.add(place);
		return () => void placers.delete(place);
	};
	return { watch, afterPass };
}

let shared: ReturnType<typeof createPass> | undefined;
const page = () => (shared ??= createPass(ResizeObserver, document.fonts));
/** The page's one pass, for every card of every overview grid. */
export const watch: Watch = (measure, ...elements) => page().watch(measure, ...elements);
/** Runs `place` after each pass, its writes in the document, before the frame paints. */
export const afterPass = (place: () => void) => page().afterPass(place);

let measurer: HTMLElement | undefined;
// What lays a text out, copied from the element: outside its card, a copy
// matches none of its container queries (`desk:`, `narrow-card:`). Not
// `display`: Chromium reports a clamped box's `-webkit-box` as `flow-root`,
// which clamps nothing (`look` sets it).
const TEXT = [
	'font-family',
	'font-size',
	'font-weight',
	'font-style',
	'font-stretch',
	'font-variant',
	'font-feature-settings',
	'font-variation-settings',
	'font-kerning',
	'font-optical-sizing',
	'font-synthesis',
	'line-height',
	'letter-spacing',
	'word-spacing',
	'text-transform',
	'text-indent',
	'text-align',
	'white-space',
	'white-space-collapse',
	'text-wrap',
	'text-wrap-mode',
	'text-wrap-style',
	'hyphens',
	'-webkit-hyphens',
	'hyphenate-character',
	'hyphenate-limit-chars',
	'overflow-wrap',
	'word-break',
	'line-break',
	'direction',
	'writing-mode',
	'box-sizing',
	'-webkit-box-orient',
	'-webkit-line-clamp',
	'line-clamp',
	'overflow',
	'padding-top',
	'padding-bottom',
	'padding-inline-start',
	'padding-inline-end',
	'width'
];

/**
 * A hidden copy of `element` in the page's off-flow measurer, whose changes
 * lay out only the measurer (`contain: strict`), never the overview. `look`
 * gives it the element's text layout, read in a measure's read phase. Made
 * in a pass's `stage`, which empties the measurer once its probes have read,
 * so no second title or link stays in the page between fits.
 */
export function stagedCopy(element: HTMLElement, deep = false): HTMLElement {
	if (!measurer?.isConnected) {
		measurer = document.createElement('div');
		measurer.setAttribute('aria-hidden', 'true');
		measurer.style.cssText =
			'position:absolute;top:0;left:0;width:0;height:0;overflow:hidden;visibility:hidden;contain:strict;pointer-events:none';
		document.body.append(measurer);
	}
	const copy = element.cloneNode(deep) as HTMLElement;
	copy.removeAttribute('id');
	copy.removeAttribute('class');
	copy.removeAttribute('style');
	for (const child of copy.querySelectorAll('[id]')) child.removeAttribute('id');
	measurer.append(copy);
	return copy;
}

/** A `stagedCopy` for `measure` alone, removed once it returns or throws. */
export function measuringCopy<T>(
	element: HTMLElement,
	deep: boolean,
	measure: (copy: HTMLElement) => T
): T {
	const copy = stagedCopy(element, deep);
	try {
		return measure(copy);
	} finally {
		copy.remove();
	}
}

/**
 * Whether every web font that draws `text` in `element` has loaded: then
 * no face that arrives later changes its lines (a measure's `settled`).
 */
export function fontsLoaded(element: Element, text: string): boolean {
	const { fontStyle, fontWeight, fontSize, fontFamily } = getComputedStyle(element);
	try {
		return document.fonts.check(`${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`, text);
	} catch {
		return false;
	}
}

/** The text layout of `element` as `cssText` for its copy; `room` overrides its inline-end padding. */
export function look(element: Element, room?: string) {
	const style = getComputedStyle(element);
	const props = TEXT.map((name) => {
		const value =
			name === 'padding-inline-end' && room !== undefined ? room : style.getPropertyValue(name);
		return value ? `${name}:${value}` : '';
	});
	const clamped = !['', 'none'].includes(style.getPropertyValue('-webkit-line-clamp'));
	return `position:absolute;top:0;left:0;margin:0;display:${clamped ? '-webkit-box' : 'block'};${props.filter(Boolean).join(';')}`;
}
