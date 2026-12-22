<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ImageFocus } from '#lib/images/focus.js';
	import CutText from '#lib/components/recipe/CutText.svelte';
	import RecipeThumb, { coverOf } from '#lib/components/recipe/RecipeThumb.svelte';

	/**
	 * A recipe in a row: its picture in small and its title, with a line
	 * under it. The row itself (a list item, a drag row) is the caller's. A
	 * recipe without a photo shows the card's drawing; the title takes
	 * three lines at most, two from `md` and one from `lg` on, and is cut after
	 * a word, never a hyphen (`CutText`), unless the list needs it whole.
	 */
	let {
		recipe,
		muted = false,
		wrap = false,
		sub
	}: {
		recipe: {
			id: string;
			title: string;
			coverImageId: string | null;
			coverFocus: ImageFocus | null;
			coverWidth: number | null;
			coverHeight: number | null;
		};
		/** Set aside, such as a recipe already in the list: thumb and title fade. */
		muted?: boolean;
		/** Two title lines from `lg` on too, for a list to pick from rather than
		 * to arrange; `whole`, where names alike must be told apart, all of them. */
		wrap?: boolean | 'whole';
		/** Under the title, muted. */
		sub?: Snippet;
	} = $props();
</script>

<RecipeThumb
	recipeId={recipe.id}
	title={recipe.title}
	image={coverOf(recipe)}
	fallback="drawing"
	loading="lazy"
	draggable="false"
	photo="bg-skeleton"
	class="size-11 shrink-0 rounded-md ring-1 ring-border {muted ? 'opacity-60' : ''}"
/>
<span class="min-w-0 flex-1">
	{#if wrap === 'whole'}
		<span
			class="block font-semibold wrap-break-word hyphens-auto [hyphenate-limit-chars:12_4_4] {muted
				? 'text-text-muted'
				: ''}">{recipe.title}</span
		>
	{:else}
		<span class="grid grid-cols-1 {muted ? 'text-text-muted' : ''}">
			<CutText
				text={recipe.title}
				type="[grid-area:1/1] line-clamp-3 font-semibold wrap-break-word hyphens-auto [hyphenate-limit-chars:12_4_4] max-[22.5rem]:line-clamp-4 md:line-clamp-2 {wrap
					? ''
					: 'text-body-sm leading-snug md:text-body md:leading-snug lg:line-clamp-1 lg:hyphens-none'}"
			/>
		</span>
	{/if}
	{#if sub}<span class="block text-caption text-text-muted">{@render sub()}</span>{/if}
</span>
