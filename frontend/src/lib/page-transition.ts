import type { OnNavigate } from '$app/navigation';

const OVERVIEW = '/';
const DETAIL = '/recipes/[slug]';

/** The two sides of the lists place, which swap without a transition. */
const SIDES = ['/lists', '/plans'];

/** The view-transition name the overview card's photo and the detail cover share. */
const COVER = 'recipe-cover';

/** The scrim and text over the card's photo (`data-cover-over`), which slide on their own. */
const OVER = 'recipe-cover-over';

/**
 * A drawn cover (no photo) glides as two: its cloth box and its drawing.
 * Under one name the text card and the recipe's 4:3 cover crossfaded as two
 * different pictures, a half-clear cloth with two pots in it.
 */
const CLOTH = 'recipe-cloth';
const ART = 'recipe-art';

/**
 * The photo that stands for the recipe on this page: the card's photo on the
 * overview (`data-cover` carries the slug), the gallery's cover on the
 * detail page. Only a rendered one counts - the detail page keeps a phone
 * and a desktop gallery and hides one - and on the overview only one on
 * screen: a card scrolled away has nowhere visible to glide from or to.
 * The phone's detail photo is sticky and never scrolls away; the page slides
 * over it instead, so there it counts only while its middle is not covered.
 */
function cover(route: string | null | undefined, slug: string): HTMLElement | null {
	const selector =
		route === OVERVIEW
			? `[data-cover="${CSS.escape(slug)}"]`
			: route === DETAIL
				? '[data-cover]'
				: null;
	if (!selector) {
		return null;
	}
	for (const el of document.querySelectorAll<HTMLElement>(selector)) {
		const box = el.getBoundingClientRect();
		if (
			box.width > 0 &&
			box.bottom > 0 &&
			box.top < window.innerHeight &&
			// The phone's sticky photo counts until the sheet reaches its middle.
			(sheetOver(el)?.top ?? Infinity) > (box.top + box.bottom) / 2
		) {
			return el;
		}
	}
	return null;
}

/**
 * The recipe page's sheet (`data-recipe-sheet`) when it can lie over `el`:
 * on a phone it slides over the sticky photo. Measured, not hit-tested: while
 * a view transition is pending every hit lands on the document itself.
 */
function sheetOver(el: HTMLElement): DOMRect | null {
	const sheet = document.querySelector('[data-recipe-sheet]');
	return sheet && !sheet.contains(el) ? sheet.getBoundingClientRect() : null;
}

/** The strip of `el`'s foot the sheet covers, in px (features/cooking.mdx). */
function footCovered(el: HTMLElement): number {
	const sheet = sheetOver(el);
	return sheet ? Math.max(0, el.getBoundingClientRect().bottom - sheet.top) : 0;
}

/**
 * `el`'s four corner radii, as `border-radius` takes them: on the overview
 * the card's, whose rounding clips the photo - at the photo's foot only
 * where it is the card's foot too, not above a search's finds.
 */
function corners(el: HTMLElement): string {
	const card = el.closest<HTMLElement>('[data-card]');
	const style = getComputedStyle(card ?? el);
	const foot =
		!card || Math.abs(el.getBoundingClientRect().bottom - card.getBoundingClientRect().bottom) < 1;
	return [
		style.borderTopLeftRadius,
		style.borderTopRightRadius,
		foot ? style.borderBottomRightRadius : '0px',
		foot ? style.borderBottomLeftRadius : '0px'
	].join(' ');
}

/**
 * The gliding photo's corners turn from the card's into the cover's as it
 * glides: the group rounds them, from the card's to the cover's. The card's
 * photo is square (the card clips it); the cover keeps its own corners,
 * never larger than the group's on the way. Setting the live element's radius
 * to 0 for the glide showed in Safari as a square frame before and after it.
 */
function round(name: string, from: string, to: string): void {
	const pseudoElement = `::view-transition-group(${name})`;
	const root = document.documentElement;
	const group = getComputedStyle(root, pseudoElement);
	root.animate([{ borderRadius: from }, { borderRadius: to }], {
		duration: parseFloat(group.animationDuration) * 1000,
		easing: group.animationTimingFunction,
		fill: 'both',
		pseudoElement
	});
}

/**
 * Holds `style` on one part of the transition. Never as a custom property on
 * the root, which every element inherits: Safari then styles the whole page
 * again, 40ms each time on a list of 60 cards. Cancel it with the
 * transition: it would dress the next one's part of that name too.
 */
function hold(pseudoElement: string, style: Record<string, string>): Animation {
	return document.documentElement.animate([style, style], { fill: 'both', pseudoElement });
}

/** The newest page transition: only it may clear the root's state. */
let current: ViewTransition | null = null;

