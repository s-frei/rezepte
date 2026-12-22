<script lang="ts">
	import { resolve } from '$app/paths';
	import type { RecipeRef } from '#lib/api/recipes.js';
	import LinkListDialog from '#lib/components/ui/LinkListDialog.svelte';
	import LinkRow from '#lib/components/ui/LinkRow.svelte';
	import RecipeThumb, { coverOf } from './RecipeThumb.svelte';

	// Recipes in a `LinkListDialog`, each a way to it, or with `plain` only
	// its name, over a question that is still open.
	let {
		open = $bindable(false),
		title,
		text,
		recipes,
		plain = false
	}: {
		open?: boolean;
		title: string;
		text?: string;
		recipes: RecipeRef[];
		plain?: boolean;
	} = $props();
</script>

<LinkListDialog bind:open {title} {text}>
	{#each recipes as recipe (recipe.id)}
		<LinkRow
			href={plain ? undefined : resolve('/recipes/[slug]', { slug: recipe.slug })}
			onclick={() => (open = false)}
			title={recipe.title}
			lines="all"
		>
			{#snippet media()}
				<RecipeThumb
					recipeId={recipe.id}
					title={recipe.title}
					image={coverOf(recipe)}
					fallback="drawing"
					class="size-10 rounded-md"
				/>
			{/snippet}
		</LinkRow>
	{/each}
</LinkListDialog>
