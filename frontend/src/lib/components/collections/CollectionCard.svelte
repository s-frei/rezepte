<script lang="ts">
	import { resolve } from '$app/paths';
	import type { CollectionCard as CollectionCardData } from '#lib/api/collections.js';
	import CardFrame from '#lib/components/recipe/CardFrame.svelte';
	import CutText from '#lib/components/recipe/CutText.svelte';
	import RecipeThumb, { coverOf } from '#lib/components/recipe/RecipeThumb.svelte';
	import CardLink from '#lib/components/ui/CardLink.svelte';
	import PersonMark from '#lib/components/ui/PersonMark.svelte';
	import { recipesCount } from '#lib/collections/counts.js';
	import { authorLabel } from '#lib/recipe/authorship.js';
	import CollectionCover from './CollectionCover.svelte';
	import CollectionLock from './CollectionLock.svelte';

	/**
	 * A collection in the overview's grid: a divider from a recipe box. Card
	 * stock with a tab standing up at its top left, which carries the
	 * recipe count and the lock; the picture with the creator's circle in
	 * its corner; the title, the description as its caption; and at the
	 * foot a band with the first recipes as small tiles.
	 */
	let {
		collection,
		rise = null
	}: {
		collection: CollectionCardData;
		/** Its place in a batch "Load more" brought (`CardFrame`). */
		rise?: number | null;
	} = $props();

	const uid = $props.id();
	const titleId = `${uid}-title`;

	const count = $derived(recipesCount(collection.recipeCount));
	const collectionHref = $derived(resolve('/collections/[slug]', { slug: collection.slug }));
	const described = $derived(collection.description.trim() !== '');

	const titleType =
		'clamp-ink line-clamp-2 font-display leading-(--text-card--line-height) font-medium text-balance wrap-break-word hyphenate-words [grid-area:1/1]';
	const captionType =
		'clamp-ink line-clamp-2 text-caption leading-snug text-pretty wrap-break-word hyphenate-words [grid-area:1/1]';

	/** How many slots fit the band by the card's width, so a tile is as large
	 * on every card of a grid. The last is "+N" only when recipes are left
	 * over, so "+1" never stands where the recipe fits. */
	const SLOTS = [
		{ slots: 3, on: 'flex', off: 'hidden' },
		{ slots: 4, on: '@min-[10.25rem]:flex', off: '@min-[10.25rem]:hidden' },
		{ slots: 5, on: '@min-[16rem]:flex', off: '@min-[16rem]:hidden' }
	];
	const where = (fits: (slots: number) => boolean) =>
		SLOTS.map(({ slots, on, off }) => (fits(slots) ? on : off)).join(' ');
	const recipeShown = (i: number) =>
		where((slots) => i < (collection.recipeCount > slots ? slots - 1 : slots));
	// Every tile's hairline is an outline, drawn over the photo where an
	// inset ring would sit under it; the radius is a share of the side, so
	// a tile keeps its shape at every size.
	const tile =
		"relative aspect-square min-w-0 shrink basis-8 overflow-hidden rounded-[28%] shadow-tile outline-1 -outline-offset-1 outline-border @min-[16rem]:basis-10 dark:shadow-tile-dark dark:after:pointer-events-none dark:after:absolute dark:after:inset-0 dark:after:rounded-[inherit] dark:after:inset-shadow-lit dark:after:content-['']";
	const more =
		'items-center justify-center bg-surface text-micro font-medium tracking-tighter whitespace-nowrap text-text-muted tabular-nums @min-[16rem]:text-caption @min-[16rem]:tracking-normal';
</script>

<!-- The tab and the card are one silhouette: the card's top-left corner is
     square under the tab, and a small inward curve joins the tab's foot to
     the card's edge. The focus ring is a filter on the whole of it
     (`.collection-card`). The shadow and the dark-mode edge are the two
     boxes' own, behind both: a filter on every card held Safari up for a
     tenth of a second at each change of the list. -->
<CardFrame
	id={collection.id}
	labelledby={titleId}
	{rise}
	outline={false}
	class="collection-card before:absolute before:inset-x-0 before:top-7 before:bottom-0 before:-z-10 before:rounded-3xl before:rounded-tl-none desk:before:top-8 desk:before:rounded-4xl desk:before:rounded-tl-none roomy:before:rounded-5xl roomy:before:rounded-tl-none"
