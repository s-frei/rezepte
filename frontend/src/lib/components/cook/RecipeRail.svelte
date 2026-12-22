<script lang="ts">
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { glidePill, placeIn } from '#lib/ui/pill.js';
	import { rovingRadio } from '#lib/ui/roving-radio.js';
	import StateMark, { type InPlay } from './StateMark.svelte';

	// The recipes in play side by side, in SegmentedControl's material: the
	// open one on the raised pill, which glides to the next. Links to other cook modes, so buttons and
	// not radios: an arrow key moves the focus, never the recipe. Only right
	// where every name shows whole, which it measures.
	let {
		items,
		active,
		onselect,
		// eslint-disable-next-line no-useless-assignment
		fits = $bindable(true)
	}: {
		items: InPlay[];
		/** The id of the recipe on screen. */
		active: string;
		onselect: (item: InPlay) => void;
		/** Whether every name and mark fits in one row. */
		fits?: boolean;
	} = $props();

	let track = $state<HTMLElement>();
	let pillEl = $state<HTMLElement | null>(null);

	// The open one holds the pill, as in SegmentedControl.
	let from: ReturnType<typeof placeIn> = null;
	$effect.pre(() => {
		void active;
		from = untrack(() => placeIn(track, pillEl));
	});
	$effect(() => {
		void active;
		untrack(() => glidePill(track, pillEl, from));
	});

	// A number: the recipes are built anew when one of them changes, the
	// observer only when there is another count of them.
	const count = $derived(items.length);
	$effect(() => {
		void count;
		if (!track) return;
		const el = track;
		const observer = new ResizeObserver(() => (fits = el.scrollWidth <= el.clientWidth));
		observer.observe(el);
		// A name or a mark that changes its width; the track keeps its own.
		for (const label of el.querySelectorAll('[data-label]')) observer.observe(label);
		return () => observer.disconnect();
	});
</script>

<nav aria-label={m.cook_recipes()} data-cook-rail>
	<div bind:this={track} class="relative isolate flex rounded-pill bg-background p-1">
		{#each items as item, i (item.id)}
			{@const on = item.id === active}
			<!-- The header says the open one's step, and one never opened has none. Its
			     room stays, or the names beside it would move, and the name centers over it. -->
			{@const quiet = !item.timer && !item.done && (on || (item.step ?? -1) < 0)}
			<!-- eslint-disable-next-line design/raw-button-look -- a segment of the rail, as SegmentedControl's -->
			<button
				type="button"
				tabindex={on ? 0 : -1}
				aria-current={on ? 'page' : undefined}
				onclick={() => onselect(item)}
				onkeydown={(event) =>
					rovingRadio(event, i, items.length, (next) =>
						track?.querySelectorAll('button')[next].focus()
					)}
				class="relative flex h-7 flex-[1_0_auto] items-center justify-center rounded-pill px-3 text-body-sm font-semibold whitespace-nowrap transition-colors after:absolute after:inset-x-0 after:-inset-y-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary {item
					.timer?.state === 'ringing'
					? 'text-accent-foreground dark:text-primary'
					: on
						? 'text-text'
						: 'text-text-muted hover:text-text'}"
			>
				{#if on}
					<span
						bind:this={pillEl}
						aria-hidden="true"
						class="absolute top-0 left-0 -z-10 size-full rounded-pill bg-surface shadow-card dark:bg-popover"
					></span>
				{/if}
				<span
					data-label
					class="inline-flex items-center gap-1.5 transition-transform motion-reduce:transition-none {quiet
						? 'translate-x-3'
						: ''}"
				>
					<span data-name>{item.title}</span>
					<span
						class="inline-flex transition-opacity {quiet ? 'opacity-0' : ''}"
						aria-hidden={quiet}
						><StateMark item={{ ...item, step: Math.max(item.step ?? 0, 0) }} /></span
					>
				</span>
			</button>
		{/each}
	</div>
</nav>
