<script lang="ts" module>
	/**
	 * Keeps the room of the rows' scrollbar, on a box that never scrolls: a
	 * rule outside the list then ends where the rows' own rules end.
	 */
	export const slipGutter = '[scrollbar-gutter:stable] overflow-y-auto pr-3 md:pr-2';
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import { scrollFades } from '#lib/ui/scroll-fades.svelte.js';

	/**
	 * The rows of a transfer slip in a bounded scroller, so what follows
	 * stays in reach however long the list grows. The recipes take most of a
	 * screen; `short` holds about five rows, for a section under them.
	 */
	let {
		labelledby,
		short = false,
		count,
		children
	}: {
		/** The heading the list is named by. */
		labelledby: string;
		short?: boolean;
		/** How many rows are mounted, when more arrive as it scrolls: the fades measure again. */
		count?: number;
		/** The rows, `TransferRow`s. */
		children: Snippet;
	} = $props();
</script>

<!-- The fades end short of the scrollbar, over the rows' gutter. -->
<div class="scroll-fades relative [--fade-right:0.75rem]">
	<ul
		{@attach scrollFades(() => count)}
		aria-labelledby={labelledby}
		class={[
			slipGutter,
			'scroll-py-6 overscroll-contain',
			short ? 'max-h-[min(60vh,22rem)]' : 'max-h-[60vh]'
		]}
	>
		{@render children()}
	</ul>
</div>
