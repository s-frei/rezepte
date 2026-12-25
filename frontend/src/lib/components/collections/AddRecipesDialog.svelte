<script lang="ts">
	import { tick as settled, untrack } from 'svelte';
	import { Dialog } from 'bits-ui';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import type { RecipeCard } from '#lib/api/recipes.js';
	import type { Collection } from '#lib/api/collections.js';
	import { collectionFull } from '#lib/collections/counts.js';
	import { leftOut, tickedFirst } from '#lib/collections/draft.js';
	import RecipeOption from '#lib/components/editor/RecipeOption.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import CheckRow from '#lib/components/ui/CheckRow.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import LoadFailure from '#lib/components/ui/LoadFailure.svelte';
	import Notice from '#lib/components/ui/Notice.svelte';
	import ResponsiveDialog from '#lib/components/ui/ResponsiveDialog.svelte';
	import Skeleton from '#lib/components/ui/Skeleton.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import type { Failure } from '#lib/recipe/access.js';
	import { RecipeSearch } from '#lib/recipe/recipe-search.svelte.js';
	import { listFade } from '#lib/ui/list-fade.js';

	/**
	 * Picks recipes for a collection, several at once: a search over the
	 * recipes, the ones changed last without a text. What the collection
	 * holds is left out there, and shows ticked and fixed among the hits of a
	 * text. The picks outlive Escape and a press outside; "Cancel" and a
	 * finished add drop them. It writes nothing: `onadd` gets the
	 * picked recipes in the order they were ticked. One that sends them
	 * answers what failed when some did not go in: the dialog then stays open,
	 * says so and keeps the picks `have` still lacks.
	 */
	let {
		open = $bindable(false),
		ticked = $bindable([]),
		have,
		stored,
		room,
		onadd,
		onclosefocus
	}: {
		open?: boolean;
		/** The picks, for a caller that shows what waits in the closed dialog. */
		ticked?: RecipeCard[];
		/** The ids the collection holds. */
		have: Set<string>;
		/** The collection as the service holds it; null while it is new. */
		stored: Pick<Collection, 'id' | 'recipes'> | null;
		/** How many more the collection takes. */
		room: number;
		onadd: (recipes: RecipeCard[]) => void | Promise<Failure | null>;
		/** For a caller whose opener may be gone once the dialog closes. */
		onclosefocus?: (event: Event) => void;
	} = $props();

	const search = new RecipeSearch({ limit: 50, leaveOut: () => leftOut(stored, have) });
	let query = $state('');
	/** Without what the collection got meanwhile, by an Undo or a try that
	 * stopped halfway. */
	const picked = $derived(ticked.filter((r) => !have.has(r.id)));
	let adding = $state(false);
	let failure = $state.raw<Failure | null>(null);
	const searchId = 'collection-add-search';
	$effect(() => {
		if (!open) return;
		query = '';
		failure = null;
		return () => search.stop();
	});
	$effect(() => {
		if (open) search.query = query;
	});

	const isPicked = (recipe: RecipeCard) => picked.some((p) => p.id === recipe.id);
	// The picks lead the plain list, sorted as it arrives: a tick moves no row.
	const listed = $derived(
		search.answered === ''
			? tickedFirst(
					untrack(() => picked),
					search.found
				)
			: search.found
	);
	const full = $derived(picked.length >= room);
	/** No list stands under the search: an answer without a recipe, or none. */
	const bare = $derived(search.failed || (search.answered !== null && listed.length === 0));
	// More than fit when others filled the collection meanwhile.
	const blocked = $derived(picked.length === 0 || picked.length > room);
	const caption = $derived(
		search.answered ? m.collection_add_results() : m.collection_add_recent()
	);

	function tick(recipe: RecipeCard, on: boolean) {
		ticked = on ? [...picked, recipe] : picked.filter((p) => p.id !== recipe.id);
	}

	let list = $state<HTMLElement>();
	/** The button goes with the press: the list takes the focus on. */
	function retry() {
		list?.focus();
		search.retry();
	}

	/** The way out of a search without a hit. */
	function clear() {
		query = '';
		document.getElementById(searchId)?.focus();
	}

	function cancel() {
		ticked = [];
		open = false;
	}

	async function add() {
		if (adding) return;
		adding = true;
		failure = null;
		failure = (await onadd(picked)) ?? null;
		adding = false;
		if (!failure) {
			ticked = [];
			open = false;
			return;
		}
		// Disabled now, the button drops the focus it held.
		await settled();
		if (blocked) document.getElementById(searchId)?.focus();
	}
</script>

