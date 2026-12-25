<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';

	let {
		count,
		filtered,
		text
	}: {
		/** How many recipes the current query matches. */
		count: number;
		/** Whether a search term or any filter is active. */
		filtered: boolean;
		/** Said instead of the recipe count: the collections' count. */
		text?: string;
	} = $props();
</script>

<!--
	Two keys plus a ternary rather than an ICU plural: this project's
	paraglide plugin does not parse ICU, and the codebase already picks
	plurals this way (see `servings_unit_one` in `format.ts`). "found" (like
	German "Treffer") reads the same for one result as for many, so the
	filtered line needs no singular variant.

	A status, so a screen reader hears the new count when a tag or filter
	changes the grid from elsewhere - picking a suggestion leaves the focus
	in the search field and says nothing on its own.
-->
<p role="status" class="text-caption text-text-muted">
	{#if text !== undefined}
		{text}
	{:else if filtered}
		{m.overview_result_count_filtered({ count })}
	{:else if count === 1}
		{m.overview_result_count_one()}
	{:else}
		{m.overview_result_count({ count })}
	{/if}
</p>
