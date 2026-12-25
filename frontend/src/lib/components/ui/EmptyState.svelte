<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		art,
		title,
		text,
		children
	}: {
		/** What stands in for the mark, decorative. */
		art?: Snippet;
		title: string;
		text: string;
		children: Snippet;
	} = $props();
</script>

<!-- `data-empty`: the overview's glide names it, so it crosses over with
     the cards it replaces (see `glide` there). A phone's bottom bar hides
     what stands low, so there the air over the picture is the page's own
     and a short screen drops the picture for the buttons. -->
<div
	data-empty
	class="flex flex-col items-center gap-4 px-6 py-16 text-center max-md:px-0 max-md:pt-2"
>
	{#if art}
		<div aria-hidden="true" class="max-md:[@media(max-height:43rem)]:hidden">{@render art()}</div>
	{:else}
		<div
			aria-hidden="true"
			class="flex size-[120px] items-center justify-center rounded-full bg-accent italic-centered initial-centered font-display text-placeholder-empty font-medium text-primary italic max-md:[@media(max-height:43rem)]:hidden"
		>
			R
		</div>
	{/if}
	<h2 class="max-w-full font-display text-empty-title font-medium wrap-break-word hyphenate-words">
		{title}
	</h2>
	<p class="max-w-sm text-body text-pretty text-text-muted">{text}</p>
	<!-- On a phone the ways out fill the text's measure: side by side when
	     they fit, else one per line, never one stranded beside nothing. -->
	<div
		class="mt-2 flex w-full max-w-sm flex-wrap items-center justify-center gap-3 *:grow md:w-auto md:max-w-none md:*:grow-0"
	>
		{@render children()}
	</div>
</div>
