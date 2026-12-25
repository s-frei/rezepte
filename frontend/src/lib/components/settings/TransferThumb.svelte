<script lang="ts">
	import type { Snippet } from 'svelte';
	import { objectFocus, type ImageFocus } from '#lib/images/focus.js';

	/**
	 * The picture tile of a transfer row or list. A picture a file carries may
	 * not decode; `fallback`, the plain tile unless given, stands in for it
	 * rather than the browser's broken-image icon.
	 */
	let {
		src,
		crop = {},
		fallback,
		class: className = ''
	}: {
		src: string | null;
		/** The picture's focus and pixel size; centered without them. */
		crop?: { focus?: ImageFocus | null; width?: number | null; height?: number | null };
		fallback?: Snippet;
		/** Size and radius. */
		class?: string;
	} = $props();

	let broken = $state<string | null>(null);
</script>

{#if src && broken !== src}
	<img
		{src}
		alt=""
		{@attach objectFocus(() => crop)}
		class="shrink-0 object-cover {className}"
		loading="lazy"
		onerror={() => (broken = src)}
	/>
{:else if fallback}
	{@render fallback()}
{:else}
	<span class="shrink-0 bg-accent {className}" aria-hidden="true"></span>
{/if}
