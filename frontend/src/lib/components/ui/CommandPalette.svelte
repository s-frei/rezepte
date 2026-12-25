<script lang="ts">
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { ResolvedPathname } from '$app/types';
	import { Command, Dialog } from 'bits-ui';
	import Import from '@lucide/svelte/icons/import';
	import LibraryBig from '@lucide/svelte/icons/library-big';
	import Plus from '@lucide/svelte/icons/plus';
	import Search from '@lucide/svelte/icons/search';
	import Settings from '@lucide/svelte/icons/settings';
	import { prefersReducedMotion } from 'svelte/motion';
	import { fly, scale } from 'svelte/transition';
	import Overlay from './Overlay.svelte';
	import CollectionCover from '#lib/components/collections/CollectionCover.svelte';
	import RecipeThumb, { coverOf } from '#lib/components/recipe/RecipeThumb.svelte';
	import FindParts from '#lib/components/recipe/FindParts.svelte';
	import { listCollections, type CollectionCard } from '#lib/api/collections.js';
	import { recipesCount } from '#lib/collections/counts.js';
	import { LiveSearch } from '#lib/live-search.svelte.js';
	import { RecipeSearch } from '#lib/recipe/recipe-search.svelte.js';
	import { openImport } from '#lib/import.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import { palette } from '#lib/palette.svelte.js';
	import { closeOnBack } from '#lib/ui/close-on-back.svelte.js';
	import { findIcons, findLabel, findText } from '#lib/recipe/finds.js';
	import { capQuery } from '#lib/recipe/query.js';
	import { endOnRow, listFade } from '#lib/ui/list-fade.js';
	import { narrow as phone } from '#lib/ui/narrow.js';
	import { followVisibleArea } from '#lib/visible-area.js';

	let query = $state('');
	// With an empty query the eight most recently updated recipes show.
	const search = new RecipeSearch({ limit: 8 });
	const results = $derived(search.found);
	// Between a keystroke and the answer to it the results are stale, and
	// the empty state would otherwise flash on every open.
	const searching = $derived(search.pending);
	// The collections answer a text alone, on their own, so either search may
	// lag or fail without holding the other.
	const collectionSearch = new LiveSearch<CollectionCard>(listCollections, { limit: 8 });
	const collections = $derived(collectionSearch.found);
	const typed = $derived(query.trim());
	// Beside collections only the first recipes show, so a collection is in
	// sight without scrolling; the rest are behind "All results". Not once the
	// reader went to one past them (`allFor` is that text): it would vanish.
	const BESIDE_COLLECTIONS = 5;
	let allFor = $state<string | null>(null);
	const shown = $derived(
		collections.length > 0 && allFor !== typed ? results.slice(0, BESIDE_COLLECTIONS) : results
	);
	const collectionsFailed = $derived(collectionSearch.failed && !collectionSearch.pending);
	/** What the recipes' group says in place of a recipe. */
	const recipesNote = $derived.by(() => {
		if (searching || results.length > 0) return '';
		if (search.failed) return m.overview_load_error();
		if (!typed) return m.overview_empty_title();
		return collectionsFailed ? m.palette_no_recipes() : '';
	});
	const nothing = $derived(
		typed !== '' &&
			!searching &&
			!collectionSearch.pending &&
			!search.failed &&
			!collectionSearch.failed &&
			results.length === 0 &&
			collections.length === 0
	);

	// An action either navigates (`href`) or opens something in place (`run`).
	type Action = { id: string; label: string; icon: typeof Plus } & (
		{ href: ResolvedPathname } | { run: () => void }
	);
	const actions: Action[] = [
		{
			id: 'new',
			label: m.overview_new_recipe(),
			icon: Plus,
			href: resolve('/recipes/new')
		},
		{
			id: 'new-collection',
			label: m.collection_new_title(),
			icon: LibraryBig,
			href: resolve('/collections/new')
		},
		{
			id: 'import',
			label: m.palette_import(),
			icon: Import,
			run: () => openImport()
		},
		{
			id: 'settings',
			label: m.nav_settings(),
			icon: Settings,
			href: resolve('/settings')
		}
	];

	/** "All results" only while there is something to hand over: beside no
	 * recipe it would promise an overview that turns out empty. */
	const allResults = $derived(typed !== '' && (results.length > 0 || searching));
	/** "All collections", for the ones past the eight shown. */
	const allCollections = $derived(typed !== '' && collectionSearch.total > collections.length);
	const rows = $derived([
		...shown.map((recipe) => `recipe:${recipe.id}`),
		...(allResults ? ['all-results'] : []),
		...collections.map((collection) => `collection:${collection.id}`),
		...(allCollections ? ['all-collections'] : []),
		...actions.map((action) => `action:${action.id}`)
	]);

	// The highlight is the row the reader went to, while it stands and the
	// text is the same, else the first one. Bits UI goes back to the first row
	// whenever rows arrive, also under a reader who had moved on, so what it
	// picks counts only while it handles a key.
	let picked = $state({ row: '', text: '' });
	const byHand = $derived(picked.text === typed && rows.includes(picked.row));
	const highlighted = $derived(byHand ? picked.row : rows[0]);
	let inKey = false;
	function pick(row: string) {
		picked = { row, text: typed };
		early = null;
		if (results.slice(BESIDE_COLLECTIONS).some((recipe) => row === `recipe:${recipe.id}`))
			allFor = typed;
	}

	/** The first row may still answer the text before, or be an action only
	 * because no hit is here yet. */
	const open = $derived(
		searching || (typed !== '' && results.length === 0 && collectionSearch.pending)
	);
	/** The text an Enter was pressed for ahead of its answer, which then opens
	 * the first hit; a changed text, another row or closing takes it back. */
	let early = $state<string | null>(null);
	let list = $state<HTMLElement | null>(null);

	function onkeydown(event: KeyboardEvent) {
		// "All results" leads on with the text itself and needs no answer.
		if (event.key === 'Enter' && !byHand && open && !highlighted.startsWith('all-')) {
			event.preventDefault();
			// 229 is Safari's Enter that ends a composition, as Bits UI checks it.
			if (typed && !event.isComposing && event.keyCode !== 229) early = typed;
			return;
		}
		inKey = true;
		// Runs once Bits UI has handled the key, and before its next own pick.
		queueMicrotask(() => (inKey = false));
	}

	function onpointermove(event: PointerEvent) {
		const row = (event.target as Element).closest<HTMLElement>('[data-command-item]');
		if (row?.dataset.value) pick(row.dataset.value);
	}

	$effect(() => {
		if (palette.open) search.query = query;
		else search.stop();
		if (palette.open && query.trim()) collectionSearch.query = query;
		else collectionSearch.stop();
	});

	closeOnBack(
		() => palette.open,
		() => (palette.open = false)
	);

	// Closing clears the search so the next ⌘K starts fresh.
	$effect(() => {
		if (!palette.open) {
			query = '';
			picked = { row: '', text: '' };
			allFor = null;
			early = null;
		}
	});

	$effect(() => {
		if (early === null || (early === typed && open)) return;
		const hit = early === typed && /^(recipe|collection):/.test(highlighted);
		early = null;
		if (hit)
			list?.querySelector<HTMLElement>(`[data-command-item][data-value="${highlighted}"]`)?.click();
	});

	// Only a palette open as the navigation began is closed by it: one
	// opened while the page change was still under way (⌘K pressed during
	// its view transition) was meant for the new page, and closing it there
	// swallowed the key.
	let openAtStart = false;
	beforeNavigate(() => {
		openAtStart = palette.open;
	});

	afterNavigate(({ from, to, type }) => {
		// A page rewriting its own query (the overview's filters, once its
		// list arrives) has not been left; anything else closes it.
		if (type === 'goto' && from?.url.pathname === to?.url.pathname) return;
		if (openAtStart) palette.open = false;
	});

	// Below `md` the palette is a sheet: the phone's bottom nav opens it as
	// its search, and a dialog floating at 12vh would sit under the software
	// keyboard. The sheet starts near the top so the field stays above it.
	let input = $state<HTMLInputElement | null>(null);

	// Opening focuses the field, not the first focusable element - on a phone
	// that is the sheet's grip, and a field without focus brings up no
	// keyboard.
	function focusField(event: Event) {
		event.preventDefault();
		input?.focus();
	}

	// The sheet's bottom follows the software keyboard's top: the last results
	// and "all results" stay reachable above it. On iOS that is the inset
	// below; Chromium shrinks the layout itself with the keyboard
	// (`interactive-widget` in app.html), so there the inset reads 0 and the
	// sheet's fixed bottom already rests on it. While its field has focus the
	// sheet is a card resting on the keyboard, so it rounds its bottom
	// corners too. The list fades out at its foot (`listFade`) either way and
	// on a computer, since one cut off at a straight edge reads as broken or,
	// between two rows, as complete.
	let keyboardInset = $state(0);
	let typing = $state(false);
	let floorProbe = $state<HTMLElement>();
	$effect(() => {
		const probe = floorProbe;
		if (!palette.open || !phone.current || !probe) return;
		const stop = followVisibleArea(probe, (area) => (keyboardInset = area.bottom));
		return () => {
			stop();
			keyboardInset = 0;
			// Closed with its field focused, the field never blurs.
			typing = false;
		};
	});
	// Rows of one line and of several: the foot could fall between two. A prop
	// of the list, not set on its element: Bits UI rewrites the style there.
	let listTrim = $state(0);
	$effect(() => {
		if (!list) return;
		listTrim = 0;
		return endOnRow(list, '[data-command-item]', (px) => (listTrim = px));
	});
	const motion = $derived(prefersReducedMotion.current ? 0 : phone.current ? 250 : 200);

	// Hands the query to the overview, which has the filters, the tags and
	// every result rather than eight.
	const allResultsHref = $derived(resolve(`?${new URLSearchParams({ q: typed })}`));

	const allCollectionsHref = $derived(
		resolve(`?${new URLSearchParams({ scope: 'collections', q: typed })}`)
	);

	function go(href: ResolvedPathname) {
		palette.open = false;
		void goto(href);
	}

	function select(action: Action) {
		if ('href' in action) {
			go(action.href);
			return;
		}
		palette.open = false;
		action.run();
	}

	function paletteIn(node: Element, params: { duration: number }) {
		return phone.current
			? fly(node, { duration: params.duration, y: 200 })
			: scale(node, { duration: params.duration, start: 0.95 });
	}

	// The highlight is the other of the two warm tones: the dialog is surface,
	// so its rows light up in background, and the sheet is background, where
	// the same tone would vanish, so its rows light up in surface.
	const selected = $derived(
		phone.current ? 'data-selected:bg-surface' : 'data-selected:bg-popover-highlight'
	);
	const item = $derived(
		`flex h-11 cursor-default items-center gap-3 rounded-md px-3 text-body text-text outline-none ${selected}`
	);
	// A recipe found by more than its title grows a line per field it was
	// found in, and a collection carries its count there. The lines sit 2px
	// under the title and the rows 4px apart on top of their padding, about
	// 20px between one row's last line and the next title, so a line reads as
	// its own row's; the thumbnail heads the block. A row of one line stays
	// the actions' 44px.
	const recipeItem = $derived(
		`flex min-h-11 cursor-default items-start gap-3 rounded-md px-3 py-2 text-body text-text outline-none ${selected}`
	);
	const note = 'px-3 py-2 text-body-sm text-text-muted';
	const heading = 'px-3 pt-3 pb-1 text-caption font-semibold text-text-muted';