{#snippet body()}
	<!-- Title, search and caption stay put; only the list under them scrolls.
	     On a computer all of it has one height, and the list what the caption
	     and a failure leave, so the dialog keeps its size. -->
	<div class="flex min-h-0 flex-1 flex-col md:h-134 md:flex-none">
		<div class="shrink-0 {bare ? 'pb-3' : 'pb-2'}">
			<Dialog.Title class="font-display text-heading font-medium"
				>{m.collection_add_recipes()}</Dialog.Title
			>
			<div class="mt-3">
				<Input
					id={searchId}
					label={m.collection_add_search()}
					placeholder={m.overview_search_placeholder()}
					clear={m.overview_clear_search()}
					autocomplete="off"
					enterkeyhint="search"
					disabled={adding}
					bind:value={query}
				/>
			</div>
			<!-- One line that is there over every list, so nothing moves as the
		     count comes and goes. A message instead of a list comes right under
		     the field. -->
			{#if !bare || full || picked.length > 0}
				<div
					class="mt-4 flex min-h-lh items-baseline justify-between gap-3 text-caption font-semibold"
				>
					<p class="text-text-muted" aria-live="polite">
						{#if full}
							{collectionFull()}
						{:else if listed.length > 0}
							{caption}
						{/if}
					</p>
					<span
						aria-live="polite"
						class="whitespace-nowrap text-accent-foreground tabular-nums dark:text-primary"
						>{picked.length > 0 ? m.collection_add_selected({ count: picked.length }) : ''}</span
					>
				</div>
			{/if}
		</div>
		<div
			bind:this={list}
			tabindex="-1"
			class="-mx-2 min-h-0 flex-1 overflow-y-auto px-2 outline-none {listFade}"
		>
			<div role="status" class="text-body-sm text-text-muted *:[p]:py-1">
				{#if search.failed}
					<LoadFailure title={m.overview_load_error()} error={search.error} onretry={retry} />
				{:else if search.answered === null}
					<span class="sr-only">{m.common_loading()}</span>
					<div class="space-y-2" aria-hidden="true">
						<Skeleton class="h-14 rounded-md" />
						<Skeleton class="h-14 rounded-md" />
						<Skeleton class="h-14 rounded-md" />
					</div>
				{:else if listed.length === 0}
					<p>
						{search.answered
							? m.collection_add_none({ q: search.answered })
							: have.size > 0
								? m.collection_add_all_in()
								: m.overview_empty_title()}
					</p>
				{/if}
			</div>
			{#if search.answered && !search.failed && listed.length === 0}
				<Button variant="text" onclick={clear}>{m.overview_clear_search()}</Button>
			{/if}
			{#if listed.length > 0}
				<ul class="-mx-2 pb-1" aria-label={caption} aria-busy={search.pending}>
					{#each listed as recipe (recipe.id)}
						{@const inside = have.has(recipe.id)}
						{@const on = inside || isPicked(recipe)}
						<li class="list-none">
							<CheckRow
								checked={on}
								disabled={adding || inside || (!on && full)}
								label={recipe.title}
								onchange={(next) => tick(recipe, next)}
							>
								<RecipeOption {recipe} muted={inside} wrap sub={inside ? already : undefined} />
							</CheckRow>
						</li>
					{/each}
				</ul>
				{#if search.total > listed.length}
					<p class="pt-2 pb-3 text-caption text-text-muted">
						{m.collection_add_capped({
							count: listed.length,
							total: search.total.toLocaleString(getLocale())
						})}
					</p>
				{/if}
			{/if}
		</div>
		<!-- In the dialog, not in a toast, which would cover its title. -->
		{#if failure}
			<Notice icon={CircleAlert} alert role="alert" class="mt-2 mb-4 shrink-0" {...failure} />
		{/if}
	</div>
{/snippet}

{#snippet already()}{m.collection_add_in()}{/snippet}

{#snippet footer()}
	<Button variant="cancel" disabled={adding} onclick={cancel}>{m.common_cancel()}</Button>
	<Button disabled={blocked && !adding} busy={adding} onclick={add}>
		{picked.length > 0
			? m.collection_add_confirm({ count: picked.length })
			: m.collection_add_confirm_none()}
	</Button>
{/snippet}

<!-- While the picks are sent nothing closes it: a failure must find it open. -->
<ResponsiveDialog
	bind:open={
		() => open,
		(next) => {
			if (next || !adding) open = next;
		}
	}
	onCloseAutoFocus={onclosefocus}
	fill
	top
	bodyClass="flex flex-col overflow-hidden!"
	actions="mt-0"
	{body}
	{footer}
/>
