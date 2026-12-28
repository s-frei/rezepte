<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { resolve } from '$app/paths';
	import { toast } from 'svelte-sonner';
	import FileText from '@lucide/svelte/icons/file-text';
	import Info from '@lucide/svelte/icons/info';
	import {
		getRecipe,
		imageUrl,
		listRecipes,
		type Recipe,
		type RecipeCard
	} from '#lib/api/recipes.js';
	import { requestPdf } from '#lib/api/pdf.js';
	import type { Settings } from '#lib/api/settings.js';
	import { exportRecipes, saveBlob } from '#lib/api/transfer.js';
	import { listCollections, type CollectionCard } from '#lib/api/collections.js';
	import { comesAlong, tickedOf, type TransferCollection } from '#lib/transfer/collections.js';
	import { ApiError, isSignedOut } from '#lib/api/client.js';
	import { allPages } from '#lib/recipe/paging.js';
	import { bulkPdfRequest } from '#lib/recipe/bulk-pdf.js';
	import { leftOut } from '#lib/transfer/linked.js';
	import { printOptions } from '#lib/recipe/print-options.svelte.js';
	import ExportPdfDialog from './ExportPdfDialog.svelte';
	import RecipeNames from '#lib/components/recipe/RecipeNames.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Notice from '#lib/components/ui/Notice.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import Skeleton from '#lib/components/ui/Skeleton.svelte';
	import { slipGutter } from './TransferList.svelte';
	import TransferRow from './TransferRow.svelte';
	import TransferSlip from './TransferSlip.svelte';
	import TransferFoot from './TransferFoot.svelte';
	import TransferCollections from './TransferCollections.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { collectionsCount } from '#lib/collections/counts.js';
	import { failureHint } from '#lib/recipe/access.js';
	import { firstRows } from '#lib/ui/first-rows.svelte.js';
	import { dismissErrors, shortTitle } from '#lib/ui/toast.js';
	import { joinNames } from '#lib/user/holders.js';
	import { rules } from '#lib/validation/fields.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { load as remembered, save as remember } from '#lib/storage.js';

	/** Every recipe here; bindable so the import card can spot titles already here. */
	let {
		recipes = $bindable([]),
		settings = null,
		onready
	}: {
		recipes?: RecipeCard[];
		/** The instance's settings: "As PDF" shows only where the service can render PDFs. */
		settings?: Settings | null;
		/** Called once every recipe has loaded; the import card waits for it. */
		onready?: () => void;
	} = $props();

	let loading = $state(true);
	let loadFailed = $state(false);
	let query = $state('');
	let sort = $state('title');
	// Raw, replaced per tick: one write for "Tick all", where a key per recipe
	// told every reader 2,000 times.
	let ticked = $state.raw<ReadonlySet<string>>(new Set());
	// One export at a time; `kind` names the button that shows its progress.
	let progress = $state<null | { kind: 'zip' | 'pdf'; loaded: number; total: number | null }>(null);
	let pdfOpen = $state(false);
	/** Every collection here with its members; null until loaded. */
	let stored = $state.raw<CollectionCard[] | null>(null);
	let storedFailed = $state(false);
	let retrying = $state(false);
	let section = $state<HTMLElement>();
	/** Whether each collection comes along once a recipe of it is ticked, by slug; it does by default. */
	let take = $state<Record<string, boolean>>({});
	/** Those of `take` that ticking another collection held back, not the user. */
	const held = new SvelteSet<string>();

	const sortOptions = [
		{ value: 'title', label: m.settings_transfer_sort_title() },
		{ value: 'updated', label: m.settings_transfer_sort_updated() }
	];

	/** The card, and how high it stood when this device last loaded it: it
	 * keeps that height while it loads, so the list does not push the Import
	 * card down as it arrives.
	 * ponytail: one number per device; its first visit, a turned phone or a
	 * resized window jump once, as every visit did. Fetching the list in the
	 * page's `load` leaves no loading state to size. */
	let card = $state<HTMLElement>();
	const HEIGHT_KEY = 'transfer-export-height';
	/** Until the collections are in too: their section comes under the list. */
	const settling = $derived(loading || (stored === null && !storedFailed));

	async function load() {
		loading = true;
		loadFailed = false;
		try {
			const all = await allPages((page) => listRecipes({ page, limit: 100 }));
			recipes = all;
			onready?.();
		} catch (error) {
			loadFailed = !isSignedOut(error);
		} finally {
			loading = false;
		}
		await keepHeight();
	}
	/** Notes the card's height once the list and its collections stand. */
	async function keepHeight() {
		await tick();
		if (!card || settling) return;
		remember(HEIGHT_KEY, loadFailed || !recipes.length ? null : String(card.offsetHeight));
	}
	onMount(() => {
		void load();
		void loadCollections().then(keepHeight);
	});

	// ponytail: every page at once, as the recipes are loaded; a household has
	// tens of collections.
	async function loadCollections() {
		try {
			stored = await allPages((page) => listCollections({ members: true, page, limit: 100 }));
			storedFailed = false;
		} catch (error) {
			storedFailed = !isSignedOut(error);
		}
	}

	async function retryCollections() {
		if (retrying) return;
		retrying = true;
		await loadCollections();
		retrying = false;
		if (storedFailed) return;
		// The button went with its line; the section now there takes the focus.
		await tick();
		section?.focus();
	}

	/** The list's order, which the PDF follows too. One collator per order:
	 * `localeCompare` with a locale looks it up for every pair. */
	const compare = $derived.by((): ((a: RecipeCard, b: RecipeCard) => number) => {
		if (sort !== 'title') return (a, b) => b.updatedAt.localeCompare(a.updatedAt);
		const collator = new Intl.Collator(getLocale());
		return (a, b) => collator.compare(a.title, b.title);
	});
	/** Sorted once per order, not per keystroke of the search. */
	const sorted = $derived([...recipes].sort(compare));
	const shown = $derived.by(() => {
		const q = query.trim().toLocaleLowerCase();
		if (!q) return sorted;
		return sorted.filter(
			(r) =>
				r.title.toLocaleLowerCase().includes(q) ||
				r.tags.some((t) => t.toLocaleLowerCase().includes(q))
		);
	});
	/** The rows mounted; ticking, "Tick all" and the totals go by `shown` and `recipes`. */
	const mounted = firstRows(() => shown);
	const selected = $derived(recipes.filter((r) => ticked.has(r.id)));
	const byId = $derived(new Map(recipes.map((r) => [r.id, r])));
	/** The recipes the ticked ones link, near and far, that are not ticked. */
	const missing = $derived(
		leftOut(
			selected.map((r) => r.id),
			(id) => byId.get(id)?.linkedRecipeIds ?? []
		).flatMap((id) => byId.get(id) ?? [])
	);
	// The service refuses more in one export or one PDF; said here before it does.
	const tooManyZip = $derived(selected.length > rules.transfer.export.maxItems);
	const tooManyPdf = $derived(selected.length > rules.transfer.pdf.maxItems);
	const tooMany = $derived(
		tooManyZip
			? rules.transfer.export.maxItems
			: tooManyPdf && settings?.pdf.available
				? rules.transfer.pdf.maxItems
				: null
	);
	const bytes = $derived(selected.reduce((sum, r) => sum + r.imageBytes, 0));
	// Whole megabytes, and never "~0 MB" for a pick that carries photos.
	const size = $derived(
		new Intl.NumberFormat(getLocale(), {
			style: 'unit',
			unit: 'megabyte',
			maximumFractionDigits: 0
		}).format(bytes ? Math.max(1, Math.round(bytes / 1e6)) : 0)
	);
	const percent = $derived(
		progress?.total ? Math.min(99, Math.floor((progress.loaded / progress.total) * 100)) : null
	);

	/** Each collection holding a recipe of the list, with those recipes in its order. */
	const listed = $derived.by((): TransferCollection[] => {
		const notTicked = m.settings_transfer_collection_not_ticked();
		return (stored ?? []).flatMap((c) => {
			const rows = (c.recipeIds ?? []).flatMap((id) => {
				const r = byId.get(id);
				if (!r) return [];
				return [
					{
						key: r.id,
						title: r.title,
						thumb: r.coverImageId ? imageUrl(r.id, r.coverImageId, 'thumb') : null,
						crop: { focus: r.coverFocus, width: r.coverWidth, height: r.coverHeight },
						reason: ticked.has(r.id) ? null : notTicked
					}
				];
			});
			if (rows.length === 0) return [];
			return [
				{
					slug: c.slug,
					title: c.title,
					cover: { collectionId: c.id, picture: c.picture },
					recipes: rows
				}
			];
		});
	});
	/** Those with a ticked recipe when a recipe row was last ticked. They come
	 * first; ticking the collections themselves moves none from under the pointer. */
	let front = $state.raw(new Set<string>());
	/** In their own derived: a new `front` orders the rows, it does not build them again. */
	const collections = $derived([
		...listed.filter((c) => front.has(c.slug)),
		...listed.filter((c) => !front.has(c.slug))
	]);
	function tickRecipes(ids: string[], on: boolean) {
		const given = new Set(ids);
		ticked = new Set(on ? [...ticked, ...ids] : [...ticked].filter((id) => !given.has(id)));
		if (on)
			for (const c of collections)
				if (held.has(c.slug) && c.recipes.some((r) => given.has(r.key))) {
					held.delete(c.slug);
					delete take[c.slug];
				}
		front = new Set(listed.filter((c) => tickedOf(c) > 0).map((c) => c.slug));
		// Nothing left to export: the next pick starts over.
		if (selected.length === 0) {
			take = {};
			held.clear();
		}
	}
	/** Ticks recipes whose rows nobody ticked: those of the collection
	 * `picked`, or the linked ones a pick is missing. Another collection
	 * holding one is held back: it was not picked, it only overlaps. Ticking
	 * one of its recipes by hand lets it come along again. */
	function tickAlong(ids: string[], picked?: TransferCollection) {
		if (picked) held.delete(picked.slug);
		const given = new Set(ids);
		for (const other of collections) {
			if (other.slug === picked?.slug || take[other.slug] === false || tickedOf(other) > 0)
				continue;
			if (!other.recipes.some((r) => given.has(r.key))) continue;
			take[other.slug] = false;
			held.add(other.slug);
		}
		ticked = new Set([...ticked, ...ids]);
	}
	const tickCollection = (c: TransferCollection) =>
		tickAlong(
			c.recipes.map((r) => r.key),
			c
		);
	// The service refuses more; the first ones go and a line says so.
	const maxCollections = rules.transfer.collections.maxItems;
	const ticking = $derived(collections.filter((c) => comesAlong(c, take)));
	/** The collections the export carries; none when the list did not load. */
	const along = $derived(ticking.slice(0, maxCollections));

	function tickAll(on: boolean) {
		tickRecipes(
			shown.map((r) => r.id),
			on
		);
	}

	let exportButton = $state<HTMLElement | null>(null);

	/** Ticks what is missing; the notice goes with it, so the focus moves on. */
	function include() {
		tickAlong(missing.map((r) => r.id));
		exportButton?.focus();
	}

	async function run() {
		dismissErrors();
		progress = { kind: 'zip', loaded: 0, total: null };
		const sent = along;
		try {
			const { blob, filename } = await exportRecipes(
				selected.map((r) => r.id),
				(loaded, total) => (progress = { kind: 'zip', loaded, total }),
				sent.map((c) => c.cover!.collectionId)
			);
			saveBlob(blob, filename);
		} catch (error) {
			if (isSignedOut(error)) return;
			// A 404 names nothing: what is gone shows in the list loaded anew,
			// which the next export goes by.
			const gone = error instanceof ApiError && error.status === 404 ? await goneOf(sent) : [];
			if (gone.length === 1)
				toast.error(m.settings_transfer_export_gone_one({ title: shortTitle(gone[0]) }));
			else if (gone.length) {
				toast.error(m.settings_transfer_export_gone({ titles: shortTitle(joinNames(gone)) }));
			} else toast.error(m.settings_transfer_export_failed(), { description: failureHint(error) });
		} finally {
			progress = null;
		}
	}

	/** Loads the collections anew; the titles of those in `sent` that are gone. */
	async function goneOf(sent: TransferCollection[]): Promise<string[]> {
		await loadCollections();
		if (storedFailed) return [];
		const left = new Set(stored?.map((c) => c.id));
		return sent.filter((c) => !left.has(c.cover!.collectionId)).map((c) => c.title);
	}

	// The PDF needs each recipe in full; ten requests at a time keep a large
	// pick from opening hundreds at once. The order is the list's, whatever
	// the search hides.
	async function runPdf() {
		dismissErrors();
		progress = { kind: 'pdf', loaded: 0, total: null };
		try {
			const ids = [...selected].sort(compare).map((r) => r.id);
			const full: Recipe[] = [];
			for (let i = 0; i < ids.length; i += 10) {
				full.push(...(await Promise.all(ids.slice(i, i + 10).map(getRecipe))));
			}
			const { blob, filename } = await requestPdf(
				bulkPdfRequest(full, printOptions, location.origin),
				(loaded, total) => (progress = { kind: 'pdf', loaded, total })
			);
			saveBlob(blob, filename);
		} catch (error) {
			if (!isSignedOut(error))
				toast.error(m.settings_transfer_pdf_failed(), { description: failureHint(error) });
		} finally {
			progress = null;
		}
	}
