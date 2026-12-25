import { softKeyboard } from '#lib/visible-area.js';

/** Without a `scrollend` (older Safari), a scroll has settled once none came
 * for this long. */
const QUIET = 150;

/** The overview's search field, the one part of the plate that lifts it. */
const FIELD = 'overview-search';

/**
 * Room kept under the overview's results while a keyboard is up, apart
 * from a held card's: the lift folds the plate to its field line and
 * scrolls it under the top edge, and a page that shrank under it (the
 * fold, a new list swapping the grids, a short list) would clamp the
 * scroll and drop the plate.
 *
 * The plate stays under the top edge after a search, a tag or an
 * ingredient sent from the lifted field (`held`): the room holds on, so
 * the results start under it and a short list does not pull the page back
 * down. A scroll by hand (wheel or touch, not keys) lets go, and once it
 * settles the room under the screen goes too.
 */
export class TypingRoom {
	height = $state(0);
	#held = $state(false);
	#results: () => HTMLElement | undefined;

	constructor(results: () => HTMLElement | undefined) {
		this.#results = results;
		$effect(() => {
			if (!this.#held) return;
			const letGo = () => {
				this.#held = false;
				if (Reflect.has(window, 'onscrollend')) {
					window.addEventListener('scrollend', () => this.trim(), { once: true });
					return;
				}
				const settled = () => {
					window.removeEventListener('scroll', wait);
					this.trim();
				};
				const wait = () => {
					clearTimeout(timer);
					timer = setTimeout(settled, QUIET);
				};
				let timer = setTimeout(settled, QUIET);
				window.addEventListener('scroll', wait, { passive: true });
			};
			window.addEventListener('wheel', letGo, { passive: true, once: true });
			window.addEventListener('touchmove', letGo, { passive: true, once: true });
			return () => {
				window.removeEventListener('wheel', letGo);
				window.removeEventListener('touchmove', letGo);
			};
		});
	}

	/** The field takes the focus: a screen more under the results keeps the
	 * lift's room; the next list trims it. Called on the way down, before the
	 * field's own focus handler lifts. */
	lift(target: EventTarget | null) {
		const results = this.#results();
		if (softKeyboard.current && results && (target as Element | null)?.id === FIELD)
			this.height = Math.max(this.height, results.offsetHeight + window.innerHeight);
	}

	/** The focus left the plate: the room goes, unless the plate stands
	 * lifted at the top edge, where its scroll margin put it. */
	leave(plate: Element) {
		const top = plate.getBoundingClientRect().top;
		const margin = parseFloat(getComputedStyle(plate).scrollMarginTop) || 0;
		this.#held = softKeyboard.current && top >= -1 && top <= margin + 1;
		if (!this.#held) this.height = 0;
	}

	/** A new list is asked for: while the field has the focus, or the plate
	 * is held, the results keep the tallest height they had. */
	keep() {
		const results = this.#results();
		const typing = softKeyboard.current && document.activeElement?.id === FIELD;
		this.height =
			(typing || this.#held) && results ? Math.max(this.height, results.offsetHeight) : 0;
	}

	/** Shrinks the room to what holds the plate where it stands: the page
	 * ends at the screen's bottom, the bottom bar's clearance under the
	 * results counted. */
	trim() {
		const results = this.#results();
		if (!this.height || !results) return;
		const box = results.getBoundingClientRect();
		const under = document.documentElement.scrollHeight - scrollY - box.bottom;
		this.height = Math.min(this.height, Math.ceil(window.innerHeight - box.top - under));
	}
}