export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Waits for the new page's photo to be there and painted: the overview
 * fetches its cards after it mounts, and a cover still decoding would glide
 * in as an empty box. The old page stays on screen meanwhile, so the wait
 * is capped at what still reads as an answer to the tap, and over once the
 * cards are there without the recipe's. Only a back or forward (`returns`)
 * scrolls to its place after that, which may bring one in. Polled with timers:
 * the browser does not render, and so runs no animation frames, while a
 * view transition's update is pending.
 */
async function arrived(route: string, slug: string, returns: boolean): Promise<HTMLElement | null> {
	const missing = () =>
		route === OVERVIEW &&
		document.querySelector('main [data-card]') !== null &&
		!(returns && document.querySelector(`[data-cover="${CSS.escape(slug)}"]`));
	const deadline = performance.now() + 400;
	let el = cover(route, slug);
	while (!el && !missing() && performance.now() < deadline) {
		await wait(16);
		el = cover(route, slug);
	}
	const img = el instanceof HTMLImageElement ? el : el?.querySelector('img');
	if (img) {
		await Promise.race([img.decode().catch(() => {}), wait(deadline - performance.now())]);
	}
	return el;
}

/**
 * Marks the root for app.css, and whether an open dialog covers the page: read
 * before each of the two pictures the browser takes, the only times it asks
 * for names. A dialog that opens later ends the transition (Overlay.svelte).
 * Covered is an attribute of its own, touched only under a dialog: its rule
 * ends in `*`, so every change to the attribute it reads restyles every
 * element, and as a value of `data-page-transition` it did so twice per
 * recipe opened from a long list.
 */
function markPageTransition(): void {
	const root = document.documentElement;
	root.dataset.pageTransition = '';
	root.toggleAttribute('data-page-covered', !!document.querySelector('[data-dialog-overlay]'));
}

/**
 * Turns a navigation between two pages into a view transition: the old page
 * fades into the new one (`data-page-transition` times it in app.css), and
 * between the overview and a recipe the card's photo becomes the recipe's
 * cover, there and back. Returned from `onNavigate`, so SvelteKit swaps the
 * page inside the transition's update.
 *
 * Not for a change of the query on the same page (the overview's filters
 * have their own), not under reduced motion, and not for a back or forward
 * on a touch screen, whose swipe already draws a page sliding away - unless
 * the app's own back button (`back`) asked for it.
 */
export function pageTransition(navigation: OnNavigate): Promise<void> | undefined {
	const tapped = backTapped;
	backTapped = false;
	if (held) {
		return held;
	}
	const transition = transitionFor(navigation, tapped);
	if (transition) {
		const settled = navigation.complete.then(
			() => {},
			() => {}
		);
		held = settled;
		void settled.then(() => {
			if (held === settled) held = null;
		});
	}
	return transition;
}

/**
 * Settles once the navigation a view transition holds in `onNavigate` is
 * over. The browser pictures the old page before it runs the update, and a
 * back that arrives in that gap starts a newer navigation - but SvelteKit
 * still renders the held one once its `onNavigate` promise resolves, and only
 * then drops it as superseded, so the recipe was drawn over the list the
 * back had already shown. A navigation that starts meanwhile waits for this,
 * so it renders last; it gets no transition of its own. SvelteKit's bug is
 * sveltejs/kit#17492, fixed by sveltejs/kit#17302; once a release carries
 * that, `held` can go, and `back while the recipe still opens shows the list`
 * in e2e/recipes-overview.test.ts says whether the fix alone holds.
 */
let held: Promise<void> | null = null;

/**
 * Set by `back` for the popstate it causes: a tap on the app's back button
 * draws no slide of its own, so on a touch screen it still gets the
 * transition a swipe goes without. Without it the overview showed bare for a
 * frame before its cards arrived.
 */
let backTapped = false;

/** `history.go(-steps)` for the app's own back button, with the page transition. */
export function back(steps = 1): void {
	backTapped = true;
	history.go(-steps);
}

