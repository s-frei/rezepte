import { prefersReducedMotion } from 'svelte/motion';
import { currentSection, isAtBottom, nextBand, stillPinned } from './section-spy';

/**
 * Room for what is pinned over a section on a phone: the 60px `EditorBar`
 * and the card's `scroll-mt-4`. Where a section counts as read past.
 */
const PINNED = 76;

/**
 * An editor's section spy: which of its sections (`section[id]` inside the
 * node `track` is attached to, in `order`) the reader is in, for the rail
 * and `EditorBar`, and how far through it. A jump from the nav or to an
 * error steers it, so the sections passed on the way do not take over.
 */
export class SectionTracker {
	/** Id of the current section. */
	active = $state('');
	/** How far the reader is through `active`, 0 to 1: the segments under the name in `EditorBar`. */
	progress = $state(0);

	#order: string[];
	// True while a smooth scroll started by the app is running. The sections
	// it passes on the way would otherwise take the highlight away from the
	// one that was picked.
	#steering = false;
	#steeringTimer: ReturnType<typeof setTimeout> | undefined;
	// Where the window came to rest after that scroll: the picked section
	// keeps the highlight until the reader scrolls away from here (see
	// `stillPinned`).
	#pinnedAt: number | null = null;

	constructor(order: string[]) {
		this.#order = order;
		this.active = order[0];
	}

	/**
	 * Hands the nav back to the scroll position once the page has been quiet
	 * for `ms`. `scrollend` normally does that first; this covers a pick of
	 * the section already in place (no scroll, so no `scrollend`) and
	 * browsers without the event.
	 */
	#releaseAfter(ms: number) {
		clearTimeout(this.#steeringTimer);
		this.#steeringTimer = setTimeout(() => this.#endSteering(), ms);
	}

	#endSteering() {
		clearTimeout(this.#steeringTimer);
		if (this.#steering) {
			this.#steering = false;
			this.#pinnedAt = window.scrollY;
		}
	}

	/**
	 * Names section `id` in the nav now and holds it there while a scroll
	 * started by the app carries the page to it, so the sections passed on
	 * the way - or one that only ends up in the spy band - do not take over.
	 */
	steer = (id: string) => {
		this.active = id;
		this.#steering = true;
		this.#pinnedAt = null;
		this.#releaseAfter(300);
	};

	/** Scrolls to section `id` and names it at once. */
	scrollTo = (id: string) => {
		this.steer(id);
		document.getElementById(id)?.scrollIntoView({
			behavior: prefersReducedMotion.current ? 'auto' : 'smooth',
			block: 'start'
		});
		// Also for a pick with nothing to scroll, which fires no scroll events.
		this.measure();
	};

	/**
	 * Sets `progress`: how much of the current section has passed under
	 * `EditorBar`'s bottom edge. At the foot of the page every section is as
	 * read as it will get.
	 */
	measure = () => {
		const section = document.getElementById(this.active);
		if (!section) {
			return;
		}
		const atBottom = isAtBottom({
			innerHeight: window.innerHeight,
			scrollY: window.scrollY,
			scrollHeight: document.documentElement.scrollHeight
		});
		const passed = PINNED - section.getBoundingClientRect().top;
		this.progress = atBottom ? 1 : Math.min(1, Math.max(0, passed / section.offsetHeight));
	};

	/** An attachment for the form: keeps the nav in step with what the reader has scrolled to. */
	track = (node: HTMLElement) => {
		// Every section inside the band right now, carried across callbacks
		// (see `nextBand`), each a new set. Nothing renders from it.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole, never mutated
		let inBand: ReadonlySet<string> = new Set();
		// Read once: crossing the breakpoint mid-edit is rare enough not to
		// rebuild the observer for.
		const phone = !window.matchMedia('(min-width: 768px)').matches;

		const update = () => {
			if (this.#steering) {
				return;
			}
			if (stillPinned(this.#pinnedAt, window.scrollY)) {
				return;
			}
			this.#pinnedAt = null;
			this.active = currentSection(
				this.#order,
				inBand,
				isAtBottom({
					innerHeight: window.innerHeight,
					scrollY: window.scrollY,
					scrollHeight: document.documentElement.scrollHeight
				}),
				this.active
			);
		};

		const observer = new IntersectionObserver(
			(entries) => {
				inBand = nextBand(
					inBand,
					entries.map((entry) => ({ id: entry.target.id, isIntersecting: entry.isIntersecting }))
				);
				update();
			},
			// Only the band just under the top bar counts as "current", so the
			// section the user is reading wins over the ones below it. On a
			// phone that band starts under `EditorBar`, or the last strip of a
			// card hidden behind it would still name the bar.
			{ rootMargin: `-${phone ? PINNED : 80}px 0px -60% 0px` }
		);
		for (const section of node.querySelectorAll('section[id]')) {
			observer.observe(section);
		}

		let frame = 0;
		// The observer alone never sees the page reach its end, which is the
		// only way the short last section can become current.
		const onScroll = () => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(this.measure);
			if (this.#steering) {
				this.#releaseAfter(150);
				return;
			}
			update();
		};
		const onScrollEnd = () => this.#endSteering();
		window.addEventListener('scroll', onScroll, { passive: true });
		window.addEventListener('scrollend', onScrollEnd);

		return () => {
			observer.disconnect();
			window.removeEventListener('scroll', onScroll);
			window.removeEventListener('scrollend', onScrollEnd);
			clearTimeout(this.#steeringTimer);
			cancelAnimationFrame(frame);
		};
	};
}
