<script lang="ts">
	import type { Component, Snippet } from 'svelte';
	import { fade, scale } from 'svelte/transition';
	import { glidePace } from '#lib/ui/ease.js';
	import { unfold } from '#lib/ui/unfold.svelte.js';

	// Something of its own that hangs under a line: a ring in the guide line
	// itself, with an icon that says what it is, and what belongs to it
	// unfolding below. From the ring the line runs down and branches into
	// every `li` in there. It passes headings (`h3`) and whatever carries
	// `data-thread-through`, and its last branch is its end. The ink is
	// `threaded` (app.css), opaque so that no joint shows, mixed into
	// `--thread-ground`. The caller places it through custom properties:
	//   --thread-axis    the line's middle, from the left edge
	//   --thread-ring    the ring's middle, from the top of its row
	//   --thread-row     that row: 1, the head's first, unless what the ring
	//                    stands beside comes below something that may wrap
	//   --thread-head    how many rows the head has, 1 unless said
	//   --thread-start   where the line starts, from the head's top; the ring
	//                    unless something above it leads into it
	//   --thread-indent  how far in the unfolded part starts
	//   --thread-branch  the middle of an item's first line, from its top
	//   --thread-reach   how far a branch runs from the line's left edge
	//   --thread-columns its columns, unless it shares those of the grid around
	//                    it; Chromium crashes drawing a `subgrid` into the
	//                    share image, so whatever the card holds sets them
	// Inside a grid the head sits on the grid's own columns (its first row).
	// `data-thread-panel` is what unfolds, for a grid that holds its columns
	// meanwhile (`IngredientList`).
	let {
		icon: Icon,
		head,
		children,
		open = false,
		small = false,
		folds = false
	}: {
		/** What kind of thing hangs here: a Lucide icon. */
		icon: Component<{ class?: string; strokeWidth?: number }>;
		head: Snippet;
		/** What unfolds. */
		children: Snippet;
		open?: boolean;
		/** Among a list's rows: a smaller ring. */
		small?: boolean;
		/** Folded, the head stands alone: line and ring come and go with the rest. */
		folds?: boolean;
	} = $props();

	const pace = $derived(glidePace(document.documentElement));
</script>

<div
	class="relative col-span-full grid grid-cols-(--thread-columns,subgrid) items-baseline threaded"
>
	{#if open}
		<span
			aria-hidden="true"
			transition:fade={pace}
			class="start pointer-events-none col-start-1 w-0 self-stretch"
		></span>
	{/if}
	{#if open || !folds}
		<span
			aria-hidden="true"
			data-thread-ring
			transition:scale={{ start: 0.5, ...pace }}
			class="loop {small ? '[--ring:22px]' : '[--ring:28px]'}"
		>
			<!-- 1.5px as drawn, at either size. -->
			<Icon class={small ? 'size-3' : 'size-4'} strokeWidth={small ? 3 : 2.25} />
		</span>
	{/if}
	{@render head()}
	{#if open}
		<div transition:unfold data-thread-panel class="panel col-span-full">
			<div class="thread">{@render children()}</div>
		</div>
	{/if}
</div>

<style>
	.start {
		grid-row: 1 / span var(--thread-head, 1);
		margin-top: var(--thread-start, var(--thread-ring));
		margin-left: calc(var(--thread-axis) - 1px);
		border-left: 2px solid var(--thread-ink);
	}
	.panel {
		grid-row: calc(var(--thread-head, 1) + 1);
	}
	/* The line, bent into a circle: same ink, same width. Placed by its corner,
	   not by a transform, which the browser would not round to whole pixels. */
	.loop {
		position: absolute;
		grid-row: var(--thread-row, 1);
		z-index: 1;
		top: calc(var(--thread-ring) - var(--ring) / 2);
		left: calc(var(--thread-axis) - var(--ring) / 2);
		width: var(--ring);
		height: var(--ring);
		display: flex;
		align-items: center;
		justify-content: center;
		border: 2px solid var(--thread-ink);
		border-radius: 9999px;
		background: var(--color-accent) padding-box;
		color: var(--color-accent-foreground);
		pointer-events: none;
	}
	/* Every piece is a 2px border drawn from a box at the same x, so trunk
	   and branches round to the same pixels at any width. */
	.thread {
		--x: calc(var(--thread-axis) - var(--thread-indent) - 1px);
		margin-left: var(--thread-indent);
	}
	.thread :global(:is(li, h3, [data-thread-through])) {
		position: relative;
	}
	.thread :global([data-thread-through]:not(:last-child))::before,
	.thread :global(h3)::before,
	.thread :global(ul:not(:last-of-type) > li)::before,
	.thread :global(li:not(:last-child))::before {
		content: '';
		position: absolute;
		pointer-events: none;
		left: var(--x);
		top: 0;
		/* A row's own rule is outside its padding box: run over it. */
		bottom: -1px;
		border-left: 2px solid var(--thread-ink);
	}
	/* The branch reaches up over the item above, so the line ends in the last
	   one. Its tip is round: the mask leaves half a dot of the last pixel. */
	.thread :global(li)::after {
		content: '';
		position: absolute;
		pointer-events: none;
		left: var(--x);
		top: calc(var(--thread-branch) - 31px);
		width: var(--thread-reach);
		height: 32px;
		border: 0 solid var(--thread-ink);
		border-left-width: 2px;
		border-bottom-width: 2px;
		border-bottom-left-radius: 9px;
		mask:
			linear-gradient(black 0 0) left / calc(100% - 1px) 100% no-repeat,
			radial-gradient(circle at 0 calc(100% - 1px), black 1px, transparent 1px) right / 1px 100%
				no-repeat;
	}
</style>