</script>

{#snippet all(value: string, href: ResolvedPathname, label: string)}
	<Command.Item {value} onSelect={() => go(href)} class={item}>
		<span
			aria-hidden="true"
			class="flex size-8 shrink-0 items-center justify-center rounded-sm bg-accent text-accent-foreground"
		>
			<Search class="size-4" />
		</span>
		<span class="truncate">{label}</span>
	</Command.Item>
{/snippet}

<Dialog.Root bind:open={palette.open}>
	<Dialog.Portal>
		{#if palette.open && phone.current}
			<span
				bind:this={floorProbe}
				aria-hidden="true"
				class="pointer-events-none fixed inset-y-0 left-0 w-0"
			></span>
		{/if}
		<Overlay />
		<Dialog.Content forceMount preventScroll={false} onOpenAutoFocus={focusField}>
			{#snippet child({ props, open: isOpen })}
				{#if isOpen}
					<div
						{...props}
						class={phone.current
							? `fixed inset-x-0 top-10 bottom-0 z-50 flex flex-col bg-background px-3 shadow-sheet ${typing || keyboardInset > 0 ? 'rounded-3xl' : 'rounded-t-3xl'}`
							: 'fixed top-[12vh] left-1/2 z-50 w-[calc(100%-2.5rem)] max-w-[600px] -translate-x-1/2 rounded-3xl bg-surface p-3 shadow-dialog'}
						style:bottom={phone.current ? `${keyboardInset}px` : undefined}
						transition:paletteIn={{ duration: motion }}
					>
						<Dialog.Title class="sr-only">{m.palette_title()}</Dialog.Title>
						<Dialog.Description class="sr-only">{m.palette_description()}</Dialog.Description>
						{#if phone.current}
							<Dialog.Close
								aria-label={m.common_close()}
								class="flex h-11 w-full shrink-0 items-center justify-center focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
							>
								<span class="h-1 w-9 rounded-pill bg-handle" aria-hidden="true"></span>
							</Dialog.Close>
						{/if}
						<Command.Root
							bind:value={
								() => highlighted,
								(row) => {
									if (inKey) pick(row);
								}
							}
							{onkeydown}
							{onpointermove}
							shouldFilter={false}
							loop
							label={m.palette_title()}
							class={phone.current ? 'flex min-h-0 flex-1 flex-col' : ''}
						>
							<div class="flex items-center gap-3 border-b border-dashed border-border px-3 pb-3">
								<Search class="size-5 shrink-0 text-text-muted" aria-hidden="true" />
								<Command.Input
									bind:ref={input}
									bind:value={query}
									oninput={() => (query = capQuery(query))}
									onfocus={() => (typing = true)}
									onblur={() => (typing = false)}
									placeholder={m.palette_placeholder()}
									class="h-10 min-w-0 flex-1 bg-transparent text-body-lg outline-none placeholder:text-text-muted"
								/>
							</div>
							<Command.List
								bind:ref={list}
								aria-label={m.palette_results()}
								style="--list-trim: {listTrim}px"
								class="mt-2 overflow-y-auto {listFade} {phone.current
									? 'mb-(--list-trim) min-h-0 flex-1'
									: 'max-h-[calc(60vh-var(--list-trim))]'}"
							>
								<Command.Viewport>
									{#if searching || results.length > 0 || recipesNote}
										<Command.Group>
											<Command.GroupHeading class={heading}
												>{m.palette_group_recipes()}</Command.GroupHeading
											>
											<Command.GroupItems class="flex flex-col gap-1">
												{#each shown as recipe (recipe.id)}
													<Command.Item
														value="recipe:{recipe.id}"
														onSelect={() => go(resolve('/recipes/[slug]', { slug: recipe.slug }))}
														class={recipeItem}
													>
														<RecipeThumb
															recipeId={recipe.id}
															title={recipe.title}
															image={coverOf(recipe)}
															fallback="drawing"
															class="size-8 shrink-0 rounded-sm"
														/>
														<!-- Centered on the thumbnail while it is one line, from its top
	once the finds make it taller. -->
														<span
															class="flex min-h-8 min-w-0 flex-1 flex-col justify-center gap-y-0.5"
														>
															<span class="truncate">
																{#if recipe.match?.title}
																	<FindParts items={[{ parts: recipe.match.title }]} />
																{:else}
																	{recipe.title}
																{/if}{#if recipe.match?.finds.length}<span class="sr-only">,</span
																	>{/if}
															</span>
															{#each recipe.match?.finds ?? [] as find, i (i)}
																{@const Icon = findIcons[find.field]}
																<span
																	class="flex min-w-0 items-center gap-1.5 text-caption text-text-muted"
																>
																	<Icon class="size-3.5 shrink-0" aria-hidden="true" />
																	<span class="shrink-0"
																		>{findLabel(find)}<span class="sr-only">:</span></span
																	>
																	<span aria-hidden="true">·</span>
																	<span class="truncate text-text" title={findText(find)}
																		><FindParts items={find.items} /></span
																	>
																	{#if find.more > 0}
																		<span aria-hidden="true" class="shrink-0 tabular-nums"
																			>{m.search_find_more({ count: find.more })}</span
																		><span class="sr-only"
																			>, {m.search_find_more({ count: find.more })}</span
																		>
																	{/if}
																</span>
															{/each}
														</span>
													</Command.Item>
												{/each}
												{#if allResults}
													{@render all(
														'all-results',
														allResultsHref,
														m.palette_all_results({ query: typed })
													)}
												{/if}
												{#if recipesNote}<p class={note}>{recipesNote}</p>{/if}
											</Command.GroupItems>
										</Command.Group>
									{/if}
									{#if collections.length > 0 || collectionsFailed}
										<Command.Group>
											<Command.GroupHeading class={heading}
												>{m.overview_scope_collections()}</Command.GroupHeading
											>
											<Command.GroupItems class="flex flex-col gap-1">
												{#each collections as collection (collection.id)}
													<Command.Item
														value="collection:{collection.id}"
														onSelect={() =>
															go(resolve('/collections/[slug]', { slug: collection.slug }))}
														class={recipeItem}
													>
														<CollectionCover
															collectionId={collection.id}
															picture={collection.picture}
															class="size-8 rounded-sm"
														/>
														<span class="flex min-w-0 flex-1 flex-col gap-y-0.5">
															<span
																class="line-clamp-2 wrap-break-word hyphens-auto [hyphenate-limit-chars:12_4_4]"
															>
																{#if collection.titleMatch}
																	<FindParts items={[{ parts: collection.titleMatch }]} />
																{:else}
																	{collection.title}
																{/if}
															</span>
															<span class="text-caption text-text-muted">
																{recipesCount(collection.recipeCount)}
															</span>
														</span>
													</Command.Item>
												{/each}
												{#if allCollections}
													{@render all(
														'all-collections',
														allCollectionsHref,
														m.palette_all_collections({ query: typed })
													)}
												{/if}
												{#if collectionsFailed}
													<p class={note}>{m.overview_collections_load_error()}</p>
												{/if}
											</Command.GroupItems>
										</Command.Group>
									{/if}
									{#if nothing}<p class={note}>{m.palette_nothing()}</p>{/if}
									<Command.Group>
										<Command.GroupHeading class={heading}
											>{m.palette_group_actions()}</Command.GroupHeading
										>
										<Command.GroupItems>
											{#each actions as action (action.id)}
												{@const Icon = action.icon}
												<Command.Item
													value="action:{action.id}"
													onSelect={() => select(action)}
													class={item}
												>
													<span
														aria-hidden="true"
														class="flex size-8 shrink-0 items-center justify-center rounded-sm bg-accent text-accent-foreground"
													>
														<Icon class="size-4" />
													</span>
													<span class="truncate">{action.label}</span>
												</Command.Item>
											{/each}
										</Command.GroupItems>
									</Command.Group>
								</Command.Viewport>
							</Command.List>
						</Command.Root>
					</div>
				{/if}
			{/snippet}
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>
