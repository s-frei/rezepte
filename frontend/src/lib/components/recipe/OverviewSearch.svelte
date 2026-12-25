<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { slide, type TransitionConfig } from 'svelte/transition';
	import { m } from '#lib/paraglide/messages.js';
	import { plateLayout, type PlateLayout } from '#lib/recipe/plate-layout.js';
	import { cssMs, glidePace, glides, glideTiming, leavePicture } from '#lib/ui/ease.js';
	import { plateSurface } from '#lib/ui/plate.js';

	type Fold = PlateLayout['fold'];

	let {
		field,
		tools,
		measure,
		size,
		scope,
		deck,
		slot,
		attached = false,
		still = false,
		fieldOnly = false,
		fold = $bindable(0)
	}: {
		/** The search field; the plate says where its suggestions hang. What
		 * changes with `fieldOnly`, chips and text, is its `data-line`. */
		field: Snippet<[{ listClass: string; onlift: () => Promise<void> }]>;
		/** Filters and sort, folded as far as `fold` says: 0 every label,
		 * 1 the sort as its icon, 2 Filters too, 3 the sort in the filter
		 * panel. */
		tools: Snippet<[{ fold: Fold }]>;
		/** The same tools at a fold, for the plate's measuring copy: inert,
		 * hidden, never focused, so it binds nothing and takes no ids. */
		measure: Snippet<[{ fold: Fold }]>;
		/** The card size control. */
		size: Snippet;
		/** A cell between the tools and the card size: the scope switch.
		 * `compact` on a line of its own, where a phone's width leaves no
		 * room for its icons; the measuring copy takes it whole, so the fold
		 * never depends on it. */
		scope?: Snippet<[{ compact: boolean }]>;
		/** What narrows the grid, in the tray at the plate's foot. */
		deck?: Snippet;
		/** What the search brought up, under the deck: the "Already at
		 * home" row. */
		slot?: Snippet;
		/** Whether a foot hangs from the plate (a focused card's missing
		 * items): the page draws it, sticky, which it could not be inside
		 * the plate; the plate squares its bottom to meet it. */
		attached?: boolean;
		/** Whether the plate changes at once: until the first list is shown,
		 * as nothing moves on arrival, and while the page's glide pictures
		 * the whole document, whose new picture must show the tray where it
		 * ends. */
		still?: boolean;
		/** Only the field, the scope and the card size (the collections
		 * scope): the tools, the field's chips and the tray fold away in
		 * one fold. The measuring copy keeps the tools, so the plate's fold,
		 * the scope and the card size stay where they are. */
		fieldOnly?: boolean;
		/** How far the plate folded its tools, for the page to pick its deck. */
		fold?: Fold;
	} = $props();

	let layout = $state<PlateLayout | null>(null);
	const oneLine = $derived(layout?.lines !== 2);
	const folds: Fold[] = [0, 1, 2, 3];

	/** Folded to its field line while a keyboard is up. */
	let typing = $state(false);

	// The suggestions drop from the field line, the plate's full width over
	// its border: the plate opening downward, over whatever lies under it. A
	// second line, the tray or a foot would show through a gap, so the list
	// joins the field line; with nothing under that line, or all of it folded
	// away while typing, the list hangs under the plate with a gap.
	const tray = $derived(!!(deck || slot) && !fieldOnly);
	const listClass = $derived(
		typing || (oneLine && !tray && !attached)
			? '-inset-x-px top-full mt-1.5'
			: '-inset-x-px top-full rounded-t-none'
	);

	/** The app's glide, which every fold of the plate takes; at once under
	 * reduced motion and while `still`. */
	function pace(node: HTMLElement) {
		const glide = glidePace(node);
		return still ? { ...glide, duration: 0 } : glide;
	}

	/** Every change of the tray - the tray itself, its deck, its slot -
	 * folds by height, whatever made it: a tag picked, the last chip
	 * removed, a card taking the slot as its foot, or a scope that hides
	 * the tray (`fieldOnly`). A share of the height the content has at the
	 * moment, never a height read at the start: a row that comes back open
	 * (`FoldRow`) finds its lines only once it stands, and the plate would
	 * glide to the folded row's height and jump the rest. It is a drawer
	 * behind the field: what folds hangs from the moving edge, whole and at
	 * full strength until the field's line covers it. Fading with the height,
	 * the rows were gone half way and an empty box closed after them. The row
	 * hangs there too (`content-end`): a share under 1fr leaves it shorter
	 * than its box. The box is a grid at rest too (`drawer`): Firefox takes no
	 * `display` from keyframes, and it stood open until it was gone. */
	const drawer = 'grid grid-cols-[minmax(0,1fr)] content-end items-end';
	function trayFold(node: HTMLElement): TransitionConfig {
		// The slot handing its row to the foot, or taking it back, is the
		// same row moving: it changes places at once, so a focused card and
		// the one let go of stay where they are.
		// Asked at every start: Svelte keeps the options of a fold under way,
		// and a row handed over while it still opened folded shut from there.
		const { duration, easing } = pace(node);
		return {
			get duration() {
				return attached !== wasAttached && fieldOnly === wasFieldOnly ? 0 : duration;
			},
			easing,
			css: (t) => `grid-template-rows: minmax(0, ${t}fr); overflow: clip`
		};
	}

	/** The tools' cell gives its width to the field, or takes it back. */
	const toolFold = (node: HTMLElement) => slide(node, { axis: 'x', ...pace(node) });

	// `attached` and `fieldOnly` as the last update left them: transitions
	// start inside the update, before this effect.
	let wasAttached = untrack(() => attached);
	let wasFieldOnly = untrack(() => fieldOnly);
	$effect(() => {
		wasAttached = attached;
		wasFieldOnly = fieldOnly;
	});

	/** The tools at the fold in use, in the measuring copy. */
	let toolsCopy: Element | undefined;
	/** Holds the chips on the lines they end on, while the tools unfold. */
	let lineHold: Animation | undefined;

	// A turn of `fieldOnly` with chips in the field: what stood there leaves a
	// picture that fades, and what comes stands in its place from the start,
	// fading in, while the well glides to its height (`glides`). A turn back
	// halfway finds what returns still fading, and takes over from there.
	$effect.pre(() => {
		if (fieldOnly === wasFieldOnly) return;
		const line = untrack(() => well)?.querySelector<HTMLElement>('[data-line]');
		if (!line) return;
		const chips = () => !!line.querySelector('[data-token]');
		const had = chips();
		const fading = line.parentElement!.querySelector('[data-line][inert]:last-child');
		const from = fading ? +getComputedStyle(fading).opacity : 0;
		const picture = leavePicture(line, 0.5);
		void tick().then(() => {
			lineHold?.cancel();
			if (!picture) return;
			if (!had && !chips()) return picture.cancel();
			for (const fade of fading?.getAnimations() ?? []) fade.cancel();
			const { duration } = glideTiming(line);
			line.animate({ opacity: [from, from, 1, 1], offset: [0, 0.1, 0.6, 1] }, duration);
			if (chips()) holdLine(line);
		});
	});

	/** Lays the chips out at the width the field ends at, the tools back at
	 * theirs: as those took their width, one chip after the other jumped a
	 * line. `!important` outranks the fold the tools are in. */
	function holdLine(line: HTMLElement) {
		const cell = plate?.querySelector<HTMLElement>('[data-tools]');
		// Without the room the copy keeps for a count that is not there.
		const spare = toolsCopy?.querySelector<HTMLElement>('[data-spare]')?.offsetWidth ?? 0;
		const tools = (toolsCopy?.getBoundingClientRect().width ?? 0) - spare;
		cell?.style.setProperty('min-width', `${tools}px`, 'important');
		const width = `${line.offsetWidth}px`;
		cell?.style.removeProperty('min-width');
		lineHold = line.animate({ width: [width, width], flex: ['none', 'none'] }, glideTiming(line));
	}

	let plate = $state<HTMLElement>();
	let well = $state<HTMLElement>();

	/** Folds to the field line and lifts the plate under the top edge in
	 * the same moment (its top does not depend on the fold); settles once
	 * the page stands still, for the suggestions to open on a still frame. */
	async function lift() {
		typing = true;
		await tick();
		if (!plate) return;
		const style = getComputedStyle(plate);
		const there = Math.abs(plate.getBoundingClientRect().top - parseFloat(style.scrollMarginTop));
		plate.scrollIntoView({
			block: 'start',
			behavior: prefersReducedMotion.current ? 'auto' : 'smooth'
		});
		// A plate already in place scrolls nothing and sends no `scrollend`.
		if (prefersReducedMotion.current || there < 1) return;
		// `scrollend` where the engine has one; older Safari has none, and a
		// smooth scroll there takes up to about three glides.
		const most = 3 * cssMs(style.getPropertyValue('--duration-glide'));
		await new Promise<void>((done) => {
			const end = () => {
				clearTimeout(late);
				window.removeEventListener('scrollend', end);
				done();
			};
			const late = setTimeout(end, most);
			window.addEventListener('scrollend', end, { once: true });
		});
	}

	// Android's back key drops the keyboard without a blur: once the visible
	// area, having shrunk for the keyboard, grows back to where it stood,
	// the plate unfolds.
	$effect(() => {
		const area = window.visualViewport;
		if (!typing || !area) return;
		const full = area.height;
		let shrank = false;
		const resize = () => {
			if (area.height < full) shrank = true;
			else if (shrank) typing = false;
		};
		area.addEventListener('resize', resize);
		return () => area.removeEventListener('resize', resize);
	});

	/**
	 * The fold from the plate's own width and the natural widths of its
	 * cells, read from the measuring copy below: the real controls at each
	 * fold, so a long label, a web font arriving or a larger text size
	 * fold the plate exactly as far as they need to. The first sizes are read
	 * at once, with no card on the page yet: the first list, and the place
	 * Back scrolls it to, stand under the plate as it ends. All later ones
	 * come from the observer's entries, never from a read of the layout, so
	 * the plate forces no layout of the page beside the cards' own.
	 */
	function observeCopy(copy: HTMLElement) {
		const plate = copy.closest('search')!;
		const cells = [...copy.children];
		let room = plate.clientWidth;
		const widths = cells.map((el) => el.getBoundingClientRect().width);
		const decide = () => {
			const [field, line, t0, t1, t2, t3, size, scopeCell] = widths;
			const next = plateLayout(room, {
				field,
				line,
				tools: [t0, t1, t2, t3],
				size,
				scope: scope ? scopeCell : 0
			});
			toolsCopy = cells[next.fold + 2];
			if (next.fold !== layout?.fold || next.lines !== layout?.lines) {
				layout = next;
				fold = next.fold;
			}
		};
		untrack(decide);
		const observer = new ResizeObserver((entries) => {
			for (const entry of entries) {
				if (entry.target === plate) room = entry.contentBoxSize[0].inlineSize;
				else widths[cells.indexOf(entry.target)] = entry.borderBoxSize[0].inlineSize;
			}
			decide();
		});
		observer.observe(plate);
		for (const cell of cells) observer.observe(cell);
		return () => observer.disconnect();
	}

	// A cell: 4px clear around a 42px control, a rule on its left.
	const cell = 'flex shrink-0 items-start gap-0.5 border-l border-border p-1';
