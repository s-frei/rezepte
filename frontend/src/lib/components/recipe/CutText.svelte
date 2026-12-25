<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { pieces, watchCut, type Fit } from '#lib/recipe/title-cut.js';

	/**
	 * A text cut by hand where its `line-clamp` ends (`watchCut`): the
	 * clamp's own "…" lands mid-word or after a hyphen. The whole text
	 * stays in place, transparent, and the cut is drawn over it, so both
	 * lie in one cell of the caller's grid. With `fit` a title keeps its
	 * words whole at a smaller size where that is enough (`fitWords`).
	 * Further props go to the text.
	 */
	let {
		text,
		type,
		tone = '',
		pad,
		as = 'p',
		fit,
		wrap,
		...rest
	}: Omit<HTMLAttributes<HTMLElement>, 'class' | 'style'> & {
		text: string;
		/** The text's classes, its clamp included. */
		type: string;
		/** Its color, where it is not the caller's. */
		tone?: string;
		/** Room kept free at the end of the last line. */
		pad?: string;
		as?: 'p' | 'span' | 'h1' | 'h3';
		/** The least font size a word is kept whole at. The full size is the
		 * parent's, the grid's, so `type` names none. */
		fit?: string;
		/** What goes around the whole text: a card's link. */
		wrap?: Snippet<[Snippet]>;
	} = $props();

	let cut = $state<string | null>(null);
	let ruler = $state<HTMLElement | null>(null);
	let fitted = $state.raw<Fit | null>(null);
</script>

{#snippet broken(text: string)}
	{#each pieces(text) as piece, i (i)}{#if i}<wbr />{/if}{piece}{/each}
{/snippet}
{#snippet whole()}{@render broken(text)}{/snippet}

{#if fit}<span bind:this={ruler} aria-hidden="true" class="h-0 [grid-area:1/1]"></span>{/if}
<svelte:element
	this={as}
	{...rest}
	{@attach watchCut(
		() => text,
		(value) => (cut = value),
		() => pad ?? '0px',
		fit ? { least: fit, ruler, set: (value) => (fitted = value) } : undefined
	)}
	style:padding-inline-end={pad}
	style:font-size={fitted?.size}
	style:hyphens={fitted?.hyphens}
	style:hyphenate-limit-chars={fitted?.limit}
	class="{type} {cut === null ? tone : 'text-transparent'}"
>
	{#if wrap}{@render wrap(whole)}{:else}{@render whole()}{/if}
</svelte:element>
{#if cut !== null}
	<p
		aria-hidden="true"
		data-cut={cut}
		style:padding-inline-end={pad}
		style:font-size={fitted?.size}
		style:hyphens={fitted?.hyphens}
		style:hyphenate-limit-chars={fitted?.limit}
		class="pointer-events-none text-wrap! select-none forced-colors:hidden {type} {tone}"
	>
		{@render broken(cut)}
	</p>
{/if}
