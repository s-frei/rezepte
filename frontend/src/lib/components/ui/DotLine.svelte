<script lang="ts">
	import type { Snippet } from 'svelte';

	// Facts joined by a dot, "3 servings · 1 of them needed". Where they do not
	// fit on one line they break between two facts, and the dot goes: every
	// fact leads with one, and the first of a line has its own clipped away.
	// A fact may be a mark of its own instead of words.
	let { parts }: { parts: (string | Snippet)[] } = $props();
</script>

<span class="block overflow-hidden"
	><span class="-ml-[0.7em] flex flex-wrap"
		>{#each parts as part, i (i)}<span class="flex max-w-full"
				><span class="w-[0.7em] shrink-0 text-center">{i > 0 ? ' · ' : ''}</span><span
					class="min-w-0"
					>{#if typeof part === 'string'}{part}{:else}{@render part()}{/if}</span
				></span
			>{/each}</span
	></span
>
