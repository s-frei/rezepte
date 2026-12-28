<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import type { Tag } from '#lib/api/recipes.js';
	import TagChip from '#lib/components/ui/TagChip.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { glides, glideTiming, leavePicture, motionless } from '#lib/ui/ease.js';

	let {
		tags,
		active,
		ontoggle,
		leading
	}: {
		/** The tags that still narrow the grid under its other filters, with
		 * their counts there, plus the chosen ones (see the overview page). */
		tags: Tag[];
		/** Currently selected tag names. */
		active: string[];
		ontoggle: (name: string) => void;
		/** Opens the row ahead of the first tag - the overview's active
		 * filters - so an unfolded row wraps under it rather than beside it.
		 * The folded row leaves it its width. */
		leading?: Snippet;
	} = $props();

	// This row is the only place tags are filtered from. An earlier version
	// listed them a second time inside the filter panel, with the overflow
	// button opening that panel - two ways to set the same filter, one of
	// them behind a button that also holds time and favorites. Overflowing
	// tags now stay here: the button unfolds this row into as many lines as
	// it takes and folds it back again.
	let expanded = $state(false);

	let row = $state<HTMLDivElement | null>(null);
	/** Off-screen twin of `row` holding every chip, for width measurement. */
	let measureRow = $state<HTMLDivElement | null>(null);
	/** What `leading` renders, to take its width off the row's. */
	let lead = $state<HTMLSpanElement | null>(null);
	/** The "+N more" button's own width, measured off-screen (see below). */
	let moreButton = $state<HTMLButtonElement | null>(null);
	/**
	 * Names the folded row shows; all of them until `measure()` has run.
	 *
	 * An array rather than a `Set`, which this would otherwise be: the lint
	 * rule `svelte/prefer-svelte-reactivity` rejects a built-in `Set` in a
	 * component, and a `SvelteSet` would only buy reactivity on mutation,
	 * which nothing here does - `measure()` builds a fresh list and assigns
	 * it. At the couple of dozen tags a small instance collects, the difference
	 * between `includes` and `has` is not measurable.
	 */
	let folded = $state<string[]>(untrack(() => tags.map((tag) => tag.name)));

	const uid = $props.id();
	const shown = $derived(expanded ? tags : tags.filter((tag) => folded.includes(tag.name)));
	const hiddenCount = $derived(tags.length - folded.length);

	/** The tag last picked or dropped, and the selection it left. */
	let picked = '';
	/** Whether that was on the way of another, its answer included. */
	let again = false;
	let was = untrack(() => active);

	// A pick sends its chip to the front of the row, and dropped it goes back
	// to its place: that one chip travels. Every other chip the change moves
	// fades out where it stood and in where it ends; moved as well, they slid
	// through each other. The answer to the pick changes the row once more on
	// the way: what already stands or travels right goes on. A pick on the way
	// of another leaves no pictures and brings the chips in from half: from
	// nothing each time, a few quick ones emptied the row. Also in a plate
	// that holds still (`data-still`): nothing here changes its height, and a
	// chip undone on its way would jump.
	$effect.pre(() => {
		void tags;
		const turned =
			active.find((name) => !was.includes(name)) ?? was.find((name) => !active.includes(name));
		picked = turned ?? picked;
		was = active;
		if (!row || motionless(row)) return;
		const chips = () => [...(row?.querySelectorAll<HTMLElement>('[data-tag]:not([inert])') ?? [])];
		again = (again || turned !== undefined) && chips().some((chip) => chip.getAnimations().length);
		const before = new Map(
			chips().map((chip) => [
				chip,
				{
					left: chip.offsetLeft,
					top: chip.offsetTop,
					box: chip.getBoundingClientRect(),
					opacity: +getComputedStyle(chip).opacity,
					picture: leavePicture(chip, 0.5, again || chip.dataset.tag === picked)
				}
			])
		);
		void tick().then(() => {
			for (const chip of chips()) {
				const old = before.get(chip);
				if (old && old.left === chip.offsetLeft && old.top === chip.offsetTop) {
					old.picture?.cancel();
					continue;
				}
				for (const running of chip.getAnimations()) running.cancel();
				if (old && chip.dataset.tag === picked) {
					const box = chip.getBoundingClientRect();
					const from = `${old.box.x - box.x}px ${old.box.y - box.y}px`;
					// Over the chips it overtakes, not under.
					chip.animate({ translate: [from, '0px 0px'], zIndex: ['10', '10'] }, glideTiming(chip));
				} else {
					const { duration } = glideTiming(chip);
					const from = Math.max(again ? 0.5 : 0, old && old.opacity < 1 ? old.opacity : 0);
					chip.animate({ opacity: [from, from, 1], offset: [0, from ? 0 : 0.25, 1] }, duration);
				}
			}
		});
	});

	/** Folding, the row leaves a picture of its open lines, which the box
	 * closes over (`glides`). */
	function toggle() {
		if (expanded && row) leavePicture(row);
		expanded = !expanded;
	}

	function registerRow(node: HTMLDivElement) {
		row = node;
		return () => {
			row = null;
		};
	}

	function registerLead(node: HTMLSpanElement) {
		lead = node;
		return () => {
			lead = null;
		};
	}

	function registerMeasureRow(node: HTMLDivElement) {
		measureRow = node;
		return () => {
			measureRow = null;
		};
	}

	function registerMoreButton(node: HTMLButtonElement) {
		moreButton = node;
		return () => {
			moreButton = null;
		};
	}

	// One line of chips, measured rather than guessed: chip widths depend on
	// the tag names and the font, so no breakpoint can predict the count.
	// Measuring keeps running while the row is unfolded - `row` keeps its
	// width there, only its height grows - so folding it back lands on a
	// count that still fits.
	//
	// The folded row renders only the chips that fit, so it can never grow
	// wider than its container. Working that out still needs every chip's
	// width, including the ones that will not be shown -- an unmounted chip
	// has no width to measure -- so a second, off-screen row (`measureRow`,
	// see the markup) always renders the full `tags` list purely to be
	// measured. `row` itself never holds an invisible chip, which matters:
	// an early version kept hidden chips in `row` with `visibility: hidden`,
	// and because they still occupied flex space, they pushed the "+N"
	// button that followed them off the end of the clipped row -- correctly
	// sized and "visible" by computed style, permanently invisible in
	// practice. Splitting measurement from display removes that trap.
	//
	// The "+N more" button has the same chicken-and-egg problem on its
	// own: its width can't come from its own in-flow instance, because that
	// instance only exists once we already know some chips are hidden.
	// Instead an invisible, out-of-flow copy of the button is always
	// rendered (below), sized off `tags.length` -- a stable upper bound on
	// the digit count any real hidden-count can ever need -- so a width is
	// always available before the real button ever has a reason to exist.
	function measure() {
		if (!row || !measureRow) {
			return;
		}
		const chips = [...measureRow.children] as HTMLElement[];
		if (chips.length !== tags.length) {
			// The DOM hasn't caught up with a `tags` change yet; the next
			// mutation (or the resize it likely causes) re-triggers this.
			return;
		}

		// The gap is rem-based: read it, so a larger root font size measures true.
		const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
		const rowWidth = row.clientWidth - (lead ? lead.offsetWidth + gap : 0);
		const totalWidth = chips.reduce(
			(sum, chip, i) => sum + chip.offsetWidth + (i > 0 ? gap : 0),
			0
		);

		// Everything fits on its own: show every chip, reserve nothing for a
		// button that would only waste the space it sits in.
		if (totalWidth <= rowWidth) {
			fold(tags.map((tag) => tag.name));
			return;
		}

		const buttonWidth = moreButton?.offsetWidth ?? 0;
		const limit = rowWidth - buttonWidth - gap;
		const chosen: string[] = [];
		let used = 0;

		// Chips are rendered in `tags` order whatever order they were picked
		// in, and n chips always cost n-1 gaps, so `used` holds for any
		// selection - which is what lets the two passes below pick out of
		// order without having to care where a chip will end up.
		function take(index: number) {
			const width = chips[index].offsetWidth;
			const next = used === 0 ? width : used + gap + width;
			if (next > limit) {
				return false;
			}
			used = next;
			chosen.push(tags[index].name);
			return true;
		}

		// Active tags first: a filter that is on has to stay visible, or the
		// row goes quiet about the very thing narrowing the grid below it,
		// and nothing else on screen names a chosen tag on desktop. They are
		// taken in order and individually, so a wide one that does not fit
		// does not take a narrower one after it down with it.
		for (let i = 0; i < tags.length; i += 1) {
			if (active.includes(tags[i].name)) {
				take(i);
			}
		}
		// Then the rest in order, skipping one that does not fit for the
		// narrower ones behind it, so the row runs up to the toggle, as the
		// chips' and the ticks' fold does (`foldRows`); opened, the order is
		// the tags'.
		for (let i = 0; i < tags.length; i += 1) {
			if (!chosen.includes(tags[i].name)) take(i);
		}
		fold(chosen);
	}

	// Only a change of which chips fit is a new list.
	function fold(names: string[]) {
		if (names.length !== folded.length || names.some((name) => !folded.includes(name))) {
			folded = names;
		}
	}

	$effect(() => {
		// Re-measure when the tag list changes, not only on resize. The list
		// is replaced on every filter change and may hold other names at the
		// same length, so it is the array that is tracked, not its length.
		void tags;
		// And when the selection changes: which chips the folded row keeps
		// depends on which of them are active. `measure()` reads `active`
		// itself, but only past the guards above, so the dependency is named
		// here to hold even on the passes that return early.
		void active;
		if (!row) {
			return;
		}
		const observer = new ResizeObserver(() => measure());
		observer.observe(row);
		// Also watch the measuring row: a chip that widens for any reason
		// (a count crossing a digit boundary, a rename, a font swap) has to
		// trigger a re-measure too, not just a resize of `row` itself.
		// Reading `measureRow` here also means this effect re-runs once its
		// `{@attach}` sets it, in case it wasn't there yet on this pass.
		if (measureRow) {
			observer.observe(measureRow);
		}
		// The leading filters change width as they are set and cleared.
		if (lead) {
			observer.observe(lead);
		}
		measure();
		return () => observer.disconnect();
	});