>
	<div class="flex min-w-0">
		<p
			class="tab relative flex h-7 min-w-0 items-center gap-1.5 rounded-t-xl bg-surface px-3 pt-0.5 text-caption font-semibold whitespace-nowrap text-accent-foreground tabular-nums before:absolute before:inset-0 before:-z-10 before:rounded-[inherit] desk:h-8 desk:rounded-t-2xl desk:px-4"
		>
			<span class="truncate">{count}</span>
			{#if collection.locked}
				<CollectionLock />
			{/if}
		</p>
		<span aria-hidden="true" class="tab-foot mt-auto size-2.5 shrink-0 desk:size-3"></span>
	</div>
	<div
		class="rounded-3xl rounded-tl-none bg-surface p-1.5 desk:rounded-4xl desk:rounded-tl-none desk:p-2 roomy:rounded-5xl roomy:rounded-tl-none"
	>
		<!-- The creator's circle tucked into the picture's corner, concentric
		     with it (the corner's radius minus the circle's). Show only. -->
		<div class="relative overflow-hidden rounded-xl desk:rounded-2xl roomy:rounded-3xl">
			<!-- The shelf in the middle with air around it, clear of the mark. -->
			<CollectionCover
				collectionId={collection.id}
				picture={collection.picture}
				class="block aspect-[3/2] w-full items-center! *:h-[50%]"
			/>
			<span
				role="img"
				aria-label={authorLabel(collection.createdBy, collection.createdBy)}
				class="absolute right-1.5 bottom-1.5 flex desk:right-1.25 desk:bottom-1.25 roomy:right-1.5 roomy:bottom-1.5"
			>
				<PersonMark person={collection.createdBy} size="corner" scrim={!!collection.picture} />
			</span>
		</div>
		<!-- Title and caption as one block, as far from the picture as from
		     the band. A phone's two columns leave the caption out, where it
		     kept three or four words (`desk:`). -->
		<div
			class="px-1.5 pt-1.75 desk:px-2 {collection.recipeCount > 0
				? described
					? 'pb-3 desk:pb-2'
					: 'pb-3 desk:pb-3.25'
				: 'pb-1.5 desk:pb-2'}"
		>
			<div class="grid grid-cols-1 text-card-sm desk:text-card">
				<CutText
					as="h3"
					id={titleId}
					text={collection.title}
					type={titleType}
					tone="text-text"
					fit="var(--text-caption)"
				>
					{#snippet wrap(title)}
						<CardLink
							href={collectionHref}
							class="outline-none after:absolute after:inset-0 after:z-10 after:content-['']"
						>
							{@render title()}
						</CardLink>
					{/snippet}
				</CutText>
			</div>
			{#if described}
				<div data-caption class="mt-1 hidden grid-cols-1 text-text-muted desk:grid">
					<CutText text={collection.description} type={captionType} />
				</div>
			{/if}
		</div>
		<!-- The band: the card's foot, edge to edge, the box's inside under
		     the paper. An empty collection has none: the tab says so. -->
		{#if collection.recipeCount > 0}
			<div
				data-band
				class="-mx-1.5 -mb-1.5 rounded-b-3xl bg-tray px-3 py-3 inset-shadow-tray dark:inset-shadow-tray-dark desk:-mx-2 desk:-mb-2 desk:rounded-b-4xl desk:px-4 roomy:rounded-b-5xl"
			>
				<ul
					aria-hidden="true"
					class="flex h-8 items-center gap-1 @min-[16rem]:h-10 @min-[16rem]:gap-1.5"
				>
					{#each collection.preview as recipe, i (recipe.id)}
						<li class="{tile} {recipeShown(i)}">
							<RecipeThumb
								recipeId={recipe.id}
								title={recipe.title}
								image={coverOf(recipe)}
								fallback="drawing"
								loading="lazy"
								photo="bg-skeleton"
								class="size-full"
							/>
						</li>
					{/each}
					{#each SLOTS as { slots } (slots)}
						{#if collection.recipeCount > slots}
							<li class="{tile} {more} {where((s) => s === slots)}">
								+{collection.recipeCount - slots + 1}
							</li>
						{/if}
					{/each}
				</ul>
			</div>
		{/if}
	</div>
</CardFrame>

<style>
	:global(.collection-card)::before,
	.tab::before {
		box-shadow: var(--tabbed-shadow);
	}
	/* The focus ring hugs the whole silhouette, tab included. */
	:global(.collection-card.collection-card:has(:is(a, [role='link']):focus-visible)) {
		filter: drop-shadow(2px 0 0 var(--color-primary)) drop-shadow(-2px 0 0 var(--color-primary))
			drop-shadow(0 2px 0 var(--color-primary)) drop-shadow(0 -2px 0 var(--color-primary));
	}
	@media (forced-colors: active) {
		:global(.collection-card) {
			outline: 1px solid CanvasText;
		}
	}
	/* The inward curve where the tab meets the card's top edge: card stock
	   outside a quarter circle, so the tab grows out of the card. It is
	   as high as the tab's straight side (its height less its radius), so
	   curve meets curve; the two overlap by a pixel, and the tab ends on a
	   whole one where the browser can round it. Anything else shows as a step
	   in the ring and the hairline. */
	.tab {
		width: calc-size(max-content, round(up, size, 1px));
	}
	.tab-foot {
		box-shadow: -1px 0 var(--color-surface);
		background: radial-gradient(
			circle at 100% 0,
			transparent calc(100% / 1.4142 - 1.25px),
			var(--tabbed-edge) calc(100% / 1.4142 - 0.75px) calc(100% / 1.4142 - 0.25px),
			var(--color-surface) calc(100% / 1.4142 + 0.25px)
		);
	}
</style>