function transitionFor(navigation: OnNavigate, tapped: boolean): Promise<void> | undefined {
	const from = navigation.from;
	const to = navigation.to;
	if (
		!('startViewTransition' in document) ||
		!from?.route.id ||
		!to?.route.id ||
		from.route.id === to.route.id ||
		// Settings to settings is a tab change: the heading and the navigation
		// stay, only the card beside them changes, and the whole page fading
		// through read as a fresh load. The pill glides on its own.
		(from.route.id.startsWith('/settings') && to.route.id.startsWith('/settings')) ||
		// Lists and plans are the two sides of one place under one head: a
		// fade took the title and the switch along and read as a reload.
		(SIDES.includes(from.route.id) && SIDES.includes(to.route.id)) ||
		window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
		(navigation.type === 'popstate' && !tapped && window.matchMedia('(pointer: coarse)').matches)
	) {
		return undefined;
	}
	const slug = (from.route.id === DETAIL ? from : to).params?.slug;
	const pair =
		slug !== undefined &&
		((from.route.id === OVERVIEW && to.route.id === DETAIL) ||
			(from.route.id === DETAIL && to.route.id === OVERVIEW));
	const named: (HTMLElement | SVGElement)[] = [];
	// Names `el` for the glide; `data-glide` marks it for the CSS that
	// changes a named part (app.css), which reads no inline style.
	const glide = (el: HTMLElement | SVGElement, name: string) => {
		el.style.setProperty('view-transition-name', name);
		el.setAttribute('data-glide', '');
		named.push(el);
	};
	const unglide = () => {
		for (const el of named) {
			el.style.removeProperty('view-transition-name');
			el.removeAttribute('data-glide');
		}
	};
	// Each side's corners, read before `name` squares them (see `corners`).
	const radii: string[] = [];
	let drawn = false;
	const root = document.documentElement;
	const name = (side: 'old' | 'new', el: HTMLElement | null) => {
		if (!el) return;
		const art = el.querySelector<SVGElement>('[data-motif]');
		radii.push(corners(el));
		glide(el, art ? CLOTH : COVER);
		// The card the photo leaves a hole in shows the waiting tint there.
		const card = el.closest<HTMLElement>('[data-card]');
		if (card) {
			card.setAttribute('data-glide', '');
			named.push(card);
		}
		if (!art) return;
		drawn = true;
		glide(art, ART);
		// The text card's cloth has no ground of its own (the card wears the tint),
		// so only the recipe page's cloth is pictured (app.css).
		if (card) root.dataset.cardCloth = side;
	};

	/** What the transition's parts wear, once they are there (`hold`). */
	const parts: [string, Record<string, string>][] = [];
	let worn: Animation[] = [];
	/**
	 * Names the scrim and text over `el` when it is a card's photo: they
	 * vanish as the photo leaves the card and slide up into it once the photo
	 * has landed (app.css), rather than pop in over it at the glide's end;
	 * the corner chips (`data-cover-chip`) with them.
	 * Rounded at the foot like the card when they end where it does.
	 */
	const over = (el: HTMLElement | null) => {
		const card = el?.closest<HTMLElement>('[data-card]');
		const box = card?.querySelector<HTMLElement>('[data-cover-over]');
		if (!card || !box) return;
		const foot = corners(box).split(' ')[3];
		parts.push([`::view-transition-group(${OVER})`, { borderRadius: `0 0 ${foot} ${foot}` }]);
		glide(box, OVER);
		// The star and the tasty mark follow the scrim, fading in.
		for (const [i, chip] of card.querySelectorAll<HTMLElement>('[data-cover-chip]').entries()) {
			glide(chip, `${OVER}-chip-${i}`);
		}
	};
	/** Sets the covered strip of the photo on one side of the glide. */
	const lip = (side: 'old' | 'new', el: HTMLElement | null) => {
		const px = el ? footCovered(el) : 0;
		if (px > 0) parts.push([`::view-transition-${side}(${COVER})`, { '--lip': `${px}px` }]);
	};

	return new Promise((resolve) => {
		if (pair) {
			const el = cover(from.route.id, slug);
			name('old', el);
			over(el);
			lip('old', el);
		}
		markPageTransition();
		const transition = document.startViewTransition(async () => {
			resolve();
			await navigation.complete;
			// Only a pair the old page started can be finished on the new one.
			if (named.length) {
				unglide();
				const target = await arrived(to.route.id!, slug!, navigation.type === 'popstate');
				root.toggleAttribute('data-cover-leaves', !target);
				name('new', target);
				over(target);
				lip('new', target);
			}
			markPageTransition();
		});
		current = transition;
		// An aborted navigation rejects the update (`navigation.complete`), and
		// with it `updateCallbackDone` and `ready`; the page still changes, and
		// unhandled the rejection surfaced as "navigation aborted".
		transition.updateCallbackDone.catch(() => {});
		transition.ready
			.then(() => {
				worn = parts.map(([part, style]) => hold(part, style));
				if (radii.length) round(drawn ? CLOTH : COVER, radii[0], radii[1] ?? radii[0]);
			})
			.catch(() => {});
		transition.finished
			.catch(() => {})
			.finally(() => {
				for (const style of worn) style.cancel();
				// A transition that skipped this one has set the root up for itself.
				if (current === transition) {
					delete root.dataset.pageTransition;
					root.removeAttribute('data-page-covered');
					delete root.dataset.coverLeaves;
					delete root.dataset.cardCloth;
				}
				unglide();
			});
	});
}