</script>

{#if tags.length > 0 || leading}
	<!-- Folded, the row is one clipped line (`overflow-clip`) holding the
	     chips `measure()` found room for - always in `tags` order, however
	     they were picked. Unfolded, it wraps instead: the clip has to go, or
	     the lines below the first would be cut off. The toggle ends the row at
	     its right edge in both states, as the plate's other folds do. The 4px
	     over and under the line keep the clip off the chips' 44px to hit. -->
	<div {@attach glides()} class="relative -my-1 min-w-0 flex-1">
		<div
			{@attach registerRow}
			class="flex min-w-0 items-center gap-2 py-1 {expanded ? 'flex-wrap' : 'overflow-clip'}"
		>
			{#if leading}
				<span {@attach registerLead} class="shrink-0">{@render leading()}</span>
			{/if}
			{#if tags.length > 0}
				<!-- The tags alone, not the filters ahead of them; no box of its own,
				     so the chips stay the row's. -->
				<span id="{uid}-label" class="sr-only">{m.search_find_tags()}</span>
				<div id="{uid}-tags" role="group" aria-labelledby="{uid}-label" class="contents">
					{#each shown as tag (tag.name)}
						<span data-tag={tag.name} class="relative shrink-0">
							<TagChip
								label={tag.name}
								count={tag.count}
								active={active.includes(tag.name)}
								chosen
								onclick={() => ontoggle(tag.name)}
							/>
						</span>
					{/each}
				</div>
			{/if}
			<!-- Only when something is actually hidden: a row that fits needs no
			     toggle, and `expanded` left over from a narrower viewport then
			     changes nothing on screen. Same pill as a chip, in muted text and
			     without a count, so it belongs to the row without reading as a tag
			     of its own; the chevron is what says it unfolds something rather
			     than filtering by one more name, and it turns with the state. -->
			{#if hiddenCount > 0}
				<!-- eslint-disable-next-line design/raw-button-look -- the more-tags toggle is a chip in the tag row, muted so it does not read as a tag -->
				<button
					id="{uid}-toggle"
					type="button"
					onclick={toggle}
					aria-expanded={expanded}
					aria-controls="{uid}-tags"
					aria-labelledby="{uid}-toggle {uid}-label"
					class="relative z-10 ml-auto inline-flex h-9 shrink-0 items-center gap-1.5 rounded-pill border border-border bg-surface px-3.5 text-body-sm font-medium text-text-muted transition after:absolute after:inset-x-0 after:-inset-y-1 hover:text-text"
				>
					{expanded ? m.fold_less() : m.fold_more({ count: hiddenCount })}
					<ChevronDown
						class="size-4 transition-transform motion-reduce:transition-none {expanded
							? 'rotate-180'
							: ''}"
						aria-hidden="true"
					/>
				</button>
			{/if}
		</div>
	</div>
	<!-- Off-screen measuring twin: every chip, laid out exactly like the real
	     ones (same interactive TagChip variant, same active state) so their
	     widths match, plus a stand-in "+N more" button. `absolute` is
	     what takes this second root element out of the parent's flex layout
	     and out of its scroll extents -- without it this row would compete
	     for space with `row` above instead of floating free of it; `h-0 w-0
	     overflow-hidden` then keeps its own (large) content from expanding
	     anything, while each child still lays out at its natural width,
	     which is all `measure()` reads from them. `inert` is what keeps this
	     twin out of the tab order and a real browser's accessibility tree --
	     it replaces `pointer-events-none` and a `tabindex="-1"` on every
	     chip, so don't reach for those instead: without it, every one of
	     these otherwise-identical chip buttons is a real, invisible tab
	     stop. `aria-hidden="true"` sits alongside it (not instead of it):
	     Playwright's own role-locator engine reimplements ARIA hiding rules
	     from the DOM rather than reading the real accessibility tree, and it
	     does not special-case `inert` (confirmed by a strict-mode violation
	     in the e2e suite once a chip in this twin shared its name with a
	     visible one) -- `aria-hidden` is a rule it does honor. -->
	<div class="absolute h-0 w-0 overflow-hidden" inert aria-hidden="true">
		<div {@attach registerMeasureRow} class="flex w-max items-center gap-2">
			{#each tags as tag (tag.name)}
				<span class="shrink-0">
					<TagChip
						label={tag.name}
						count={tag.count}
						active={active.includes(tag.name)}
						chosen
						onclick={() => {}}
					/>
				</span>
			{/each}
		</div>
		<!-- Every class the real toggle carries that adds width, the chevron
		     included: what `measure()` reserves has to be what the folded row
		     then puts there, or the button it made room for still overflows.

		     `w-max` is part of that. This button is a direct child of a
		     zero-width block, where an inline-level box shrinks to fit the
		     space it is offered - none - and settles on its min-content width:
		     its widest single word, not its whole label. It reported 16px less
		     than the real toggle needs, and the row's clip then
		     clipped exactly that much off the right edge at 360px. The chips
		     above escape this because they sit in a flex row, where a flex
		     item keeps its natural width; the button has no such row, so it
		     has to be told. -->
		<!-- eslint-disable-next-line design/raw-button-look -- the off-screen twin that measures the real more-tags toggle, so it must match its chip look -->
		<button
			{@attach registerMoreButton}
			type="button"
			class="inline-flex h-9 w-max shrink-0 items-center gap-1.5 rounded-pill border border-border bg-surface px-3.5 text-body-sm font-medium text-text-muted"
		>
			{m.fold_more({ count: tags.length })}
			<ChevronDown class="size-4" aria-hidden="true" />
		</button>
	</div>
{/if}