</script>

{#snippet state(kind: 'zip' | 'pdf', idle: string)}
	{#if progress?.kind !== kind}
		{idle}
	{:else if percent === null}
		{m.settings_transfer_preparing()}
	{:else}
		{m.settings_transfer_downloading({ percent })}
	{/if}
{/snippet}

<section
	bind:this={card}
	class="rounded-2xl bg-surface p-6 md:p-7"
	style:min-height={settling ? `${remembered(HEIGHT_KEY) ?? 0}px` : null}
	aria-labelledby="transfer-export"
>
	<h2 id="transfer-export" class="font-display text-heading font-medium">
		{m.settings_transfer_export_title()}
	</h2>
	<p class="mt-1 mb-4 text-body-sm text-text-muted">{m.settings_transfer_export_hint()}</p>
	{#if loading}
		<Skeleton class="h-14 rounded-md" />
		<Skeleton class="mt-2 h-14 rounded-md" />
	{:else if loadFailed}
		<Button variant="secondary" onclick={load}>{m.common_retry()}</Button>
	{:else if recipes.length === 0}
		<p class="py-6 text-body-sm text-text-muted">{m.settings_transfer_empty()}</p>
	{:else}
		<div class="mb-2 flex flex-wrap gap-2">
			<input
				type="search"
				bind:value={query}
				placeholder={m.overview_search_label()}
				aria-label={m.overview_search_label()}
				autocomplete="off"
				class="h-11 min-w-48 flex-1 rounded-pill border border-border bg-surface-elevated px-4 text-input text-ellipsis placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
			/>
			<Select
				bind:value={sort}
				options={sortOptions}
				label={m.overview_sort_label()}
				class="rounded-pill bg-surface-elevated"
			/>
		</div>
		<TransferSlip
			labelledby="transfer-export"
			count={mounted.rows.length}
			stamp={selected.length === 0
				? m.settings_transfer_selected_none()
				: selected.length === 1
					? m.settings_transfer_selected_one()
					: m.settings_transfer_selected({ count: selected.length })}
		>
			{#snippet list()}
				{#each mounted.rows as r, i (r.id)}
					<TransferRow
						bind:checked={() => ticked.has(r.id), (v) => tickRecipes([r.id], v)}
						place={[i + 1, shown.length]}
						title={r.title}
						recipeId={r.id}
						tags={r.tags}
						thumb={r.coverImageId ? imageUrl(r.id, r.coverImageId, 'thumb') : null}
						crop={{ focus: r.coverFocus, width: r.coverWidth, height: r.coverHeight }}
						href={resolve('/recipes/[slug]', { slug: r.slug })}
						hrefLabel={m.settings_transfer_open({ title: r.title })}
					>
						{#snippet trailing()}
							<span class="text-micro whitespace-nowrap text-text-muted">
								{r.imageCount === 1
									? m.settings_transfer_photos_one()
									: m.settings_transfer_photos({ count: r.imageCount })}
							</span>
						{/snippet}
					</TransferRow>
				{:else}
					<li class="py-6 text-body-sm text-text-muted">{m.settings_transfer_no_match()}</li>
				{/each}
				<li {@attach mounted.more} aria-hidden="true"></li>
			{/snippet}
			{#snippet sections()}
				{#if storedFailed || collections.length > 0}
					<div bind:this={section} tabindex="-1" class="outline-none">
						{#if storedFailed}
							<div class={slipGutter}><div class="border-t border-border"></div></div>
							<p class="flex flex-wrap items-baseline gap-x-3 py-3 text-caption text-text-muted">
								{m.settings_transfer_collections_load_error()}
								<Button variant="text" size="sm" busy={retrying} onclick={retryCollections}>
									{m.common_retry()}
								</Button>
							</p>
						{:else}
							<TransferCollections
								{collections}
								bind:take
								locked={progress !== null}
								max={maxCollections}
								ontick={tickCollection}
							/>
						{/if}
					</div>
				{/if}
			{/snippet}
		</TransferSlip>
		<TransferFoot>
			{#snippet count()}
				<!-- The ticked count is the slip's stamp; here what the file weighs
				     and the collections it carries.
				     Nothing before anything is ticked: "~0 MB" reads as a fact. The
				     pair wraps as one, with no separator between it and the size, so
				     none is left at a line's end. -->
				{#if selected.length > 0}
					<span>
						{m.settings_transfer_export_summary({ size })}
						{#if along.length}
							<span class="whitespace-nowrap">· {collectionsCount(along.length)}</span>
						{/if}
					</span>
				{/if}
				<span class="inline-flex gap-x-1 whitespace-nowrap">
					<Button variant="text" size="sm" onclick={() => tickAll(true)}>
						{m.settings_transfer_tick_all()}
					</Button>
					·
					<Button variant="text" size="sm" onclick={() => tickAll(false)}>
						{m.settings_transfer_clear()}
					</Button>
				</span>
			{/snippet}
			{#snippet note()}
				{#if tooMany !== null}
					<span role="status" class="w-full text-destructive">
						{m.settings_transfer_too_many({ max: tooMany })}
					</span>
				{/if}
				{#if ticking.length > maxCollections}
					<span role="status" class="w-full">
						{m.settings_transfer_collections_too_many({ max: maxCollections })}
					</span>
				{/if}
				{#if missing.length > 0}
					<Notice class="w-full wrap-break-word" icon={Info}>
						<p>
							<!-- The words alone: the names hold the button that unfolds them. -->
							<span role="status"
								>{missing.length === 1
									? m.settings_transfer_left_out_one()
									: m.settings_transfer_left_out({ count: missing.length })}</span
							>
							<RecipeNames names={missing.map((r) => r.title)} />.
							{missing.length === 1
								? m.settings_transfer_left_out_then_one()
								: m.settings_transfer_left_out_then()}
						</p>
						{#snippet actions()}
							<Button variant="quiet" size="sm" onclick={include}>
								{m.settings_transfer_include()}
							</Button>
						{/snippet}
					</Notice>
				{/if}
			{/snippet}
			{#snippet actions()}
				{#if settings?.pdf.available}
					<Button
						variant="secondary"
						disabled={selected.length === 0 || tooManyPdf || progress !== null}
						onclick={() => (pdfOpen = true)}
					>
						<FileText class="size-4" aria-hidden="true" />
						{@render state('pdf', m.settings_transfer_pdf_button())}
					</Button>
				{/if}
				<Button
					bind:ref={exportButton}
					variant="primary"
					disabled={selected.length === 0 ||
						tooManyZip ||
						progress !== null ||
						(stored === null && !storedFailed)}
					onclick={run}
				>
					{@render state('zip', m.settings_transfer_export_button())}
				</Button>
			{/snippet}
		</TransferFoot>
		<ExportPdfDialog bind:open={pdfOpen} count={selected.length} oncreate={() => void runPdf()} />
	{/if}
</section>