</script>

<!-- One frame on the page's paper, cut into cells: the field is the one
     well, the tools, the scope and the card size sit beside it, or the
     scope and the card size on a line of their own once even the last fold
     leaves the field too little; what narrows the grid lies in the tray
     at its foot. The plate is the search landmark. -->
<search
	bind:this={plate}
	aria-label={m.overview_search_region()}
	data-still={still || undefined}
	data-layout={layout ? `${oneLine ? 'one' : 'two'} fold${fold}` : undefined}
	class="relative block scroll-mt-4 {plateSurface} [@media(max-height:30rem)]:scroll-mt-0 {attached
		? 'rounded-b-none'
		: ''}"
>
	<div class="relative flex items-stretch">
		<div class="flex min-w-0 flex-1 p-1">
			<!-- The well: 4px in from the frame, its corners concentric with
			     the plate's, 42px tall with or without chips. -->
			<div
				bind:this={well}
				{@attach glides()}
				data-well
				onfocusout={(event) => {
					if (!well?.contains(event.relatedTarget as Node | null)) typing = false;
				}}
				class="flex min-h-10.5 min-w-0 flex-1 items-start rounded-2xl border border-border bg-surface-elevated has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-1 has-[input:focus-visible]:outline-primary"
			>
				<div class="flex min-w-0 flex-1 items-start p-0.5">
					{@render field({ listClass, onlift: lift })}
				</div>
			</div>
		</div>
		{#if !fieldOnly}<div data-tools transition:toolFold class={cell}>
				{@render tools({ fold })}
			</div>{/if}
		{#if oneLine}
			{#if scope}<div class={cell}>{@render scope({ compact: false })}</div>{/if}
			<div class={cell}>{@render size()}</div>
		{/if}
	</div>
	<!-- While typing the plate folds to its field line: everything under it
	     closes by its rows, from 1fr to 0fr, inert and clipped here, as tall
	     as ever (`items-start`): on the way a stretched row is shorter than
	     this box, and a blank band stood under it. The corners at the foot
	     are the frame's, inside its 1px border, and cut here rather than
	     worn by the tray: a box shorter than its radius gets a smaller one,
	     so a tray nearly closed painted over the frame. The cut starts a
	     radius above for the same reason. -->
	<div
		inert={typing}
		class="grid grid-cols-[minmax(0,1fr)] items-start overflow-clip transition-[grid-template-rows] duration-(--duration-glide) ease-glide motion-reduce:transition-none {typing
			? 'grid-rows-[0fr]'
			: 'grid-rows-[1fr]'} {attached
			? ''
			: '[--foot:calc(var(--radius-3xl)-1px)] [clip-path:inset(calc(-1*var(--foot))_0_0_round_0_0_var(--foot)_var(--foot))]'}"
	>
		<div class="min-h-0">
			{#if !oneLine}
				<div class="flex justify-end border-t border-border">
					{#if scope}<div class="{cell} flex-1 border-l-0 *:flex-1">
							{@render scope({ compact: true })}
						</div>{/if}
					<div class={cell}>{@render size()}</div>
				</div>
			{/if}
			{#if tray}
				<!-- The tray: a step down in tone under a rule, from edge to edge.
				     A rule lies inside the box that folds, never on it: a browser draws
				     no border under 1px, so the plate would jump at the end. -->
				<div data-tray transition:trayFold class={drawer}>
					<div class="border-t border-border bg-background">
						{#if deck}<div data-deck transition:trayFold class={drawer}>
								<div class="px-1.5 py-1.5">{@render deck()}</div>
							</div>{/if}
						{#if slot}
							<div data-slot transition:trayFold class={drawer}>
								<div class="px-1.5 py-1.5 {deck ? 'border-t border-border' : ''}">
									{@render slot()}
								</div>
							</div>
						{/if}
					</div>
				</div>
			{/if}
		</div>
	</div>
	<!-- The measuring copy: the field with the placeholder it keeps beside
	     every label, its icon and its shortcut (as `SearchBar` sets them), the
	     least it takes otherwise, the tools at each fold, the card size and the
	     scope, at their natural widths. A box of no size that clips, so it adds
	     nothing to the plate's own scroll width. -->
	<div class="invisible absolute top-0 left-0 size-0 overflow-hidden" inert aria-hidden="true">
		<div {@attach observeCopy} class="flex w-max">
			<div class="shrink-0 pr-15.75 pl-13.25 text-input whitespace-nowrap">
				{m.search_placeholder_mid()}
			</div>
			<div class="w-72 shrink-0"></div>
			{#each folds as at (at)}
				<div class={cell}>{@render measure({ fold: at })}</div>
			{/each}
			<div class={cell}>{@render size()}</div>
			<div class={cell}>{@render scope?.({ compact: false })}</div>
		</div>
	</div>
</search>
