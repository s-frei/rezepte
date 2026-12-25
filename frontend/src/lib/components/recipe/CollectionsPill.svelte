<script lang="ts">
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { resolve } from '$app/paths';
	import type { CollectionRef } from '#lib/api/recipes.js';
	import { collectionsCount, recipesCount } from '#lib/collections/counts.js';
	import CollectionCover from '#lib/components/collections/CollectionCover.svelte';
	import CollectionLock from '#lib/components/collections/CollectionLock.svelte';
	import AddRow from '#lib/components/ui/AddRow.svelte';
	import LinkListDialog from '#lib/components/ui/LinkListDialog.svelte';
	import LinkRow from '#lib/components/ui/LinkRow.svelte';
	import { m } from '#lib/paraglide/messages.js';

	/**
	 * The collections a recipe is in, as a pill in its head. One: a way
	 * straight to it. Several: their list, with "Add to collection" pinned at
	 * its foot. None: nothing; the recipe's menu adds it to one. Collection
	 * pictures are rounded squares, people's faces circles, so neither reads
	 * as the other.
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
	// Pictures first, as a face stack puts photos first.
	const faces = $derived(
		[...collections].sort((a, b) => Number(!!b.picture) - Number(!!a.picture)).slice(0, 3)
	);

	// Below `md` the pill spans the column, from `md` it hugs its content. The
	// pictures keep clear of its round end, square as they are.
	const pill =
		'group tap-44 inline-flex max-w-full min-w-0 items-center gap-2.5 rounded-pill border border-border py-1 pr-3 pl-2 text-body-sm text-text-muted transition hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary max-md:w-full';

	const hrefOf = (slug: string) => resolve('/collections/[slug]', { slug });
</script>

{#snippet inner(fact: string)}
	<span class="flex shrink-0 -space-x-2" aria-hidden="true">
		{#each faces as c (c.id)}
			<CollectionCover
				collectionId={c.id}
				picture={c.picture}
				class="size-7 rounded-word ring-background transition not-first:ring-2 group-hover:ring-surface"
			/>
		{/each}
	</span>
	<!-- A fact too long for the column ends in an ellipsis, inside a long word too. -->
	<span class="min-w-0 truncate"
		>{`${m.recipe_collections_pill_lead()} `}<span class="font-semibold text-text">{fact}</span
		></span
	>
	<ChevronRight class="size-4 shrink-0 max-md:ml-auto" aria-hidden="true" />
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
	<a href={hrefOf(collections[0].slug)} class={pill}>{@render inner(collections[0].title)}</a>
{:else if count > 1}
	<button type="button" aria-haspopup="dialog" onclick={() => (open = true)} class={pill}
		>{@render inner(collectionsCount(count))}</button
	>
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
