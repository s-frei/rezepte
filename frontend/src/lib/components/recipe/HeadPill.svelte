<script lang="ts" module>
	/** A picture in the pill: a rounded square, so nobody reads it as a person's face. */
	export const headFace =
		'size-7 rounded-word ring-background transition not-first:ring-2 group-hover:ring-surface';

	/** Those the pill shows of `items`: three, the ones with a picture first, else in their order. */
	export const headFaces = <T,>(items: T[], pictured: (item: T) => boolean) =>
		items.toSorted((a, b) => +pictured(b) - +pictured(a)).slice(0, 3);
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ResolvedPathname } from '$app/types';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';

	/**
	 * A quiet pill in a recipe's head that says where the recipe belongs: up
	 * to three pictures, a lead and the fact in ink. With `href` it is a way
	 * there, with `onclick` it opens a list. A name too long for the line wraps
	 * and is never cut; the pill then has the row to itself.
	 */
	let {
		lead,
		fact,
		faces,
		href,
		onclick,
		...rest
	}: {
		lead: string;
		fact: string;
		/** The pictures, each with `headFace`. */
		faces: Snippet;
		href?: ResolvedPathname;
		onclick?: () => void;
	} & { [data: `data-${string}`]: unknown } = $props();

	// Below `md` the pill spans the column, from `md` it hugs its content. The
	// pictures keep clear of its round end, square as they are, and stay with
	// the chevron on the first line. `rounded-2xl` is a pill at one line and
	// clears the text of a name that takes more.
	const pill =
		'group tap-44 inline-flex max-w-full min-w-0 items-start gap-2.5 rounded-2xl border border-border py-1 pr-3 pl-2 text-left text-body-sm text-text-muted transition hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary max-md:w-full';
</script>

{#snippet inner()}
	<span class="flex shrink-0 -space-x-2" aria-hidden="true">{@render faces()}</span>
	<span
		class="min-w-0 py-[calc((1.75rem-1lh)/2)] text-pretty break-words hyphens-auto [hyphenate-limit-chars:16_6_6]"
		>{`${lead} `}<span class="font-semibold text-text">{fact}</span></span
	>
	<ChevronRight class="mt-1.5 size-4 shrink-0 max-md:ml-auto" aria-hidden="true" />
{/snippet}

{#if href}
	<a {...rest} {href} class={pill}>{@render inner()}</a>
{:else}
	<button {...rest} type="button" aria-haspopup="dialog" {onclick} class={pill}
		>{@render inner()}</button
	>
{/if}
