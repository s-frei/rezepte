<script lang="ts">
	import type { Snippet } from 'svelte';

	/**
	 * A line over a list, as in a cookbook's table of contents: the title, a
	 * dotted leader, and at the end what `children` say, such as a count.
	 */
	let {
		title,
		silent = false,
		class: className = '',
		children
	}: {
		title: string;
		/** Hides the title from screen readers, where the page's headline says it. */
		silent?: boolean;
		/** The margins alone. */
		class?: string;
		children: Snippet;
	} = $props();
</script>

<div class="flex items-baseline gap-2.5 text-caption whitespace-nowrap text-text-muted {className}">
	<svelte:element
		this={silent ? 'span' : 'h2'}
		aria-hidden={silent || undefined}
		class="font-display text-body font-medium text-accent-foreground italic dark:text-primary"
	>
		{title}
	</svelte:element>
	<span
		aria-hidden="true"
		class="min-w-4 flex-1 -translate-y-1 border-b-2 border-dotted border-handle"
	></span>
	{@render children()}
</div>
