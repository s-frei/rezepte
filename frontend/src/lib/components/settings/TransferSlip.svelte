<script lang="ts">
	import type { Snippet } from 'svelte';
	import TransferList, { slipGutter } from './TransferList.svelte';

	/**
	 * A transfer list on paper (import and export): a stamp naming what the
	 * slip holds, the rows in a bounded scroller, and room under them for
	 * sections such as the collections.
	 */
	let {
		stamp,
		labelledby,
		count,
		list,
		sections
	}: {
		stamp: string;
		/** The card heading the list is named by. */
		labelledby: string;
		/** How many rows are mounted, when more arrive as the list scrolls. */
		count?: number;
		/** The rows, `TransferRow`s. */
		list: Snippet;
		sections?: Snippet;
	} = $props();
</script>

<!-- On a phone the paper reaches into the card's padding: its frame would
     otherwise cost a row the room a title needs. -->
<div
	class="rounded-word border border-border bg-surface-elevated px-3 pt-3 pb-1 shadow-cover max-md:-mx-3 md:px-4"
>
	<!-- The stamp is the slip's header: ruled off from the list, so rows
	     scrolling up under it end at a line instead of at its letters. -->
	<div class={slipGutter}>
		<p class="border-b border-border pb-2 text-label break-words text-text-muted uppercase">
			{stamp}
		</p>
	</div>
	<TransferList {labelledby} {count}>{@render list()}</TransferList>
	{@render sections?.()}
</div>
