<script lang="ts">
	import type { Snippet } from 'svelte';

	/**
	 * The line under a transfer slip: the count and its text actions on the
	 * left, the card's buttons on the right; on a phone the buttons fill the
	 * line under it, so neither is left alone on one.
	 */
	let {
		count,
		note,
		actions
	}: {
		/** The count and the text actions beside it; they wrap as items, no separator between. */
		count: Snippet;
		/** A full line between the two, e.g. a limit. */
		note?: Snippet;
		actions: Snippet;
	} = $props();
</script>

<div
	class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-caption text-text-muted"
>
	<span class="flex flex-wrap items-center gap-x-3 gap-y-1">{@render count()}</span>
	{@render note?.()}
	<div class="ml-auto flex w-full flex-wrap justify-end gap-2 *:grow md:w-auto md:*:grow-0">
		{@render actions()}
	</div>
</div>
