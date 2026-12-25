<script lang="ts">
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import { m } from '#lib/paraglide/messages.js';
	import { sourceLabel } from '#lib/recipe/source.js';

	let { name, url }: { name: string | null; url: string | null } = $props();

	const label = $derived(sourceLabel(name, url));
</script>

<!--
	The credit a cookbook prints under a recipe's title. It exists only when
	there is something to credit, so "Adapted from" never stands alone, and it
	wraps rather than truncates: a cookbook's name with its page number is the
	case this line is for. `wrap-anywhere` because a name can be one long word
	- a URL pasted into the name field - and a word is also what the text
	column's `1fr` floor is made of, so without it the cover leaves the page.
	`noreferrer` so the site a recipe came from never learns the instance's
	own address.
-->
{#if label}
	<p class="font-display text-body wrap-anywhere text-text-muted italic">
		{m.recipe_source_prefix()}
		{#if url}
			<a
				href={url}
				target="_blank"
				rel="noreferrer noopener external"
				class="text-accent-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary dark:text-primary"
				>{label}<ExternalLink class="ml-1 inline size-3.5 align-[-0.125em]" aria-hidden="true" /></a
			>
		{:else}
			{label}
		{/if}
	</p>
{/if}
