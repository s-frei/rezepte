<script lang="ts">
	import type { Snippet } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { scale } from 'svelte/transition';
	import type { ResolvedPathname } from '$app/types';
	import type { Ingredient, RecipeRef } from '#lib/api/recipes.js';
	import { lineUnit, linkTitle, type Link } from '#lib/recipe/links.js';
	import { readFor } from '#lib/recipe/scale.js';
	import { m } from '#lib/paraglide/messages.js';
	import LinkMark from './LinkMark.svelte';

	// An ingredient's amount and its words, the two cells right of the tick in
	// `IngredientList`'s grid: unit, name and note, with the book where the
	// line names a recipe. The number gets the shared column; the unit leads
	// the name, so a long unit wraps with the text instead of widening every
	// row.
	let {
		ingredient,
		link,
		from,
		to,
		struck,
		href,
		own = false,
		hung = false,
		class: klass = '',
		children,
		end
	}: {
		ingredient: Ingredient;
		link: Link<Pick<RecipeRef, 'title'>> | null;
		/** The servings the line is written for. */
		from: number;
		/** The servings it is shown for. */
		to: number;
		/** Ticked: its ink fades to muted with the strike and snaps back without it. */
		struck: boolean;
		/** The way to the recipe the line names. */
		href?: ResolvedPathname;
		/** The line names a recipe that opens nowhere from here: a closed book, and a line that says so. */
		own?: boolean;
		/** As `LinkMark`'s. */
		hung?: boolean;
		class?: string;
		/** Under the words. */
		children?: Snippet;
		/** After them, at the row's end. */
		end?: Snippet;
	} = $props();

	const amount = $derived(readFor(ingredient.quantity, ingredient.unit, from, to)?.text ?? '');
	const unit = $derived(lineUnit(ingredient, from, to));
	const strike = $derived(struck || undefined);
	const ink = $derived(
		struck
			? 'text-text-muted transition-colors duration-220 ease-glide'
			: 'text-accent-foreground dark:text-primary'
	);
	// A recomputed amount answers the stepper with a brief grow, not under
	// reduced motion.
	const grow = $derived(prefersReducedMotion.current ? 0 : 150);
</script>

<!-- Keyed on the text, so only an amount the servings changed answers; it
     starts at 60% ink, as an empty frame would read as a flicker. -->
{#key amount}
	<span
		class="origin-right text-right font-semibold tabular-nums {klass} {ink}"
		in:scale={{ start: 0.9, opacity: 0.6, duration: grow }}
	>
		<span class="strike" data-struck={strike}>{amount}</span>
	</span>
{/key}
<span class="flex min-w-0 items-start gap-2 {klass}">
	<!-- German compounds ("Rinderhackfleischbällchen") outrun a 320px row, so
	     they hyphenate; the limit keeps "Muskatnuss" whole on the next line. -->
	<span class="min-w-0 flex-1 break-words hyphens-auto [hyphenate-limit-chars:12_6_6]">
		{#if link?.recipe || own}
			<span class={struck ? 'text-text-muted' : 'text-text'}>
				<!-- Struck like any line, but not the "×" nor the book. -->
				{#if unit}<span
						class="font-semibold {ink} {ingredient.linkedAs === 'servings' ? 'strike' : ''}"
						data-struck={strike}>{unit}</span
					>{/if}
				<LinkMark
					after={!!unit}
					caption={linkTitle(ingredient, link)}
					{href}
					closed={own}
					{struck}
					{hung}
				/>
			</span>
		{:else}
			<!-- One struck run, so the space between unit and name is struck too. -->
			<span class="strike {struck ? 'text-text-muted' : 'text-text'}" data-struck={strike}>
				{#if unit}
					<span class="font-semibold {ink}">{unit}</span>
				{/if}
				{ingredient.name}
			</span>
		{/if}
		{#if ingredient.note}
			<span class="text-caption text-text-muted">({ingredient.note})</span>
		{/if}
		{#if own}
			<span class="block text-caption text-pretty text-text-muted">{m.cook_own_only()}</span>
		{/if}
		{@render children?.()}
	</span>
	{@render end?.()}
</span>
