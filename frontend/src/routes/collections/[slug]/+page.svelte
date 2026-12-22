<script lang="ts">
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import { tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { ApiError } from '#lib/api/client.js';
	import { addCollectionRecipe, getCollection } from '#lib/api/collections.js';
	import { listRecipes, type RecipeCard as Card } from '#lib/api/recipes.js';
	import collectionArt from '$brand/lockups/rezepte-mascot-collection.webp?url';
	import AddRecipesDialog from '#lib/components/collections/AddRecipesDialog.svelte';
	import CollectionHeader from '#lib/components/collections/CollectionHeader.svelte';
	import HeadingLine from '#lib/components/ui/HeadingLine.svelte';
	import NoteEmptyState from '#lib/components/ui/NoteEmptyState.svelte';
	import RecipeCard from '#lib/components/recipe/RecipeCard.svelte';
	import RecipeGrid from '#lib/components/recipe/RecipeGrid.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import { collectionFull, MAX_RECIPES } from '#lib/collections/counts.js';
	import { recipesCount } from '#lib/recipe/format.js';
	import { collectionsHref } from '#lib/collections/links.js';
	import { leaveOnClick, leaveTo } from '#lib/history.js';
	import { m } from '#lib/paraglide/messages.js';
	import { collectionPolicyCopy, failureHint, type Failure } from '#lib/recipe/access.js';
	import { coverMotifs, listedMotifs } from '#lib/recipe/motif.js';
	import { appendPage, isLastPage } from '#lib/recipe/paging.js';
	import { shell } from '#lib/shell.svelte.js';
	import { dismissErrors, shortTitle } from '#lib/ui/toast.js';
	import { refusedWith } from '#lib/validation/server-errors.js';
	import type { PageProps, Snapshot } from './$types';

	let { data }: PageProps = $props();
	const collection = $derived(data.collection);

	// The cards in the collection's order: the loader's first page, then more
	// on "Load more". A new load (another collection, or back from the editor)
	// starts over, and `snapshot` brings the pages back with the place in them.
	let items = $derived(data.recipes.items);
	let pageNum = $derived(data.recipes.page);
	// As the newest reply has it: others add recipes while this page is open.
	let total = $derived(data.recipes.total);
	let lastPage = $derived(isLastPage(data.recipes));
	let loading = $state(false);
	// The text cards' drawings, recorded as the overview records them, so a
	// recipe opened from here draws the card's drawing on its cover.
	const motifs = $derived(coverMotifs(items));
	$effect(() => {
		for (const [id, motif] of motifs) listedMotifs.set(id, motif);
	});

	/** Adds the pages up to `upTo`, as far as there are any; false when they did not come. */
	async function loadMore(upTo = pageNum + 1): Promise<boolean> {
		const from = data.recipes;
		const last = Math.min(upTo, Math.ceil(total / from.limit));
		const missing = Array.from({ length: last - pageNum }, (_, i) => pageNum + 1 + i);
		if (missing.length === 0) return true;
		loading = true;
		try {
			const pages = await Promise.all(
				missing.map((page) => listRecipes({ collection: collection.id, sort: 'collection', page }))
			);
			// A load that replaced the page meanwhile keeps its own cards.
			if (from !== data.recipes) return false;
			items = appendPage(
				items,
				pages.flatMap((next) => next.items)
			);
			const next = pages[pages.length - 1];
			pageNum = next.page;
			total = next.total;
			lastPage = isLastPage(next);
			return true;
		} catch {
			toast.error(m.overview_load_error());
			return false;
		} finally {
			loading = false;
		}
	}

	/**
	 * Back from a recipe, the reader lands where they left the cards. The
	 * router scrolls as the page mounts, when it holds the first page only,
	 * so past that the browser clamps the place: the pages that were loaded
	 * come first, then the scroll, as on the overview.
	 */
	export const snapshot: Snapshot<{ pages: number; y: number }> = {
		capture: () => ({ pages: pageNum, y: window.scrollY }),
		restore: async ({ pages, y }) => {
			if (pages < 2 || !(await loadMore(pages))) return;
			await tick();
			window.scrollTo(0, y);
		}
	};

	// --- Adding recipes in place --------------------------------------------

	const have = $derived(new Set(collection.recipes.map((r) => r.id)));
	const room = $derived(Math.max(0, MAX_RECIPES - have.size));
	let pickerOpen = $state(false);

	// The phone's "+" offers it first, above the ways to something new.
	$effect(() => {
		if (!collection.canEdit) return;
		shell.first = {
			label: m.new_sheet_collection(),
			hint: room === 0 ? collectionFull() : m.new_sheet_collection_hint(),
			disabled: room === 0,
			open: () => (pickerOpen = true)
		};
		return () => (shell.first = undefined);
	});

	let section = $state<HTMLElement>();

	const missing = (error: unknown) => error instanceof ApiError && error.status === 404;

	/**
	 * Adds the picked recipes at once, in the order they were ticked, one by
	 * one: the whole document would write back this page's copy of it, over
	 * what others changed since. The first refusal ends it; the dialog
	 * says so and keeps the picks that did not go in, but for a locked one.
	 * ponytail: a request per recipe; an endpoint that takes several if people add dozens.
	 */
	async function add(recipes: Card[]): Promise<Failure | null> {
		dismissErrors();
		const { id, title, createdBy } = collection;
		// Left meanwhile: nothing more is sent, and what follows would act on
		// the page that is open now.
		const here = page.url.pathname;
		const left = () => page.url.pathname !== here;
		let count = 0;
		let refused: unknown;
		for (const recipe of recipes) {
			if (left()) return null;
			try {
				await addCollectionRecipe(id, recipe.id);
				count++;
			} catch (error) {
				refused = error;
				if (!missing(error)) break;
				// The recipe or the collection: a deleted recipe is left out.
				try {
					await getCollection(id);
					refused = undefined;
				} catch (gone) {
					refused = gone;
					break;
				}
			}
		}
		if (left()) return null;
		// A 401 already sends the browser to the login page.
		if (refused instanceof ApiError && refused.status === 401) return null;
		if (missing(refused)) {
			toast.error(m.collection_save_gone());
			await leaveTo(collectionsHref());
			return null;
		}
		const locked = refusedWith(refused, 'locked');
		const full = refusedWith(refused, 'too_many');
		if (count > 0 || locked || full) {
			// The load brings the first page only: what was on screen comes back.
			const place = snapshot.capture();
			await invalidateAll();
			await snapshot.restore(place);
		}
		if (refused === undefined) {
			if (count < recipes.length) toast(m.collection_add_gone());
			// They go to the end, which a long collection does not show.
			else toast.success(m.recipe_collections_added({ title: shortTitle(title) }));
			return null;
		}
		const why = locked
			? collectionPolicyCopy().notice.other(createdBy.displayName)
			: full
				? collectionFull()
				: m.recipe_collections_error({ title });
		const failure =
			count === 0
				? { title: why, text: failureHint(refused) }
				: {
						title: (count === 1 ? m.collection_add_partial_one : m.collection_add_partial)({
							count,
							total: recipes.length
						}),
						text: failureHint(refused) ?? why
					};
		if (!locked) return failure;
		// Nothing more goes in: the dialog closes over it.
		toast.error(failure.title, { description: failure.text });
		return null;
	}

	/** The focus goes to "Add recipes", also from the phone's "+", whose sheet
	 * is gone; once that is full or locked, to the first card or the way back. */
	function closeFocus(event: Event) {
		event.preventDefault();
		const next = ['[data-add-recipes]:enabled', '[data-card] a', 'a'];
		next
			.map((at) => section?.querySelector<HTMLElement>(at))
			.find(Boolean)
			?.focus({ preventScroll: true });
	}
</script>

<svelte:head>
	<title>{collection.title} · {m.app_name()}</title>
</svelte:head>

<section bind:this={section} class="pt-5 md:pt-8">
	<!-- The overview's running head, with the section as the way back: this
	     page is one of its collections. The cards take the overview's size
	     (card-size.svelte.ts); this page has no control of its own. -->
	<div
		class="mb-5 flex items-center gap-2.5 text-caption whitespace-nowrap text-text-muted md:mb-7"
	>
		<a
			href={collectionsHref()}
			onclick={leaveOnClick(collectionsHref())}
			aria-label={m.collection_back()}
			class="tap-44 -mx-1.5 -my-2 flex items-center gap-1.5 rounded-pill px-1.5 py-2 font-display text-body font-medium text-accent-foreground italic hover:underline focus-visible:outline-2 focus-visible:outline-primary dark:text-primary"
		>
			<ArrowLeft class="size-4 not-italic" strokeWidth={2.25} aria-hidden="true" />
			{m.overview_scope_collections()}
		</a>
		<span
			aria-hidden="true"
			class="min-w-4 flex-1 translate-y-0.5 border-b-2 border-dotted border-handle"
		></span>
	</div>

	<CollectionHeader {collection} full={room === 0} onadd={() => (pickerOpen = true)} />

	{#if items.length === 0}
		<!-- The recipe overview's empty page, at the distance it keeps under its
		     plate: what fills a collection, with the button in the header above.
		     A reader who may not fill it reads who does, and gets nothing to do. -->
		<div class="mt-6 md:mt-9">
			{#if collection.canEdit}
				<NoteEmptyState
					art={collectionArt}
					title={m.collection_empty_title()}
					steps={[
						[m.collection_add_recipes(), m.collection_empty_step_add_hint()],
						[m.collection_empty_step_order(), m.collection_empty_step_order_hint()],
						[m.collection_empty_step_cook(), m.collection_empty_step_cook_hint()]
					]}
				/>
			{:else}
				{@const author = collection.createdBy.displayName}
				<NoteEmptyState
					art={collectionArt}
					title={m.collection_empty_title()}
					todo={false}
					steps={[
						[
							m.collection_empty_other_step_fill({ author }),
							m.collection_empty_other_step_fill_hint({ author })
						],
						[m.collection_empty_other_step_then(), m.collection_empty_step_cook_hint()]
					]}
				/>
			{/if}
		</div>
	{:else}
		<!-- More air above than below: the line belongs to the cards. -->
		<HeadingLine title={m.nav_recipes()} class="mt-9 mb-3.5 md:mt-16 md:mb-5">
			<span class="tabular-nums">{recipesCount(total)}</span>
		</HeadingLine>
		<RecipeGrid>
			{#each items as recipe (recipe.id)}
				<RecipeCard {recipe} motif={motifs.get(recipe.id)} />
			{/each}
		</RecipeGrid>
		<!-- The button's row stays once more were loaded, as on the overview. -->
		{#if !lastPage || pageNum > 1}
			<div class="mt-8 flex h-10 justify-center">
				{#if !lastPage}
					<Button variant="secondary" onclick={() => loadMore()} disabled={loading}>
						{m.overview_load_more()}
					</Button>
				{/if}
			</div>
		{/if}
	{/if}
</section>

<!-- Its picks belong to this collection; the router keeps the page for the next one. -->
{#key collection.id}
	<AddRecipesDialog
		bind:open={pickerOpen}
		{have}
		stored={collection}
		{room}
		onadd={add}
		onclosefocus={closeFocus}
	/>
{/key}
