<script lang="ts">
	import Plus from '@lucide/svelte/icons/plus';

	/**
	 * The "add" row pinned at the foot of a list of `LinkRow`s or `CheckRow`s:
	 * a dashed tile with a plus where the rows have their picture, the label
	 * in the accent. `indent` leaves the box column of `CheckRow`s empty, so
	 * the tile lines up with their pictures.
	 */
	let {
		label,
		onclick,
		indent = false,
		class: className = ''
	}: { label: string; onclick: () => void; indent?: boolean; class?: string } = $props();
</script>

<button
	type="button"
	{onclick}
	class="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1 text-left text-body-sm font-semibold text-accent-foreground transition hover:bg-background focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary max-md:hover:bg-surface dark:text-primary {className}"
>
	{#if indent}<span class="size-5 shrink-0" aria-hidden="true"></span>{/if}
	<span
		class="flex size-10 shrink-0 items-center justify-center rounded-md border border-dashed border-primary/50"
	>
		<Plus class="size-4" aria-hidden="true" />
	</span>
	{label}
</button>
