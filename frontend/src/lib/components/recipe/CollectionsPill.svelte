<script lang="ts">
	import { resolve } from '$app/paths';
	import type { CollectionRef } from '#lib/api/recipes.js';
	import { collectionsCount } from '#lib/collections/counts.js';
	import { recipesCount } from '#lib/recipe/format.js';
	import CollectionCover from '#lib/components/collections/CollectionCover.svelte';
	import CollectionLock from '#lib/components/collections/CollectionLock.svelte';
	import AddRow from '#lib/components/ui/AddRow.svelte';
	import LinkListDialog from '#lib/components/ui/LinkListDialog.svelte';
	import LinkRow from '#lib/components/ui/LinkRow.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import HeadPill, { headFace, headFaces } from './HeadPill.svelte';

	/**
	 * The collections a recipe is in, as a pill in its head. One: a way
	 * straight to it. Several: their list, with "Add to collection" pinned at
	 * its foot. None: nothing; the recipe's menu adds it to one.
	 */
	let {
		collections,
		onadd
	}: {
		/** As the recipe carries them, by title. */
		collections: CollectionRef[];
		/** Opens the picker. */
		onadd: () => void;
	} = $props();

	let open = $state(false);
	const count = $derived(collections.length);
	const shown = $derived(headFaces(collections, (c) => !!c.picture));

	const hrefOf = (slug: string) => resolve('/collections/[slug]', { slug });
</script>

{#snippet faces()}
	{#each shown as c (c.id)}
		<CollectionCover collectionId={c.id} picture={c.picture} class={headFace} />
	{/each}
{/snippet}

{#snippet foot()}
	<AddRow
		label={m.recipe_collections_add()}
		class="md:mr-auto md:-ml-2 md:basis-auto"
		onclick={() => {
			open = false;
			onadd();
		}}
	/>
{/snippet}

{#if count === 1}
	<HeadPill
		href={hrefOf(collections[0].slug)}
		lead={m.recipe_collections_pill_lead()}
		fact={collections[0].title}
		{faces}
	/>
{:else if count > 1}
	<HeadPill
		onclick={() => (open = true)}
		lead={m.recipe_collections_pill_lead()}
		fact={collectionsCount(count)}
		{faces}
	/>
	<LinkListDialog bind:open title={m.recipe_collections_list_title({ count })} {foot}>
		{#each collections as c (c.id)}
			<LinkRow
				href={hrefOf(c.slug)}
				onclick={() => (open = false)}
				title={c.title}
				lines={1}
				sub={recipesCount(c.recipeCount)}
			>
				{#snippet media()}
					<CollectionCover collectionId={c.id} picture={c.picture} class="size-10 rounded-md" />
				{/snippet}
				{#snippet titleEnd()}
					{#if c.locked}
						<CollectionLock class="text-text-muted" />
					{/if}
				{/snippet}
			</LinkRow>
		{/each}
	</LinkListDialog>
{/if}
