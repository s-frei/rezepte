<script lang="ts">
	import { resolve } from '$app/paths';
	import type { RecipeRef } from '#lib/api/recipes.js';
	import { m } from '#lib/paraglide/messages.js';
	import HeadPill, { headFace, headFaces } from './HeadPill.svelte';
	import RecipeListDialog from './RecipeListDialog.svelte';
	import RecipeThumb, { coverOf } from './RecipeThumb.svelte';

	// The recipes that use this one, so an edit is made knowing what it
	// touches: one quiet pill that opens the list, or with one user leads
	// straight there.
	let {
		recipes,
		editable = false
	}: {
		recipes: RecipeRef[];
		/** The reader may edit this recipe: only then the list says an edit reaches them all. */
		editable?: boolean;
	} = $props();

	let open = $state(false);
	const count = $derived(recipes.length);
	const shown = $derived(headFaces(recipes, (recipe) => !!recipe.coverImageId));
</script>

{#snippet faces()}
	{#each shown as recipe (recipe.id)}
		<RecipeThumb
			recipeId={recipe.id}
			title={recipe.title}
			image={coverOf(recipe)}
			fallback="drawing"
			class={headFace}
		/>
	{/each}
{/snippet}

{#if count === 1}
	<HeadPill
		data-used-in
		href={resolve('/recipes/[slug]', { slug: recipes[0].slug })}
		lead={m.used_in()}
		fact={recipes[0].title}
		{faces}
	/>
{:else if count > 1}
	<HeadPill
		data-used-in
		onclick={() => (open = true)}
		lead={m.used_in()}
		fact={m.used_in_recipes({ count })}
		{faces}
	/>
	<RecipeListDialog
		bind:open
		title={m.used_in_title({ count })}
		text={editable ? m.used_in_edit() : undefined}
		{recipes}
	/>
{/if}
