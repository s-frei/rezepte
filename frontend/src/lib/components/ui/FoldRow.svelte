<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { tick, untrack, type Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { glides, leavePicture } from '#lib/ui/ease.js';
	import { foldRows } from '#lib/ui/fold-rows.js';
	import { scrollFades } from '#lib/ui/scroll-fades.svelte.js';

	let {
		open,
		ontoggle,
		pills,
		actions,
		watch,
		cap = 'row',
		labelledby,
		class: className = ''
	}: {
		/** Whether the row stands open; the owner keeps it, e.g. per card. It
		 * counts only while the pills run out of room. */
		open: boolean;
		/** "+N more" or "Less" was pressed. */
		ontoggle: () => void;
		/** The pills, each a direct child with `data-key`; one with `data-lead`
		 * leads the first line and never folds. Folded, a pill `hide` names
		 * is taken out of the flow (`invisible absolute!`). */
		pills: Snippet<[hide: (key: string) => boolean]>;
		/** Left of "Less" while open, e.g. a clear-all. */
		actions?: Snippet;
		/** Read to measure again when the pills change. */
		watch?: unknown;
		/** How tall the open group grows before its pills scroll inside, a
		 * half line peeking under the fade: `row` for a row of the search
		 * plate (twelve chips stand whole on a 320px phone), `sheet` for a
		 * focused card's sheet, which must leave the card in view. */
		cap?: 'row' | 'sheet';
		/** Names the pills' group, and the toggle after its own words, so
		 * two crowded rows never read as the same "+N more". */
		labelledby?: string;
		class?: string;
	} = $props();

	const uid = $props.id();
	let beyond = $state<string[]>([]);
	const crowded = $derived(beyond.length > 0);
	const unfolded = $derived(open && crowded);
	let capped = $state(false);
	// Where the toggle stands when folded: the second line's right end.
	let place = $state({ left: 0, top: 0 });
	let toggleEl = $state<HTMLElement>();
	let body = $state<HTMLElement>();

	/** Folding, the row leaves a picture of its open lines, which the box
	 * closes over (`glides`). One button both ways, so the keyboard keeps
	 * its focus. */
	function toggle() {
		if (unfolded && body) leavePicture(body);
		ontoggle();
	}

	function measure(el: HTMLElement) {
		void watch;
		// Once the toggle is bound, to observe it: its width is room taken.
		void toggleEl;
		const open = unfolded;
		const update = () => {
			const style = getComputedStyle(el);
			// Read, never assumed: rem-based, so 200% text measures true.
			const gap = parseFloat(style.columnGap) || 0;
			const pad = parseFloat(style.paddingLeft) || 0;
			// Folded, two lines, the toggle at the second one's right end; a
			// pill that does not fit is left out for the narrower ones after it
			// (`foldRows`). Read from the pills' own widths, so the fold is the
			// same open or folded.
			const items = ([...el.children] as HTMLElement[]).filter((child) => child.dataset.key);
			const lead = el.querySelector<HTMLElement>(':scope > [data-lead]');
			const widths = [
				...(lead ? [lead.offsetWidth] : []),
				...items.map((item) => item.offsetWidth)
			];
			const toggleWidth = toggleEl?.offsetWidth ?? 0;
			const keys = foldRows(widths, el.clientWidth - 2 * pad, toggleWidth, gap).map(
				(i) => items[lead ? i - 1 : i].dataset.key as string
			);
			// Its own height also while the group glides taller than its lines:
			// `content-start` keeps them from stretching.
			const height = items[0]?.offsetHeight ?? 0;
			// Two lines high from the first frame, the second kept for the
			// toggle even when no pill stands on it; set here rather than
			// through state: a page reading the layout in the same update (the
			// tick row's focused card holding its place) must not see every pill.
			el.style.height = open || !keys.length ? '' : `${2 * (height + pad) + gap}px`;
			capped = el.scrollHeight > el.clientHeight + 1;
			// The toggle is one height in every row, centered on the second
			// line whatever the pills' own height.
			const toggleHeight = toggleEl?.offsetHeight ?? height;
			const next = {
				left: el.clientWidth - pad - toggleWidth,
				top: pad + height + gap + (height - toggleHeight) / 2
			};
			if (next.left !== place.left || next.top !== place.top) place = next;
			if (keys.join() === beyond.join()) return;
			// No longer crowded, "Less" and the actions go: the focus they hold
			// goes to the last pill rather than falling to the page.
			const handOn = !keys.length && !!toggleEl?.parentElement?.contains(document.activeElement);
			beyond = keys;
			if (!handOn) return;
			void tick().then(() => {
				const last = items.at(-1);
				const target = last?.matches('button, [href]')
					? last
					: last?.querySelector<HTMLElement>('button, [href]');
				target?.focus({ preventScroll: true });
			});
		};
		untrack(update);
		const observer = new ResizeObserver(update);
		// The toggle too: its count changes its width, and with it the room left.
		for (const child of [el, ...el.children, ...(toggleEl ? [toggleEl] : [])]) {
			observer.observe(child);
		}
		return () => observer.disconnect();
	}

	const hide = (key: string) => !unfolded && beyond.includes(key);
	const caps = { row: 'max-h-86.5 lg:max-h-52', sheet: 'max-h-[min(--spacing(51),25dvh)]' };
</script>

<!-- Folded, the toggle closes the second line at its right end; opened, the
     pills wrap onto as many lines as they need, up to the cap, scrolling
     inside it under a fade, and "Less" stands under them in that corner. -->
<div {@attach glides()} class="relative min-w-0 {className}">
	<div bind:this={body} class="relative flex min-w-0 flex-col">
		<!-- The fades only while open: folded, the group clips on purpose. It
		     clips only then, or a chip on its way up from a line that goes was
		     cut, and never by `overflow-hidden`, which a focus still scrolls:
		     one handed to that chip pushed the first line out of view. -->
		<div
			class="scroll-fades relative flex min-w-0 flex-col [--fade-ground:var(--color-background)] {unfolded
				? ''
				: 'before:hidden after:hidden'}"
		>
			<div
				{@attach measure}
				{@attach scrollFades(() => unfolded)}
				id="{uid}-pills"
				role={labelledby ? 'group' : undefined}
				aria-labelledby={labelledby}
				class="relative flex min-w-0 flex-wrap content-start gap-2 p-1 {unfolded
					? caps[cap]
					: crowded
						? 'overflow-clip'
						: ''} {unfolded && capped ? 'overflow-y-auto overscroll-contain' : ''}"
			>
				{@render pills(hide)}
			</div>
		</div>
		<div class={unfolded ? 'mx-1 mb-1 flex items-center justify-end gap-1.5' : 'contents'}>
			{#if unfolded}{@render actions?.()}{/if}
			<!-- eslint-disable-next-line design/raw-button-look -- the fold toggle is the row's own pill, muted so it does not read as one of its pills -->
			<button
				bind:this={toggleEl}
				id="{uid}-toggle"
				type="button"
				aria-expanded={unfolded}
				aria-controls="{uid}-pills"
				aria-labelledby={labelledby ? `${uid}-toggle ${labelledby}` : undefined}
				onclick={toggle}
				style:left={unfolded ? undefined : `${place.left}px`}
				style:top={unfolded ? undefined : `${place.top}px`}
				class="relative z-10 inline-flex h-10 shrink-0 items-center gap-1.5 rounded-pill border border-border bg-surface px-3.5 text-body-sm font-medium whitespace-nowrap text-text-muted transition-colors after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary {unfolded
					? ''
					: 'absolute!'} {crowded ? '' : 'invisible'}"
			>
				{unfolded ? m.fold_less() : m.fold_more({ count: beyond.length })}<ChevronDown
					class="size-4 transition-transform motion-reduce:transition-none {unfolded
						? 'rotate-180'
						: ''}"
					aria-hidden="true"
				/>
			</button>
		</div>
	</div>
</div>
