<script lang="ts">
	import type { Snippet } from 'svelte';
	import ErrorDot from '#lib/components/ui/ErrorDot.svelte';
	import { m } from '#lib/paraglide/messages.js';

	/**
	 * An editor's rail on a computer: one sticky block, the section entries
	 * and, under them, the save actions (`children`, a `SaveBar`). Keeping
	 * the actions here rather than over the form is what stops them covering
	 * anything. A phone has `EditorBar` and the contents sheet instead.
	 */
	let {
		sections,
		active,
		errorIds,
		badge,
		onselect,
		children
	}: {
		sections: { id: string; label: string }[];
		/** Id of the section being read. */
		active: string;
		/** Ids of the sections holding an error: they wear the dot. */
		errorIds: Set<string>;
		/** Something at an entry's end, such as a count, by section id. */
		badge?: Snippet<[string]>;
		onselect: (id: string) => void;
		children: Snippet;
	} = $props();
</script>

<div class="hidden md:sticky md:top-6 md:flex md:flex-col md:gap-5">
	<nav
		aria-label={m.editor_sections_label()}
		class="flex flex-col gap-1.5 text-body-sm font-medium text-text-muted"
	>
		{#each sections as section (section.id)}
			<!-- eslint-disable-next-line design/raw-button-look -- a section nav item, selected by fill like a tab, not an action -->
			<button
				type="button"
				onclick={() => onselect(section.id)}
				aria-current={active === section.id ? 'true' : undefined}
				class="flex items-center gap-2 rounded-pill px-3.5 py-2 text-left transition {active ===
				section.id
					? 'bg-accent font-semibold text-accent-foreground'
					: 'hover:text-text'}"
			>
				{section.label}
				{@render badge?.(section.id)}
				{#if errorIds.has(section.id)}
					<ErrorDot />
				{/if}
			</button>
		{/each}
	</nav>

	{@render children()}
</div>
