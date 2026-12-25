<script lang="ts">
	import type { Snippet } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import type { HTMLAttributes } from 'svelte/elements';

	let {
		frame = '',
		fade,
		children,
		...rest
	}: HTMLAttributes<HTMLDivElement> & {
		/** Classes for the positioned box around the scroller (margins, sizing). */
		frame?: string;
		/** Gradient start color, e.g. `from-background`; must match what is behind the row. */
		fade: string;
		children: Snippet;
	} = $props();

	let start = $state(false);
	let end = $state(false);
	// A classic scrollbar takes room below the content; the fades stop above it.
	let bar = $state(0);
	/** A fade's width (`w-6`). */
	const FADE = 24;

	function measure(el: HTMLElement) {
		start = el.scrollLeft > 1;
		end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
		bar = el.offsetHeight - el.clientHeight;
	}

	/** The items in the row, looking through `display: contents` wrappers. */
	function items(parent: Element): Element[] {
		return [...parent.children].flatMap((child) =>
			getComputedStyle(child).display === 'contents' ? items(child) : [child]
		);
	}

	function observe(el: HTMLElement) {
		measure(el);
		// The items too: one that changes width changes the width to scroll
		// without resizing the scroller, and so does a new one. A change starts
		// the watch over, so removed items are let go.
		const observer = new ResizeObserver(() => measure(el));
		const watch = () => [el, ...items(el)].forEach((item) => observer.observe(item));
		watch();
		const mutations = new MutationObserver(() => (observer.disconnect(), watch(), measure(el)));
		mutations.observe(el, { childList: true, subtree: true });
		// A browser leaves a focused item where it is while any of it shows,
		// even under a fade; this brings it in whole, clear of it. A frame
		// later: WebKit's own scroll to the focus came after `focusin` and
		// cut a smooth scroll started there short.
		const reveal = (event: FocusEvent) => {
			const item = event.target;
			if (!(item instanceof Element)) return;
			requestAnimationFrame(() => {
				if (el.scrollWidth <= el.clientWidth || document.activeElement !== item) return;
				const view = el.getBoundingClientRect();
				const box = item.getBoundingClientRect();
				const by =
					box.left < view.left + FADE
						? box.left - view.left - FADE
						: Math.max(0, box.right - view.right + FADE);
				if (by === 0) return;
				const left = Math.max(0, Math.min(el.scrollLeft + by, el.scrollWidth - el.clientWidth));
				el.scrollTo({ left, behavior: prefersReducedMotion.current ? 'instant' : 'smooth' });
			});
		};
		el.addEventListener('focusin', reveal);
		return () => {
			observer.disconnect();
			mutations.disconnect();
			el.removeEventListener('focusin', reveal);
		};
	}

	const edge = 'pointer-events-none absolute top-0 transition-opacity';
</script>

<!-- A row that scrolls sideways fades out only on the side that hides more
     items. Overlays rather than a mask: a mask would fade the scrollbar too. -->
<div class="relative {frame}">
	<div {...rest} onscroll={(event) => measure(event.currentTarget)} {@attach observe}>
		{@render children()}
	</div>
	<div
		class="{edge} left-0 w-6 bg-linear-to-r {fade} {start ? 'opacity-100' : 'opacity-0'}"
		style:bottom="{bar}px"
	></div>
	<div
		class="{edge} right-0 w-6 bg-linear-to-l {fade} {end ? 'opacity-100' : 'opacity-0'}"
		style:bottom="{bar}px"
	></div>
</div>
