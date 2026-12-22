<script lang="ts">
	import { resolve } from '$app/paths';
	import type { LinkedContent } from '#lib/api/recipes.js';
	import { amountBeside } from '#lib/recipe/links.js';
	import { needText } from '#lib/recipe/servings.js';
	import Button from '#lib/components/ui/Button.svelte';
	import { HIT44 } from './TastyButton.svelte';
	import { m } from '#lib/paraglide/messages.js';

	// The first line of an unfolded recipe: how much of it the amounts below
	// are for, unless the line above says just that, and the way to it for a
	// reader who has one: right behind the amount, on a phone at the far end
	// where both fit on a line.
	let {
		recipe,
		servings,
		need = servings,
		line = '',
		typed,
		beside = false,
		inset = false,
		passive = false
	}: {
		recipe: LinkedContent;
		/** Servings of the linked recipe the amounts are for. */
		servings: number;
		/** Servings its page opens at: what all lines that link it need. */
		need?: number;
		/** The amount right above it, as the line writes it. */
		line?: string;
		/** `servings` is a number somebody typed; without it `line` tells. */
		typed?: boolean;
		/** The ring of an ingredient's thread hangs beside it. */
		beside?: boolean;
		/** On the edge of the steps' text, which a phone's numbers hang before. */
		inset?: boolean;
		/** Without the way to the recipe. */
		passive?: boolean;
	} = $props();

	const slug = $derived(passive ? undefined : recipe.slug);
	// Beside the ring something always stands: without the way to the recipe the line's own amount, said again.
	const amount = $derived(
		amountBeside(line, servings, recipe.servings, typed) || (beside && !slug ? line : '')
	);
</script>

{#if amount || slug}
	<div
		data-thread-through
		class="flex flex-wrap items-center gap-x-2 text-caption text-text-muted max-sm:justify-between sm:gap-x-1 {beside
			? 'min-h-[33px] pt-[5px]'
			: 'min-h-7'} {inset ? 'max-md:pl-[calc(1.05rem+var(--gap))]' : ''}"
	>
		{#if amount}
			<span
				>{amount}{#if slug}<span class="max-sm:hidden" aria-hidden="true">&nbsp;·</span>{/if}</span
			>
		{/if}
		{#if slug}
			<Button
				variant="text-quiet"
				size="sm"
				href={`${resolve('/recipes/[slug]', { slug })}?need=${needText(need)}`}
				class="{HIT44} z-1"
			>
				{m.link_open()}
			</Button>
		{/if}
	</div>
{/if}
