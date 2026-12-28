<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import type { TransitionConfig } from 'svelte/transition';
	import { MediaQuery } from 'svelte/reactivity';
	import ArrowDownWideNarrow from '@lucide/svelte/icons/arrow-down-wide-narrow';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import Columns2 from '@lucide/svelte/icons/columns-2';
	import Grid3x3 from '@lucide/svelte/icons/grid-3x3';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import LibraryBig from '@lucide/svelte/icons/library-big';
	import Square from '@lucide/svelte/icons/square';
	import { toast } from 'svelte-sonner';
	import { afterNavigate, beforeNavigate, goto, type NavigationType } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { navigating, page, type ReadonlyURL } from '$app/state';
	import {
		listAuthors,
		listRecipes,
		listTags,
		type Author,
		type PantryItem,
		type RecipeCard as RecipeCardData,
		type RecipePage,
		type SearchSection,
		type Tag
	} from '#lib/api/recipes.js';
	import { listPeople, type PersonEntry } from '#lib/api/users.js';
	import {
		listCollections,
		type CollectionCard as CollectionCardData
	} from '#lib/api/collections.js';
	import CollectionCover from '#lib/components/collections/CollectionCover.svelte';
	import CollectionCard from '#lib/components/collections/CollectionCard.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import EmptyState from '#lib/components/ui/EmptyState.svelte';
	import AddFirstButton from '#lib/components/ui/AddFirstButton.svelte';
	import HeadingLine from '#lib/components/ui/HeadingLine.svelte';
	import Notice from '#lib/components/ui/Notice.svelte';
	import NoteEmptyState from '#lib/components/ui/NoteEmptyState.svelte';
	import collectionArt from '$brand/lockups/rezepte-mascot-collection.webp?url';
	import firstRecipeArt from '$brand/lockups/rezepte-mascot-first-recipe.webp?url';
	import InstallBanner from '#lib/components/install/InstallBanner.svelte';
	import PushBanner from '#lib/components/install/PushBanner.svelte';
	import UpdateBanner from '#lib/components/install/UpdateBanner.svelte';
	import SegmentedControl from '#lib/components/ui/SegmentedControl.svelte';
	import Select from '#lib/components/ui/Select.svelte';
	import Skeleton from '#lib/components/ui/Skeleton.svelte';
	import ActiveFilters from '#lib/components/recipe/ActiveFilters.svelte';
	import AuthorBand from '#lib/components/recipe/AuthorBand.svelte';
	import CardSizeControl from '#lib/components/recipe/CardSizeControl.svelte';
	import FilterPanel from '#lib/components/recipe/FilterPanel.svelte';
	import RecipeCard from '#lib/components/recipe/RecipeCard.svelte';
	import RecipeGrid from '#lib/components/recipe/RecipeGrid.svelte';
	import ResultCount from '#lib/components/recipe/ResultCount.svelte';
	import OverviewSearch from '#lib/components/recipe/OverviewSearch.svelte';
	import SearchBar from '#lib/components/recipe/SearchBar.svelte';
	import TagFilter from '#lib/components/recipe/TagFilter.svelte';
	import TickRow from '#lib/components/recipe/TickRow.svelte';
	import {
		cardSize,
		setCardSize,
		setPhoneColumns,
		type CardSize,
		type PhoneColumns
	} from '#lib/recipe/card-size.svelte.js';
	import { missingAfterTicks } from '#lib/recipe/finds.js';
	import { TypingRoom } from '#lib/recipe/typing-room.svelte.js';
	import { coverMotifs, listedMotifs } from '#lib/recipe/motif.js';
	import { dissolve, glidePace, glideTiming } from '#lib/ui/ease.js';
	import { appendPage, isLastPage } from '#lib/recipe/paging.js';
	import { formatDay } from '#lib/recipe/format.js';
	import { overviewViewState } from '#lib/recipe/overview-state.js';
	import { ingredientKey } from '#lib/recipe/key.js';
	import { holdPlace } from '#lib/recipe/hold.js';
	import { ticksNamed } from '#lib/recipe/ticks.js';
	import {
		buildListQuery,
		DEFAULT_SORT,
		isSort,
		MAX_CHIPS,
		parseListQuery,
		serverSort,
		shownSort,
		type Scope,
		type Sort,
		type ListQuery
	} from '#lib/recipe/query.js';
	import { applyRememberedSort, readSort, writeSort } from '#lib/recipe/sort-preference.js';
	import { openImport } from '#lib/import.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import { collectionsCount } from '#lib/collections/counts.js';
	import { session } from '#lib/auth.svelte.js';
	import type { PageProps, Snapshot } from './$types';
	import { undoable } from '#lib/ui/undo.js';

	let { data }: PageProps = $props();

	// Seeded once from the initial load - after that, this component owns
	// them (searching/toggling tags updates them directly rather than
	// re-deriving from `data`, which would fight with those updates), and
	// `followUrl` below reseeds them when the URL changes for another reason.
	// `untrack` marks that one-time read as intentional.
	/** What the grid lists. In the collections scope the other filters stay
	 * as they are, in the URL and unapplied, and only the search text is
	 * shared. */
	let scope = $state<Scope>(untrack(() => data.scope));
	const collectionsScope = $derived(scope === 'collections');
	let q = $state(untrack(() => data.q));
	let tags = $state<string[]>(untrack(() => data.tags));
	let ingredients = $state<string[]>(untrack(() => data.ingredients));
	/** The ticks, the user's own; a name from the URL is keyed as the server keys it. */
	let have = $state<PantryItem[]>(untrack(() => ticksNamed(data.have)));
	let maxMinutes = $state(untrack(() => data.maxMinutes));
	let favoritesOnly = $state(untrack(() => data.favorites));
	let author = $state(untrack(() => data.author));
	let sort = $state<Sort>(untrack(() => data.sort));
	// The furthest page fetched for the current filters - the initial value
	// from the URL lets a shared/reloaded link resume where "Load more" left
	// off; searching or changing tags resets it back to 1.
	let pageNum = $state(untrack(() => data.page));
	// The page "Load more" is still bringing, 0 when none: a re-sort that
	// cuts it off ("Done" while it loads) fetches it along. Not `pageNum`,
	// which the URL names, and nothing renders from it.
	let asking = 0;

	// Read once: a page left open past midnight keeps yesterday's date,
	// which is fine for a running head.
	const today = new Date();
	// The local calendar day; toISOString() would give the UTC one, a day
	// off in the hours around midnight. Swedish writes dates ISO-style.
	const todayIso = today.toLocaleDateString('sv');

	let items = $state<RecipeCardData[]>([]);
	// The drawings on the text cards, decided over the whole list so that
	// neighbors differ and a card's drawing is known before it paints.
	const motifs = $derived(coverMotifs(items));
	$effect(() => {
		for (const [id, motif] of motifs) listedMotifs.set(id, motif);
	});
	let total = $state(0);
	/** The scope on screen: a switch turns the plate at once, the cards of the
	 * scope before stay until the new ones are here. */
	let listScope = $state<Scope>(untrack(() => data.scope));
	/** The collections scope's list, its total and whether it is all there. */
	let collections = $state<CollectionCardData[]>([]);
	let collectionTotal = $state(0);
	let collectionsDone = $state(false);
	let lastPage = $state(false);
	/** A search's results counted by section; absent without a search. */
	let sections = $state<RecipePage['sections']>();
	/**
	 * The ingredient search's sections, counted by how many chips a recipe
	 * uses, with the chips they were counted for: the headings name those,
	 * not chips added since.
	 */
	let pantrySections = $state<{ counts: Record<number, number>; chips: string[] }>();
	/**
	 * The tick row's order, what the ranked cards miss: frozen for the
	 * filters it was fetched for (`rowFor`), so a tick, a clear or an undo
	 * never moves a pill. `null` without an answer to an ingredient search:
	 * the row opens with its pills, never empty before them.
	 */
	let row = $state.raw<PantryItem[] | null>(null);
	let rowFor = '';
	/** The card the tick row is focused on; view state, never in the URL. */
	let focusedId = $state<string | null>(null);
	/** The pill under the mouse, marked in every card's missing line. */
	let hovered = $state<string | null>(null);
	/**
	 * Room kept under the screen while a card is held, from its stamp until
	 * the re-sort "Done" starts is shown: the scroll to the card, a row that
	 * changes height and a re-sort that shortens the page would otherwise
	 * reach the page's end, and the browser would pull the pinned card with
	 * it. The next list lets go of it in the update it glides to, so the
	 * released card stays where it is while the list reaches past the
	 * screen, and glides down with the page's end where it does not.
	 */
	let reserve = $state(0);
	/** Room kept under the results while a keyboard is up (`TypingRoom`),
	 * apart from a card's `reserve`; the results keep the larger. */
	const typingRoom = new TypingRoom(() => results);
	/** The search plate's box, whose folds a glide waits for. */
	let plateBox = $state<HTMLElement>();
	/** Whether the plate changes at once: until the first list is shown, and
	 * during a glide over the whole document (`glide`). */
	let plateStill = $state(true);
	/**
	 * The grids hold every card's height and column from a focus until the
	 * next list is shown, so ticking moves no card, and "Done" lets go in
	 * the same step the re-sort glides in (see RecipeGrid).
	 */
	let frozen = $state(false);
	/** What the polite live region last said: the card a stamp focused. */
	let announcement = $state('');
	let resortTimer: ReturnType<typeof setTimeout> | undefined;
	/** The controller of the list fetch under way when it is a quiet re-sort. */
	let quietController: AbortController | null = null;
	/** The ticks the cards on screen were ranked by, for the pages "Load more" adds. */
	let rankedHave: string[] = [];
	let allTags = $state<Tag[]>([]);
	/**
	 * The desktop row's tags while a search text is on, counted under it too:
	 * a pick from the row keeps the text, where a pick from the suggestions
	 * clears it, so the row's counts have to include it to stay true. `null`
	 * without a text, and the row then shares `allTags`.
	 */
	let textTags = $state<Tag[] | null>(null);
	// The chosen tags lead, in the order they were picked, like every other
	// active filter does - on the desktop row and at the top of the
	// suggestions - so picking one never sends it off somewhere along the
	// row. A chosen tag stays on offer even when the server no longer counts
	// it - a filter that empties the grid, a link to a tag since removed - or
	// nothing on the desktop row would say what is narrowing the grid, and
	// nothing in the suggestions would let it be dropped.
	const chosenFirst = (list: Tag[]) => [
		...tags.map((name) => list.find((tag) => tag.name === name) ?? { name, count: 0 }),
		...list.filter((tag) => !tags.includes(tag.name))
	];
	const tagOptions = $derived(chosenFirst(allTags));
	const rowOptions = $derived(chosenFirst(textTags ?? allTags));
	let authors = $state<Author[]>([]);
	let authorsLoaded = $state(false);
	/** Everyone with an account, fetched only for an author /authors does not know. */
	let people = $state<PersonEntry[] | null>(null);
	// A link to someone who has not written a recipe yet (from the people
	// list or a person page): /authors lists only those who have, so the band
	// and the chip would fall back to the bare login name.
	$effect(() => {
		if (!authorsLoaded || author === '' || people !== null) return;
		if (authors.some((entry) => entry.username === author)) return;
		people = [];
		listPeople()
			.then((result) => (people = result))
			.catch(() => {
				// Without it the chip names the login name, as for someone who left.
			});
	});
	/** Narrowed to one known person: the band in their color heads the results. */
	const bandPerson = $derived.by((): Author | undefined => {
		const known = authors.find((entry) => entry.username === author);
		if (known) return known;
		const entry = people?.find((candidate) => candidate.username === author);
		return entry && { ...entry, count: 0 };
	});
	/** The authors plus the band's person when they have no recipes, for the chips. */
	const chipAuthors = $derived(
		bandPerson && !authors.includes(bandPerson) ? [...authors, bandPerson] : authors
	);

	let filterOpen = $state(false);

	/** Turns the page to a scope: the tick row lets go of its card, and a
	 * filter panel left open goes with the tools, or it would be open again
	 * on the way back. */
	function turnTo(next: Scope) {
		scope = next;
		focusedId = null;
		if (next === 'collections') filterOpen = false;
	}

	/** The way on from a control that went: the scope switch, not the search
	 * field, which would raise a phone's keyboard. */
	function focusScope() {
		plateBox
			?.querySelector<HTMLElement>(`[aria-label="${m.overview_scope()}"] [aria-checked="true"]`)
			?.focus({ preventScroll: true });
	}

	let loading = $state(false);
	/** The cards on screen, if any, answer an older query than the controls
	 * name, from the moment a fresh list is asked for until it shows: nothing
	 * may be appended to them, and a re-sort is no longer the same list. */
	let stale = false;
	/** What the last fresh list failed with, in the words of its own scope. */
	let loadError = $state('');
	/** Without a card to keep, the failure stands in the list's place. */
	const failedEmpty = $derived(
		loadError !== '' && (listScope === 'collections' ? collections : items).length === 0
	);
	let loadingMore = $state(false);
	// Where the cards "Load more" brought start, so only they rise into
	// place; a fresh list (a filter, a reload) has none.
	let appendedFrom = $state(Infinity);
	// Set for the first list after an arrival, from a switch or a sign-in
	// (#lib/arrival.ts): every card rises then, on the arrival's own timing
	// (`data-arrival` in app.css).
	let arrival = $state(false);
	let riseTimer: ReturnType<typeof setTimeout> | undefined;
	let showSkeleton = $state(false);
	/** The scope the plate is laid out for. Where nothing may move it turns in
	 * one step with the list, or stands over the old cards until then. */
	const collectionsPlate = $derived(
		(prefersReducedMotion.current && loading && !showSkeleton ? listScope : scope) === 'collections'
	);

	/**
	 * Back from a recipe, the reader lands where they left the list. The
	 * router restores the scroll position the moment the page mounts, when
	 * the list is not fetched yet and the page too short to hold it, so the
	 * browser clamps it. The snapshot keeps the position with the history
	 * entry, and the entry's list scrolls back to it once its cards are laid
	 * out. It is restored right after `followUrl` or `onMount` asked for that
	 * list; any later request drops it, or a "Load more" would jump there.
	 */
	let restoreY: number | null = null;
	export const snapshot: Snapshot<number> = {
		capture: () => window.scrollY,
		restore: (y) => {
			// The page starts at the top: going there once the first list is in
			// would take a visitor back who is at the search by then.
			if (!listed && !y) return;
			restoreY = y;
			returning = !listed && y > 0;
		}
	};
	/** Back to a place further down whose cards are still to come: the top of
	 * the page, which is all there is, stays unseen. It flashed on a phone,
	 * where no page transition holds the old page. The skeleton ends it. */
	let returning = $state(false);

	let abortController: AbortController | null = null;
	const COLLECTIONS_PER_PAGE = 24;
	let skeletonTimer: ReturnType<typeof setTimeout> | undefined;

	// The query string `syncUrl` last wrote. Not `$state`: it only tells the
	// page's own URL updates from someone else's, and nothing renders from it.
	// Seeded from the initial URL, so the `afterNavigate` that fires on mount
	// sees no change - `onMount` below does the first fetch.
	let lastQuery: string | null = untrack(() => buildListQuery(data));

	// True when a search term or any filter section narrows the list - the
	// one condition overviewViewState and ResultCount both need to tell "no
	// recipes at all" apart from "no recipes match". A later filter section
	// adds its own clause here rather than teaching either of those about it.
	const filtered = $derived(
		q.trim() !== '' ||
			tags.length > 0 ||
			ingredients.length > 0 ||
			maxMinutes > 0 ||
			favoritesOnly ||
			author !== ''
	);
	// Sum of everything narrowing the list: selected tags, an active time
	// filter, the favorites switch and an author, written as a sum so a
	// later filter adds its own term here. The tags are counted even though
	// they are set outside the panel - the count answers "how far is the
	// list narrowed", which is what "Reset all filters" inside the
	// panel clears. Sort is deliberately NOT a term, even though it has a
	// section in that panel: sorting returns the same recipes in a
	// different order - see the matching note on FilterPanel's `sort` prop.
	const filterCount = $derived(
		tags.length + (maxMinutes > 0 ? 1 : 0) + (favoritesOnly ? 1 : 0) + (author !== '' ? 1 : 0)
	);

	/** What the recipes are asked for now. */
	function asked() {
		return { q: q.trim(), filtered, ingredients, filters: filterCount };
	}
	/** What the list on screen was fetched for. The count and the empty
	 * states read this, so typing on rewrites nothing until the next list
	 * is here. */
	let listFor = $state(untrack(asked));
	const viewState = $derived(
		overviewViewState({
			loading,
			filtered: listFor.filtered,
			itemCount: items.length,
			total
		})
	);
	const isEmpty = $derived(viewState.isEmpty);
	const isNoResults = $derived(viewState.isNoResults);
	const canLoadMore = $derived(viewState.canLoadMore && !lastPage);

	function focusFilters(options?: FocusOptions) {
		document.getElementById('overview-filters')?.focus(options);
	}

	// What both rows of active-filter chips get, the phone's and desktop's.
	const filterProps = $derived({
		maxMinutes,
		favoritesOnly,
		author,
		authors: chipAuthors,
		onopen: () => (filterOpen = true),
		onmaxminutes: setMaxMinutes,
		onfavorites: setFavoritesOnly,
		onauthor: setAuthor
	});

	/** The page's state as the URL writes it, or as it would for a list. */
	const currentQuery = (of = scope, page = pageNum) =>
		buildListQuery({
			scope: of,
			q,
			tags,
			ingredients,
			have: have.map((item) => item.name),
			maxMinutes,
			favorites: favoritesOnly,
			author,
			sort,
			page
		});

	/** Whether the visitor has moved on to another page, or is about to. */
	const leaving = () =>
		page.route.id !== '/' || (!!navigating.to && navigating.to.route.id !== '/');

	/** The list a navigation to `url` asks for; null where the page has it, or
	 * asked for it itself. A link also takes back what the address does not
	 * say yet: a search still on its way, a page "Load more" just brought. */
	function askedBy(type: NavigationType | null, url: ReadonlyURL): ListQuery | null {
		const parsed = parseListQuery(url);
		const ahead = type === 'link' && currentQuery() !== lastQuery;
		// The page's own write first: `syncUrl` leaves the default order out,
		// so a view in it, even one an unknown `?sort=` asked for, writes a
		// bare `/` that would otherwise take the remembered order below.
		if (!ahead && buildListQuery(parsed) === lastQuery) return null;
		// The same remembered order `load` applies, or arriving at a bare `/`
		// - the shell's "Recipes" link - would read as a change of order.
		const next = applyRememberedSort(parsed, url, readSort());
		return ahead || buildListQuery(next) !== lastQuery ? next : null;
	}
	/** Whether a navigation under way asks this page for another list. */
	const turning = () => !!navigating.to && !!askedBy(navigating.type, navigating.to.url);

	function syncUrl() {
		// A list that answers after the visitor has moved on (an import that
		// finished first) must not pull them back with its replaceState. Nor
		// may one that lands while a link or Back is still on its way to
		// another list: the write would end that navigation, and the click
		// would do nothing.
		if (leaving() || turning()) return;
		const qs = currentQuery();
		lastQuery = qs;
		void goto(resolve(qs ? `?${qs}` : '/'), {
			replace: true,
			reset: false
		});
	}

	/**
	 * The scope switch: a history entry of its own, so the back button
	 * returns to the scope before; the search text goes along, every other
	 * filter waits in the URL. Back to the first page either way. A list the
	 * scope showed before for the same query is on screen at once and only
	 * brought up to date behind.
	 */
	function switchScope(next: Scope) {
		// What still loads is for the scope left behind. Forgotten too, or its
		// end would call the list settled while this one is on its way.
		abortController?.abort();
		abortController = null;
		loading = true;
		asking = 0;
		turnTo(next);
		pageNum = 1;
		const here = showKept(next);
		const qs = currentQuery();
		lastQuery = qs;
		// The list's own write replaces the entry, so it waits for this one. A
		// newer navigation ends the wait too: one off the page wants no list,
		// and one to another list has fetched its own.
		void goto(resolve(qs ? `?${qs}` : '/'), { reset: false }).then(() => {
			if (!leaving() && lastQuery === qs) void fetchPage(1, false, !here, { quiet: here });
		});
	}
	/** Asks once more for the list that failed. */
	function retry() {
		if (loading || !stale) return;
		const y = restoreY;
		void fetchPage(pageNum, false);
		// The same list, so its place still holds.
		restoreY = y;
	}
	/** An empty state's way to the same search in the other scope. Its button
	 * goes with it, and the focus to the switch, once that says the scope. */
	function searchIn(next: Scope) {
		switchScope(next);
		void tick().then(focusScope);
	}
	const newCollectionHref = resolve('/collections/new');
	const scopeOptions = [
		{ value: 'recipes' as Scope, label: m.overview_scope_recipes(), icon: BookOpen },
		{ value: 'collections' as Scope, label: m.overview_scope_collections(), icon: LibraryBig }
	];
	const compactScopeOptions = scopeOptions.map(({ value, label }) => ({ value, label }));

	/**
	 * The tags are counted under the same filters as the grid, so every tag on
	 * offer narrows it and none empties it. The suggestions' list leaves the
	 * search text out - it is typed to find a tag, and a pick clears it - so
	 * only a change of the other filters refetches it; the desktop row keeps
	 * the text on a pick and gets a second list counted under it, only while
	 * there is one. The order is never a filter. A failure leaves the last
	 * tags standing - they only help to filter.
	 */
	function refreshTags() {
		const filters = { tags, maxMinutes, favorites: favoritesOnly, author };
		tagsIn = suggestedTags.load(filters);
		// Fetched on a phone too, where the row is hidden: it shows again,
		// with these counts, when the window widens.
		if (q) {
			tagsIn = rowTags.load({ ...filters, q });
		} else {
			rowTags.abort();
			textTags = null;
		}
	}

	/**
	 * One list of tags kept in step with its filters: a repeat of the filters
	 * it last fetched for is skipped, a newer fetch aborts the older one, and
	 * a failure forgets the filters so the next change retries. Each list has
	 * its own controller - "Load more" aborts the grid's, and must not take
	 * a tag fetch for the same filters down with it.
	 */
	function tagList(onload: (result: Tag[]) => void) {
		let controller: AbortController | null = null;
		let fetchedFor: string | null = null;
		return {
			load(params: Parameters<typeof listTags>[0] = {}) {
				const key = JSON.stringify(params);
				if (key === fetchedFor) {
					return;
				}
				fetchedFor = key;
				controller?.abort();
				const current = new AbortController();
				controller = current;
				return listTags(params, { signal: current.signal })
					.then((result) => {
						// An abort that lands after the response has resolved
						// does not stop it, so a superseded fetch checks itself.
						if (current === controller) {
							onload(result);
						}
					})
					.catch(() => {
						if (current === controller) {
							fetchedFor = null;
						}
					});
			},
			abort() {
				controller?.abort();
				fetchedFor = null;
			}
		};
	}
	/** The desktop row's tags on their way, which the first list waits for,
	 * a moment at most. */
	let tagsIn: Promise<void> | undefined;
	const suggestedTags = tagList((result) => (allTags = result));
	const rowTags = tagList((result) => (textTags = result));

	/**
	 * `quiet`, for a re-sort after ticks: the same query, so the cards stay
	 * on screen under no skeleton, and the room kept under them stays.
	 * `anchor`: the card that keeps its place on screen while the others
	 * glide (the one "Done" let go of).
	 */
	async function fetchPage(
		pageToFetch: number,
		append: boolean,
		animate = true,
		{ quiet = false, anchor }: { quiet?: boolean; anchor?: string } = {}
	) {
		if (scope === 'collections') return fetchCollections(pageToFetch, append, animate, quiet);
		// Over cards of an older query it is that query's list, or its failure
		// would pass for a mere re-sort's.
		if (stale) quiet = false;
		// A re-sort aborts a "Load more" still loading and takes its page along.
		if (quiet) pageToFetch = Math.max(pageToFetch, asking);
		// "Load more" pages the ranking on screen, so a re-sort the ticks
		// started still comes after it.
		if (!append) clearTimeout(resortTimer);
		const sentHave = append
			? rankedHave
			: ingredients.length > 0
				? have.map((item) => item.name)
				: [];
		// What the row and the section headings are fetched for: every
		// filter that changes the cards, as the row lists what they miss.
		const sent = { q, tags, ingredients, maxMinutes, favoritesOnly, author };
		const sentFor = asked();
		const takeRow = (result: RecipePage) => {
			const frozenFor = JSON.stringify(sent);
			if (row && frozenFor === rowFor) return;
			// Without cards the row has nothing to say, and folds.
			row = (result.items.length > 0 && result.pantry?.row) || null;
			rowFor = frozenFor;
		};

		if (!append && !quiet) refreshTags();
		await fetchList({
			upTo: pageToFetch,
			append,
			animate,
			quiet,
			anchor,
			request: (n, signal) =>
				listRecipes(
					{
						q: q || undefined,
						tags,
						ingredients,
						// Ticks only count against chips; a page appended counts
						// the ones the cards above it were ranked by.
						have: sentHave,
						maxMinutes,
						favorites: favoritesOnly,
						author: author || undefined,
						sort: serverSort(sort, searching),
						page: n
					},
					{ signal }
				),
			shown: () => items,
			// Without cards to come the row would open only to fold again.
			plateFirst: (result) => result.items.length > 0 && takeRow(result),
			show(cards, result) {
				items = cards;
				listScope = 'recipes';
				listFor = sentFor;
				total = result.total;
				lastPage = isLastPage(result);
				sections = result.sections;
				pantrySections = result.pantry?.sections && {
					counts: result.pantry.sections,
					chips: sent.ingredients
				};
				if (append) return;
				takeRow(result);
				rankedHave = sentHave;
				// A list the filters asked for lets go of a card a stamp
				// focused on the old cards while it loaded, as `refilter`
				// let go of the one before; held on, the row stayed
				// focused on a layout no longer frozen. The
				// keyboard goes back to that card's stamp, as from
				// "Done", to its title in a list without stamps, or to
				// the search field if the card is gone.
				if (!quiet && focusedId !== null) {
					const was = focusedId;
					// Or from the stamp itself: with the last ingredient gone there
					// is no row, and the stamps go with the list.
					const { activeElement } = document;
					const fromRow =
						tickRow?.contains(activeElement) ||
						cardEl(was)?.contains(activeElement) ||
						(focusLost && activeElement === document.body);
					focusedId = null;
					if (fromRow) {
						void tick().then(() =>
							(
								cardEl(was)?.querySelector<HTMLElement>('[data-stamp], h3 a') ??
								document.getElementById('overview-search')
							)?.focus({ preventScroll: true })
						);
					}
				}
			},
			error: m.overview_load_error
		});
	}

	/**
	 * Fetches a list of either scope and puts it on screen: page `upTo` to
	 * append, or a fresh list up to it. A newer list, whichever its scope,
	 * takes over `abortController`, so an answer it overtook never paints.
	 */
	async function fetchList<
		C extends { id: string },
		P extends { items: C[]; total: number; page: number; limit: number }
	>({
		upTo,
		append,
		animate,
		quiet = false,
		anchor,
		request,
		shown,
		plateFirst,
		show,
		error
	}: {
		upTo: number;
		append: boolean;
		animate: boolean;
		quiet?: boolean;
		anchor?: string;
		request: (page: number, signal: AbortSignal) => Promise<P>;
		/** The scope's cards on screen, which an appended page joins. */
		shown: () => C[];
		/** What the plate opens for the list before its cards glide, which
		 * wait for that fold; inside the glide it could only jump. */
		plateFirst?: (result: P) => void;
		/** Takes the scope's new cards and what the last page says. */
		show: (cards: C[], result: P) => void;
		error: () => string;
	}) {
		abortController?.abort();
		const controller = new AbortController();
		abortController = controller;
		const answers = scope;
		const query = currentQuery(answers, 1);
		quietController = quiet ? controller : null;
		restoreY = null;

		if (append) {
			loadingMore = true;
		} else if (quiet) {
			loading = true;
		} else {
			stale = true;
			// A new list swaps the grids, the skeleton's included: for a moment
			// the page would be shorter than where a lifted plate stands.
			typingRoom.keep();
			// Under a card "Done" let go of the room stays until its glide.
			if (!anchor) reserve = 0;
			awaitList();
		}

		try {
			const pages = await fetchPages((n) => request(n, controller.signal), upTo, append);
			// The first list shows with its tags, the plate at its full height:
			// a tray opening later pushed the cards, and Back's place, down. A
			// slow answer holds it no longer than this, and a phone has no row.
			if (!listed && !phone.current) {
				await Promise.race([tagsIn, new Promise((done) => setTimeout(done, 200))]);
			}
			if (controller === abortController) clearTimeout(skeletonTimer);
			const result = pages[pages.length - 1];
			const update = () => {
				// A glide hands this over a frame later, by when a newer
				// request may have taken over, or a focus aborted this one.
				if (controller !== abortController || controller.signal.aborted) return;
				const before = append ? shown() : [];
				arrival = !listed && 'arrival' in document.documentElement.dataset;
				riseFrom(arrival ? 0 : append ? before.length : Infinity);
				show(
					appendPage(
						before,
						pages.flatMap((p) => p.items)
					),
					result
				);
				kept[answers] = { query, listFor, limit: result.limit };
				stale = false;
				loadError = '';
				pageNum = result.page;
				asking = 0;
				if (!append) {
					frozen = false;
					reserve = 0;
					// The old list's height left a short list a screen of nothing
					// to scroll into.
					typingRoom.trim();
				}
				// Inside the update, so the glide's picture of the new state
				// already has the skeleton or the empty state where it belongs.
				settle();
				syncUrl();
			};
			// A new list replaces the cards on screen, and the ones that stay
			// glide to their new place; "Load more" only adds below, the
			// search while typing would glide at every pause, and the first
			// list has nothing to glide from.
			// Back to another place glides nothing either.
			const back = listed && restoreY !== null && Math.abs(restoreY - window.scrollY) > 1;
			// The place counts from the plate as it ends.
			if (back) await plateRest();
			// A scroll may have set in while the answer was on its way.
			while (quiet && animate && !anchor && scrolling())
				await new Promise((rested) => setTimeout(rested, 200));
			// Overtaken meanwhile: `restoreY` is the newer list's by now.
			if (controller.signal.aborted) return;
			// These come in by the dissolve of the layers.
			const turned =
				answers !== listScope ||
				(answers === 'recipes' && ingredients.length > 0 !== listFor.ingredients.length > 0);
			if (append || !animate || !listed || back || turned) {
				// Under a plate that opens after the skeleton stood, the cards
				// landed a row lower than it: the plate opens first.
				if (!listed && showSkeleton && plateFirst) {
					plateFirst(result);
					await tick();
					await plateRest();
					if (controller.signal.aborted) return;
				}
				atOnce = back || !listed;
				await showAtOnce(update);
				atOnce = false;
			} else {
				plateFirst?.(result);
				await tick();
				await glide(update, (anchor && cardEl(anchor)) || false);
			}
			if (!listed) {
				listed = true;
				await tick();
				plateStill = false;
			}
		} catch {
			// Given up or overtaken, whatever it threw: an abort while an error's
			// body is read arrives as that error, not as an `AbortError`.
			if (controller.signal.aborted) return;
			asking = 0;
			// The same link may ask for it again.
			lastQuery = null;
			if (!append) letGo(anchor);
			if (append || quiet) toast.error(error());
			else void failed(error());
		} finally {
			settle();
		}

		// Guard against a superseded (aborted) request clearing the loading
		// state of the request that replaced it.
		function settle() {
			if (controller === abortController) settled();
		}
	}

	function settled() {
		returning = false;
		loading = false;
		loadingMore = false;
		clearTimeout(skeletonTimer);
		showSkeleton = false;
	}

	/** A fresh list that failed: the page says so in the results. Another
	 * failed try changes nothing there, and a reader far down the list or
	 * with the filters open does not see it: those get a toast. */
	async function failed(message: string) {
		const again = loadError !== '';
		loadError = message;
		await tick();
		const said = results?.querySelector('[role="alert"]');
		const box = said?.getBoundingClientRect();
		const seen =
			!!box &&
			!!said?.contains(
				document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
			);
		if (again || !seen) toast.error(message);
	}

	/** Whether the skeleton took the held card away with the focus in it. */
	let focusLost = false;
	/** A new list is on its way: the skeleton stands in once its answer takes
	 * 300ms; the plate's fold the glide then waits for does not count. */
	function awaitList() {
		loading = true;
		focusLost = false;
		clearTimeout(skeletonTimer);
		skeletonTimer = setTimeout(() => {
			if (!loading) return;
			focusLost = focusedId !== null && !!cardEl(focusedId)?.contains(document.activeElement);
			showSkeleton = true;
			// What the plate opens from here on moves what stands on the page.
			if (!listed) plateStill = false;
		}, 300);
	}

	/**
	 * Page N to append, or a fresh list for page N - a reload or a shared link
	 * after "Load more" - as pages 1 to N, as the list looked when the URL was
	 * written. Page 1 first: its total caps N at the last page there is, so
	 * `?page=9999` costs one request, not 9999.
	 */
	async function fetchPages<P extends { total: number; limit: number }>(
		fetchOne: (n: number) => Promise<P>,
		upTo: number,
		append: boolean
	): Promise<P[]> {
		const first = await fetchOne(append ? upTo : 1);
		if (append) return [first];
		const last = Math.min(upTo, Math.ceil(first.total / first.limit));
		return [
			first,
			...(await Promise.all(Array.from({ length: last - 1 }, (_, i) => fetchOne(i + 2))))
		];
	}

	/** The cards from `from` on rise in, `Infinity` for none. */
	function riseFrom(from: number) {
		appendedFrom = from;
		// Once they have risen the cards drop the rise again: kept, it
		// played anew whenever the grid laid them out afresh (a card
		// size change), and the cards vanished and rose a second time.
		// The longest rise, an arrival's eighth card or a "Load more"
		// batch's ninth, is over within a second.
		clearTimeout(riseTimer);
		if (from === Infinity) return;
		riseTimer = setTimeout(() => {
			appendedFrom = Infinity;
			arrival = false;
		}, 1200);
	}

	/**
	 * A list that failed cannot let go of the held layout and its room in its
	 * glide, so they go in one of their own, from the card let go of: at
	 * once, that card jumped down with the page's end.
	 */
	function letGo(anchor?: string) {
		if (!frozen && !reserve) return;
		void glide(
			() => {
				frozen = false;
				reserve = 0;
			},
			(anchor && cardEl(anchor)) || false
		);
	}

	/** Whether a list just shown at its old place still lays its cards out. */
	let placing = $state(false);
	/** Shows a list at once, at the place its history entry was left at. */
	async function showAtOnce(show: () => void) {
		show();
		const y = restoreY;
		restoreY = null;
		if (y === null) return;
		// The masonry places the measured cards anew in the next frame, and
		// the browser's scroll anchoring followed one of them off the place.
		placing = true;
		await tick();
		window.scrollTo(0, y);
		void nextFrame()
			.then(nextFrame)
			.then(() => (placing = false));
	}

	/** What each scope's list was last fetched for: its cards stay in `items`
	 * and `collections` while the other scope is on screen. */
	const kept: Partial<Record<Scope, { query: string; listFor: typeof listFor; limit: number }>> =
		{};

	/** Shows the first page of a scope's own list again, if it still answers
	 * the query. */
	function showKept(next: Scope): boolean {
		const list = kept[next];
		if (list?.query !== currentQuery(next, 1)) return false;
		if (next === 'recipes') {
			lastPage &&= items.length <= list.limit;
			items = items.slice(0, list.limit);
		} else {
			collectionsDone &&= collections.length <= list.limit;
			collections = collections.slice(0, list.limit);
		}
		listScope = next;
		listFor = list.listFor;
		riseFrom(Infinity);
		stale = false;
		loadError = '';
		clearTimeout(skeletonTimer);
		showSkeleton = false;
		return true;
	}

	/** Whether the layers change places at once: Back to another place. */
	let atOnce = false;
	/** One scope's list dissolves into the other's in the plate's own glide. */
	function turn(node: HTMLElement): TransitionConfig {
		const change = dissolve(node);
		const duration = atOnce ? 0 : change.duration;
		// A layer is painted whole, off the screen as well: Safari spent a
		// quarter of a second on the shadows of two long lists while the plate
		// stood still. Cards out of sight, also once the plate has folded, wait
		// for the end or a scroll, a stamp's too, which brings them into sight; a
		// list that leaves is gone by then, or came back.
		// Read in the first frame, laid out by then; a change at once has ended
		// before it and hides none.
		requestAnimationFrame(() => {
			if (!duration) return;
			const room = plateBox?.offsetHeight ?? 0;
			const far = [...node.querySelectorAll<HTMLElement>('[data-card]')].filter((card) => {
				// Hidden, a card would lose the focus it holds.
				if (card.contains(document.activeElement)) return false;
				const { top, bottom } = card.getBoundingClientRect();
				return bottom < -room || top > innerHeight + room;
			});
			for (const card of far) card.style.visibility = 'hidden';
			const shown = new AbortController();
			const { signal } = shown;
			const show = () => {
				shown.abort();
				for (const card of far) card.style.removeProperty('visibility');
			};
			node.addEventListener('introend', show, { signal });
			node.addEventListener('outroend', show, { signal });
			addEventListener('scroll', show, { signal });
		});
		return { ...change, duration };
	}
	/** The held card's row fades where it is stuck, out of the flow by its
	 * `inert:` classes. Under the plate its pills are back in the slot at once. */
	const leaveRow = (_row: HTMLElement, stuck: boolean): TransitionConfig => ({
		duration: stuck && !prefersReducedMotion.current ? 120 : 0,
		css: (t) => `opacity: ${t}`
	});
	/** The list on screen, or the skeleton that stands in for the other
	 * scope's: each change dissolves. The first ingredient and the last one
	 * gone turn the list too, its order and its headings: gliding, the cards
	 * waited for the plate's fold, and the heading outlived it. Otherwise
	 * the cards glide within a scope. */
	const layer = $derived(
		showSkeleton && listScope !== scope
			? 'skeleton'
			: listScope === 'recipes' && listFor.ingredients.length > 0
				? 'pantry'
				: listScope
	);

	/** The collections scope's list, searched by the text alone. */
	function fetchCollections(upTo: number, append: boolean, animate: boolean, quiet: boolean) {
		clearTimeout(resortTimer);
		const sentFor = { q: q.trim(), filtered: q.trim() !== '', ingredients: [], filters: 0 };
		return fetchList({
			upTo,
			append,
			animate,
			quiet,
			request: (n, signal) =>
				listCollections({ q: q || undefined, page: n, limit: COLLECTIONS_PER_PAGE }, { signal }),
			shown: () => collections,
			show(cards, result) {
				collections = cards;
				listScope = 'collections';
				// A stamp pressed on a recipe while this was on its way.
				focusedId = null;
				listFor = sentFor;
				collectionTotal = result.total;
				collectionsDone = isLastPage(result);
			},
			error: m.overview_collections_load_error
		});
	}

	function handleSearch(value: string) {
		searchBar?.forget();
		q = value;
		pageNum = 1;
		focusedId = null;
		void fetchPage(1, false, false);
	}

	/** A filter, the chips or the order changed: back to the first page, and
	 * the row lets go of its card. */
	function refilter() {
		pageNum = 1;
		focusedId = null;
		void fetchPage(1, false);
	}

	function toggleTag(name: string) {
		tags = tags.includes(name) ? tags.filter((t) => t !== name) : [...tags, name];
		refilter();
	}

	/**
	 * The chips changed: the row lets go of its card. The first chip ranks
	 * by how much of them a recipe uses, over a remembered order, without
	 * forgetting it; the last one gives the remembered order back.
	 */
	function setIngredients(next: string[]) {
		const remembered = readSort();
		if (ingredients.length === 0 && next.length > 0 && remembered !== null && sort === remembered) {
			sort = DEFAULT_SORT;
		} else if (ingredients.length > 0 && next.length === 0 && sort === DEFAULT_SORT) {
			sort = remembered ?? DEFAULT_SORT;
		}
		ingredients = next;
		refilter();
	}

	// A ticked suggestion becomes a chip and its own tick goes, so the URL
	// never names one ingredient in both lists. A broader tick that covers
	// it stays: picking "Rotweinessig" keeps "Essig" ticked.
	// One chip per ingredient key and at most the server's cap, as
	// `parseListQuery` keeps them for a link.
	function addIngredient(name: string, key = ingredientKey(name)) {
		const lower = name.toLocaleLowerCase();
		if (ingredients.length >= MAX_CHIPS || ingredients.some((n) => ingredientKey(n) === key)) {
			return;
		}
		have = have.filter((item) => item.key !== key && item.name.toLocaleLowerCase() !== lower);
		setIngredients([...ingredients, name]);
	}

	function removeIngredient(name: string) {
		setIngredients(ingredients.filter((n) => n !== name));
	}

	/**
	 * A tick shows on every card at once; the order follows from the
	 * server 0.9 s after the last one (`resortIn`), or on "Done" while a
	 * card is focused, which stays where the reader looks.
	 */
	function setTicks(next: PantryItem[]) {
		have = next;
		syncUrl();
		// A re-sort under way for the last ticks would glide under this one.
		stopQuiet();
		// `focusedCard`, not `focusedId`: a focus whose card left the list
		// holds nothing still, and the re-sort would never come.
		if (focusedCard === undefined) {
			resortIn(900);
		}
	}

	/** Drops the ticks' re-sort, still to come or under way. */
	function stopQuiet() {
		clearTimeout(resortTimer);
		if (abortController !== null && abortController === quietController) {
			abortController.abort();
		}
	}

	let scrolledAt = -Infinity;
	const scrolling = () => performance.now() - scrolledAt < 200;
	/** Re-sorts after `wait` ms, or once a scroll under way has come to rest:
	 * its glide would freeze a frame and move the cards under the reader.
	 * `fetchList` looks once more when the answer is here. */
	function resortIn(wait: number) {
		resortTimer = setTimeout(() => {
			if (scrolling()) resortIn(200);
			else void fetchPage(pageNum, false, true, { quiet: true });
		}, wait);
	}

	function toggleTick(item: PantryItem) {
		setTicks(
			have.some((t) => t.key === item.key)
				? have.filter((t) => t.key !== item.key)
				: [...have, item]
		);
	}

	function clearTicks() {
		const before = have;
		// "Clear ticks" goes with its ticks, and the undo with its toast; the
		// keyboard stays in the row, on its first pill, either way.
		const toRow = () =>
			tickRow?.querySelector<HTMLElement>('[role="group"] button')?.focus({ preventScroll: true });
		toRow();
		setTicks([]);
		toast(
			before.length === 1 ? m.ticks_cleared_one() : m.ticks_cleared({ count: before.length }),
			undoable(() => {
				setTicks(before);
				toRow();
			})
		);
	}

	/** The card in the list on screen: while two lists dissolve, the leaving
	 * one holds the same ids. */
	const cardEl = (id: string) =>
		document.querySelector<HTMLElement>(`main [data-layer]:not([inert]) [data-card="${id}"]`);

	/** How far the results still are below their place, on their way there
	 * (`focusCard`). */
	const lag = () =>
		results && lagging?.playState === 'running'
			? parseFloat(getComputedStyle(results).translate.split(' ')[1] ?? '0')
			: 0;
	let lagging: Animation | undefined;

	/** Where a card's top is on the page, or is going (`lag`), which a scroll
	 * does not change. */
	function cardY(id: string): number | null {
		const el = cardEl(id);
		return el ? el.getBoundingClientRect().top + window.scrollY - lag() : null;
	}

	/**
	 * Focuses the tick row on a card, or lets go of it (a second tap, or
	 * "Done"). The card keeps its place on screen as the row above it
	 * changes; a focused card under the sticky row comes out below it, and
	 * one let go of stays put while the others re-sort and glide. Let go of
	 * from the row, or by "Done" (`toStamp`), the keyboard goes back to the
	 * card's stamp.
	 */
	async function focusCard(id: string | null, toStamp = false) {
		// The recipes still on screen while the collections load, or after
		// they failed: there is no tick row to focus.
		if (collectionsScope) return;
		const was = focusedId;
		// Read before the row changes: "Done" is gone once it has.
		const fromRow = toStamp || !!tickRow?.contains(document.activeElement);
		const pinned = id ?? was;
		if (pinned === null) return;
		// Its place is where it is going, not where a broken-off glide has it.
		for (const way of onTheirWay) way.finish();
		cancelAnimationFrame(scrollFrame);
		const before = cardY(pinned);
		let rest = lag();
		lagging?.cancel();
		reserve = Math.max(reserve, roomBelow(320));
		if (id !== null) {
			// The card holds still from here: a re-sort the last ticks
			// started waits for "Done", which fetches anyway.
			stopQuiet();
			frozen = true;
		}
		focusedId = id;
		await tick();
		const after = cardY(pinned);
		if (before !== null && after !== null) {
			const { scrollY } = window;
			window.scrollBy(0, after - before);
			rest += before - after + window.scrollY - scrollY;
		}
		if (id !== null) {
			// The keyboard follows the row: its first pill, or "Done" when
			// nothing is missing, and a screen reader hears which card it is.
			const target = focusedCard?.pantry && focusTarget();
			target?.focus({ preventScroll: true });
			if (focusedCard?.pantry) {
				const { title } = focusedCard;
				const count = missingAfterTicks(focusedCard.pantry.missing, have).length;
				announcement =
					count === 0
						? m.ticks_focus_all_there({ title })
						: count === 1
							? m.ticks_focus_announce_one({ title })
							: m.ticks_focus_announce({ title, count });
			}
			const card = cardEl(id);
			// The sheet's bottom, not the sticky box's, which may reach past it.
			const top = (tickRow?.firstElementChild?.getBoundingClientRect().bottom ?? 0) + 12;
			let gap = (card?.getBoundingClientRect().top ?? Infinity) - top;
			// On a phone the card always comes to sit 12px under the sticky
			// row, and the page reaches as far as that scroll goes; a desktop
			// only lifts one the row would cover. A phone too short for the
			// whole card to its missing line goes on until that line clears
			// the bottom bar, the card's top under the row: ticking is
			// watching that line shrink.
			if (phone.current && gap !== Infinity) {
				const line = card?.querySelector('[data-missing]')?.getBoundingClientRect();
				const bar = document.querySelector('[data-bottom-nav]')?.getBoundingClientRect().top;
				const bottom = Math.min(window.innerHeight, bar || Infinity) - 12;
				if (line && line.bottom - gap > bottom) {
					gap += Math.min(line.bottom - gap - bottom, line.top - gap - top);
				}
			}
			if (gap < 0 || (gap !== Infinity && phone.current)) {
				reserve = Math.max(reserve, roomBelow(gap));
				await tick();
				glideScroll(gap);
			}
		} else if (was !== null) {
			if (fromRow) {
				cardEl(was)?.querySelector<HTMLElement>('[data-stamp]')?.focus({ preventScroll: true });
			}
			void fetchPage(pageNum, false, true, { quiet: true, anchor: was });
		}
		// At the top of the page there is nothing to scroll up by when the
		// row gets shorter: the cards glide what the scroll left, or the
		// whole list hopped up.
		if (results && Math.abs(rest) >= 1 && !prefersReducedMotion.current) {
			lagging = results.animate({ translate: [`0 ${rest}px`, '0 0'] }, glideTiming(results));
		}
	}

	let scrollFrame = 0;
	/** Scrolls by `by` in the app's glide, in steps of its own, so what holds
	 * the card's place meanwhile (`holdPlace`) adds to it. */
	function glideScroll(by: number) {
		const { duration, easing } = glidePace(document.documentElement);
		const start = performance.now();
		let done = 0;
		const step = (now: number) => {
			const t = duration ? Math.min(1, Math.max(0, (now - start) / duration)) : 1;
			const at = t < 1 ? Math.round(by * easing(t)) : by;
			window.scrollBy(0, at - done);
			done = at;
			if (t < 1) scrollFrame = requestAnimationFrame(step);
		};
		step(start);
	}

	/**
	 * The results' height that ends the page `room` px below the screen.
	 * Measured from the screen, never from the results' own height: that
	 * holds the last room already, and every stamp added another under it.
	 */
	function roomBelow(room: number): number {
		return results ? window.innerHeight - results.getBoundingClientRect().top + room : 0;
	}

	/** The results' own height, without the room a held card keeps under them. */
	function ownHeight(): number {
		const last = results?.lastElementChild;
		return results && last
			? last.getBoundingClientRect().bottom - results.getBoundingClientRect().top
			: 0;
	}

	function focusTarget(): HTMLElement | null {
		return (
			tickRow?.querySelector<HTMLElement>('[role="group"] button') ??
			[...(tickRow?.querySelectorAll<HTMLElement>('button') ?? [])].at(-1) ??
			null
		);
	}

	/** Escape in the focused row is "Done". */
	function handleKeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.defaultPrevented || focusedId === null) return;
		void focusCard(null, true);
	}

	let tickRow = $state<HTMLElement>();
	/** Whether the tick row sits on the top edge, read from where it is, as
	 * the bottom nav reads its dock from the scroll: the focused foot then
	 * casts its shadow over the cards. */
	let stuck = $state(false);
	function readStuck() {
		stuck = !!tickRow && tickRow.getBoundingClientRect().top < 1;
	}
	const phone = new MediaQuery('max-width: 767.98px');

	// While a card is focused it stays where it is on screen: whatever moves
	// it on the page - a missing line above it shrinking as items are ticked,
	// the masonry placing it anew - the window scrolls by as much. Its place
	// on the page is read after every move the masonry writes and every
	// frame while anything may be moving: from a tap, a key, or a size change
	// of the row or the window, until a second has passed quietly. A loop
	// for the whole focus read the layout every frame for minutes (`holdPlace`).
	$effect(() => {
		const id = focusedId;
		if (id === null) return;
		const { check, wake, stop } = holdPlace(
			() => cardY(id),
			(dy) => window.scrollBy(0, dy),
			// Arrows: called as `frames.request`, the window's own throw ("Illegal invocation").
			{ request: (f) => requestAnimationFrame(f), cancel: (h) => cancelAnimationFrame(h) }
		);
		wake();
		const moves = new MutationObserver(check);
		const card = cardEl(id);
		if (card) moves.observe(card, { attributes: true, attributeFilter: ['style'] });
		// Not the results: the cards' own measures change their height in the
		// pass that reports it, a "ResizeObserver loop" in Safari.
		const sizes = new ResizeObserver(wake);
		if (tickRow) sizes.observe(tickRow);
		const events = ['pointerdown', 'click', 'keydown', 'resize'] as const;
		for (const name of events) window.addEventListener(name, wake, { capture: true });
		return () => {
			stop();
			moves.disconnect();
			sizes.disconnect();
			for (const name of events) window.removeEventListener(name, wake, { capture: true });
		};
	});

	function setMaxMinutes(value: number) {
		maxMinutes = value;
		refilter();
	}

	function setFavoritesOnly(value: boolean) {
		favoritesOnly = value;
		refilter();
	}

	function setAuthor(value: string) {
		author = value;
		refilter();
	}

	// Only the sort control and the phone's sort chip come through here, so
	// this is where a choice of order is remembered; a link that names one
	// is applied by `load` and `followUrl` without being stored.
	function setSort(value: Sort, remember = true) {
		if (remember) {
			writeSort(value);
		}
		sort = value;
		refilter();
	}

	// Sort is deliberately left alone: it isn't a filter (see the note on
	// filterCount), so "reset filters" doesn't touch it - someone who wants
	// the default order back uses the sort control itself, which is where
	// they set it.
	// The chips stay too: they narrow the list as well, but they are the
	// search itself, not a filter on it.
	function resetFilters() {
		searchBar?.forget();
		q = '';
		clearFilters();
	}

	let searchBar = $state<ReturnType<typeof SearchBar>>();

	// An empty state's button goes with the grid it empties into, and the
	// focus with it to <body>: it goes to the search field instead.
	function refocus(action: () => void) {
		action();
		searchBar?.focus();
	}

	// The phone's folded bar clears what it shows and keeps the search text,
	// which stands in the field above it.
	function clearFilters() {
		tags = [];
		maxMinutes = 0;
		favoritesOnly = false;
		author = '';
		refilter();
	}

	function loadMore() {
		if (stale) {
			retry();
			return;
		}
		asking = pageNum + 1;
		void fetchPage(asking, true);
	}

	// With a search text or chips the default order puts the best hits first (most
	// recently changed only breaks ties), so it is named for that then.
	const searching = $derived(q.trim() !== '' || ingredients.length > 0);
	const defaultSortLabel = $derived(
		searching ? m.overview_sort_relevance() : m.overview_sort_created()
	);
	// The explicit order the default comes out as is left out (see `shownSort`).
	const sortOptions = $derived.by(() => {
		const all: { value: Sort; label: string }[] = [
			{ value: DEFAULT_SORT, label: defaultSortLabel },
			{ value: 'created', label: m.overview_sort_created() },
			{ value: 'updated', label: m.overview_sort_updated() },
			{ value: 'title', label: m.overview_sort_title() },
			{ value: 'tasty', label: m.overview_sort_tasty() }
		];
		return all.filter((option) => option.value !== serverSort(DEFAULT_SORT, searching));
	});
	const shownOrder = $derived(shownSort(sort, searching));
	const shownOrderLabel = $derived(
		sortOptions.find((option) => option.value === shownOrder)?.label ?? ''
	);
	/** A changed order, named for its chip in the tray; none for the default. */
	const changedSortLabel = $derived(shownOrder === DEFAULT_SORT ? '' : shownOrderLabel);
	/** How far the search plate folded its tools (OverviewSearch). */
	let plateFold = $state<0 | 1 | 2 | 3>(0);
	// Across fold 3 the phone's deck and the tag deck swap places: a focus
	// in the one that goes would fall to the page, so it goes to Filters,
	// read before the swap.
	let phoneDecked = false;
	$effect.pre(() => {
		const now = plateFold >= 3;
		if (now === phoneDecked) return;
		phoneDecked = now;
		if (untrack(() => plateBox?.querySelector('[data-deck]')?.contains(document.activeElement)))
			void tick().then(() => focusFilters({ preventScroll: true }));
	});
	/** The sort chip's ×: an order a link brought along is dropped for this
	 * view only; the reader's own remembered one is let go of. */
	function resetSort() {
		setSort(DEFAULT_SORT, sort === readSort());
	}
	// What the filter panel gets, beside the plate's fold: the live trigger
	// and its measuring copy alike.
	const panelProps = $derived({
		maxMinutes,
		favoritesOnly,
		author,
		authors,
		sort: shownOrder,
		sortOptions,
		filterCount,
		onmaxminutes: setMaxMinutes,
		onfavorites: setFavoritesOnly,
		onauthor: setAuthor,
		onsort: setSort,
		onreset: resetFilters
	});

	const sectionLabels: Record<SearchSection, () => string> = {
		title: m.overview_section_title,
		tags: m.overview_section_tags,
		ingredients: m.overview_section_ingredients,
		description: m.overview_section_description
	};
	// A search in the best-match order comes grouped by where each hit was
	// found. The server orders by section first, so a section's cards come
	// in one run; a card joins its section's group even when it does not
	// (a recipe saved between two pages shifts the offset), so a section
	// never shows twice. `at` keeps each card's place in the whole list for
	// its rise. Only `sections` decides, never `sort`: the order changes on
	// the click, the cards only when the new list arrives. The server
	// sends sections only with the best-match order.
	// The ingredient search groups the same way, by how many chips a card
	// uses, most first, and leads over the text's sections.
	const groups = $derived.by(() => {
		const pantry = pantrySections;
		if (!pantry && !sections) return null;
		const out: {
			key: string;
			label: string;
			count: number;
			cards: { recipe: RecipeCardData; at: number }[];
		}[] = [];
		items.forEach((recipe, at) => {
			const key = pantry
				? `used-${recipe.pantry?.chips ?? 0}`
				: (recipe.match?.section ?? 'description');
			let group = out.find((g) => g.key === key);
			if (!group) {
				let label: string;
				let count: number | undefined;
				if (pantry) {
					const used = recipe.pantry?.chips ?? 0;
					const n = pantry.chips.length;
					label =
						n === 1
							? m.overview_section_one({ name: pantry.chips[0] })
							: used === n
								? m.overview_section_all({ n })
								: m.overview_section_some({ k: used, n });
					count = pantry.counts[used];
				} else {
					const section = key as SearchSection;
					label = sectionLabels[section]();
					count = sections?.[section];
				}
				out.push((group = { key, label, count: count ?? 0, cards: [] }));
			}
			group.cards.push({ recipe, at });
		});
		for (const group of out) group.count ||= group.cards.length;
		return out;
	});

	const showTicks = $derived(!collectionsPlate && ingredients.length > 0 && row !== null);
	const focusedCard = $derived(
		focusedId === null ? undefined : items.find((recipe) => recipe.id === focusedId)
	);
	// The row holds the card's missing items as the list last counted them,
	// ticked ones included, so a tick never takes a pill away under the finger.
	const focus = $derived(
		focusedCard?.pantry ? { title: focusedCard.title, missing: focusedCard.pantry.missing } : null
	);

	const sizeOptions = [
		{ value: 'small' as CardSize, label: m.overview_card_size_small(), icon: Grid3x3 },
		{ value: 'medium' as CardSize, label: m.overview_card_size_medium(), icon: LayoutGrid },
		{ value: 'large' as CardSize, label: m.overview_card_size_large(), icon: Square }
	];
	const columnOptions = [
		{ value: 2 as PhoneColumns, label: m.overview_columns_two(), icon: Columns2 },
		{ value: 1 as PhoneColumns, label: m.overview_columns_one(), icon: Square }
	];

	// Whether a list has been shown yet: the first one arrives without a
	// glide, as nothing moves on page load.
	let listed = false;
	// The glide under way, which a second one or a click ends (`breakOff`).
	// `stays` are the cards it moves, `cards` also those it brings in.
	let running:
		| {
				transition: ViewTransition;
				scope: HTMLElement;
				cards: HTMLElement[];
				stays: Map<HTMLElement, unknown>;
				end: () => void;
		  }
		| undefined;
	/** The cards a glide broken off left on their way. */
	let onTheirWay: Animation[] = [];
	/** The card the last size change kept in place: its top before that and
	 * since. */
	let atSize: { card: HTMLElement; top: number; now: number } | undefined;
	/** A card's top at rest, also while a glide broken off still moves it. */
	const restingTop = (el: HTMLElement) =>
		el.getBoundingClientRect().top - new DOMMatrix(getComputedStyle(el).transform).f;
	let results: HTMLElement | undefined;

	const nextFrame = () => new Promise(requestAnimationFrame);
	const plateFolds = () =>
		[
			...(plateBox?.querySelectorAll(
				'[data-tray], [data-deck], [data-slot], [data-tools], [data-glides]'
			) ?? []),
			...(results ? [results, ...results.querySelectorAll('[data-layer]')] : []),
			...document.querySelectorAll('[data-tick-row]')
		].flatMap((el) => el.getAnimations());
	/** Resolves once no fold of the plate is under way, nor a dissolve of the
	 * scopes' lists, nor the held card's row fading: a picture would hold
	 * them. Svelte starts each from a placeholder animation, the real one a
	 * task later: the wait looks again until none is left. */
	async function plateRest() {
		for (let folding = plateFolds(); folding.length; folding = plateFolds()) {
			await Promise.all(folding.map((a) => a.finished.catch(() => {})));
			await nextFrame();
		}
	}

	/**
	 * Moves the grid to its next state - a new card size, or a new list for
	 * a filter or an order - and the cards on screen glide from their old
	 * place and size to their new one. The grid lays itself out
	 * synchronously (see RecipeGrid), so once Svelte's update settles the
	 * new layout is there to measure: the view transition takes a picture
	 * of each named card before and after and morphs between them. A card
	 * is named by its recipe, so one that stays in a new list finds itself
	 * again, one that joins fades in at its place and one that left fades
	 * out at its old one; the empty state is named the same way and crosses
	 * over with the cards it replaces or makes way for. A card glides when
	 * it is on screen before or after, so one coming into view slides in
	 * from where it was and one leaving slides out; named only on screen,
	 * the masonry's new columns brought cards in out of nowhere, over the
	 * ones still gliding. Only the cards near the screen are named: a
	 * picture of every card in a long list held the first frame up for
	 * cards nobody sees move. The rest of the page is not crossed over
	 * (`data-card-transition` in app.css).
	 *
	 * `keepPlace`, for a size change: the first card that starts on screen
	 * stays where it was - every card moves when the columns change, and a
	 * reader far down the list would otherwise lose their place. The next
	 * size keeps the same card where it was, as long as nobody scrolled: the
	 * first one is another in each size, and every change moved the page. A
	 * new list holds other cards, so there is no place to keep.
	 *
	 * Reduced motion, a browser without view transitions and a transition
	 * already under way (a page change, a theme change) get the new state at
	 * once; an earlier glide turns round from where it is (`breakOff`).
	 */
	async function glide(change: () => void, keepPlace: boolean | HTMLElement = false) {
		const root = document.documentElement;
		if (running) await breakOff();
		// The plate folds its tray by height (a tag picked, the last chip
		// gone): the cards are pictured where the plate leaves them, so the
		// glide starts once a fold under way has ended.
		// Only then: an await of nothing would still put off the glide a
		// microtask, past a click that expects its page marked at once.
		if (plateFolds().length) await plateRest();
		const shown = () => [
			...document.querySelectorAll<HTMLElement>('main [data-card], main [data-empty]')
		];
		const onScreen = (el: HTMLElement) => {
			const box = el.getBoundingClientRect();
			return box.bottom > 0 && box.top < window.innerHeight;
		};
		const name = (el: HTMLElement) => {
			const card = el.dataset.card;
			el.style.setProperty('view-transition-name', card ? `card-${card}` : 'overview-empty');
			el.style.setProperty('view-transition-class', 'card');
		};
		const unname = (el: HTMLElement) => {
			el.style.removeProperty('view-transition-name');
			el.style.removeProperty('view-transition-class');
		};
		const before = shown();
		let anchor = keepPlace instanceof HTMLElement ? keepPlace : undefined;
		let top = anchor?.getBoundingClientRect().top;
		if (keepPlace === true) {
			if (atSize?.card.isConnected && Math.abs(restingTop(atSize.card) - atSize.now) < 1) {
				({ card: anchor, top } = atSize);
			} else {
				// A card cut off at the top is one the reader has already passed.
				for (const el of before) {
					const at = restingTop(el);
					if (el.dataset.card && at >= 0 && at < (top ?? Infinity)) [anchor, top] = [el, at];
				}
			}
		}
		const scrolledFrom = window.scrollY;
		const animate =
			'startViewTransition' in document &&
			!prefersReducedMotion.current &&
			!running &&
			!('pageTransition' in root.dataset) &&
			!('themeTransition' in root.dataset);
		// A new column count moves a card by at most about two screens (one
		// card per row on a phone to two), so a card further away never
		// comes into view.
		const near = (el: HTMLElement) => {
			const box = el.getBoundingClientRect();
			return box.bottom > -window.innerHeight && box.top < 3 * window.innerHeight;
		};
		const named = animate ? before.filter(near) : [];
		const seen = new Set(before.filter(onScreen));
		// Where each card starts, on the page: the change may scroll.
		const from = new Map(
			named.map((el) => {
				const box = el.getBoundingClientRect();
				return [el, { left: box.left, top: box.top + window.scrollY }];
			})
		);
		const order = document.createElement('style');
		const update = async () => {
			for (const way of onTheirWay) way.cancel();
			change();
			await tick();
			if (anchor && top !== undefined && window.scrollY > 0) {
				// Kept within the page, whose end the change may have pulled up
				// (the room a held card kept goes with it): asked to scroll past
				// the end, Safari went there later in the glide and stayed,
				// with nothing on screen below the cards.
				const end = document.documentElement.scrollHeight - window.innerHeight;
				const y = window.scrollY + anchor.getBoundingClientRect().top - top;
				window.scrollTo(0, Math.max(0, Math.min(y, end)));
				if (keepPlace === true) atSize = { card: anchor, top, now: restingTop(anchor) };
			}
			if (!animate) {
				return;
			}
			// The page turned under the card let go of: what stands behind the
			// cards comes in once they are past it (app.css).
			if (anchor === keepPlace && Math.abs(window.scrollY - scrolledFrom) > 1) {
				marked.dataset.cardTransition = 'turned';
			}
			for (const el of shown()) {
				if (!named.includes(el) && onScreen(el)) {
					named.push(el);
					name(el);
				}
			}
			// A card near the screen that stays off it has nothing to show.
			for (const el of named) {
				if (el.isConnected && !onScreen(el) && !seen.has(el)) {
					unname(el);
				}
			}
			// The new columns send cards across each other. Where two cross,
			// the one going the shorter way stays on top and the one going
			// further passes under it: in document order, the pictures' own,
			// a text card further down the list slid over every photo card
			// in its way. A card that only fades in, with no way, lies lowest.
			const way = (el: HTMLElement) => {
				const start = from.get(el);
				if (!start) return Infinity;
				const box = el.getBoundingClientRect();
				return Math.hypot(box.left - start.left, box.top + window.scrollY - start.top);
			};
			// The card let go of lies over them all, whatever its way: the reader
			// is looking at it.
			const lies = (el: HTMLElement) => (el === keepPlace ? -1 : way(el));
			order.textContent = named
				.filter((el) => el.isConnected && el.style.getPropertyValue('view-transition-name'))
				.sort((a, b) => lies(b) - lies(a))
				.map(
					(el, i) =>
						`::view-transition-group(${el.style.getPropertyValue('view-transition-name')}) { z-index: ${i + 1}; }`
				)
				.join('\n');
			document.head.append(order);
		};
		if (!animate) {
			await update();
			return;
		}
		// Scoped to the results where the browser can: a transition takes
		// every click inside its scope for its length (the hit lands on the
		// scope, and `pointer-events: none` on the pseudo-elements does not
		// pass it on), and over the whole document a second tag picked right
		// after the first was lost.
		// The fallback is `document`'s, not `<html>`'s: only Chromium gives
		// elements a `startViewTransition`, and Safari threw on the root's.
		// A glide that keeps a place runs over the whole document too, a size
		// change as well as "Done": a scoped transition holds its scope at the
		// old height until it ends, so the page could not scroll past the old
		// bottom, and a phone going to one card per row (the list twice as
		// tall) lost the reader's card. Its pictures also lie on the scope,
		// which the scroll that keeps the place moves at once: the card let go
		// of jumped down with the page's end instead of gliding.
		// So does a long list: Chromium's picture of a scope much taller than
		// the window drew stretched for its first frame, and the whole grid
		// jumped down and back (seen from about twice the window's height).
		const scoped =
			!keepPlace &&
			results &&
			'startViewTransition' in results &&
			ownHeight() <= 1.5 * window.innerHeight
				? results
				: null;
		const marked = scoped ?? root;
		marked.dataset.cardTransition = keepPlace === true ? 'size' : '';
		named.forEach(name);
		// Over the whole document the cards' pictures lie above the page, and
		// so above a dialog, menu or toast open on it - the phone's filter
		// panel changes the order and stays open - and glided across it. A
		// named layer's picture is lifted over theirs (`.layer` in app.css):
		// the order of the pictures does not follow the document's.
		// Scoped, the cards stay inside the results and need none of this.
		const layers = scoped
			? []
			: [
					...document.querySelectorAll<HTMLElement>(
						'[data-dialog-overlay], [role="dialog"], [role="listbox"], [role="menu"], [data-sonner-toast]'
					)
				].filter((el) => el.getClientRects().length > 0);
		layers.forEach((el, i) => {
			el.style.setProperty('view-transition-name', `layer-${i}`);
			el.style.setProperty('view-transition-class', 'layer');
		});
		// Over the whole document the new picture is taken once, as the
		// change is in: a tray fold it started would go on under the
		// pictures, and the cards glide to where the fold stood then, a
		// tray's height off. Scoped, the pictures move with the results.
		plateStill = !scoped;
		const transition = scoped
			? (scoped as unknown as Pick<Document, 'startViewTransition'>).startViewTransition(update)
			: document.startViewTransition(update);
		const end = () => {
			if (running?.transition !== transition) {
				return;
			}
			running = undefined;
			plateStill = false;
			delete marked.dataset.cardTransition;
			named.forEach(unname);
			order.remove();
			layers.forEach((el) => {
				el.style.removeProperty('view-transition-name');
				el.style.removeProperty('view-transition-class');
			});
		};
		running = { transition, scope: marked, cards: named, stays: from, end };
		// A transition the browser aborts (its layout check failed while the
		// list changed) rejects `ready` as well as `finished`; the list still
		// updates, only without the glide, so neither is an error.
		transition.ready.catch(() => {});
		await transition.finished.catch(() => {});
		end();
	}

	/**
	 * Ends the glide under way with every card where its picture stands: from
	 * there it goes on to its place by itself, and the next glide takes it up
	 * on that way. Ended by the browser alone, the cards jumped to the end of
	 * the glide, and a tag taken back at once showed its list in between.
	 */
	async function breakOff() {
		if (!running) return;
		const { transition, scope, cards, stays, end } = running;
		const part = (kind: string, el: HTMLElement) =>
			getComputedStyle(
				scope,
				`::view-transition-${kind}(${el.style.getPropertyValue('view-transition-name')})`
			);
		// A scoped glide counts from its scope, the document's from the window.
		const { left, top } = scope === results ? scope.getBoundingClientRect() : { left: 0, top: 0 };
		const stood = cards.flatMap((el) => {
			const { transform, width } = part('group', el);
			// No picture: the glide has not begun, or the card is not in it.
			if (!transform.startsWith('matrix')) return [];
			const { e, f } = new DOMMatrix(transform);
			const opacity = stays.has(el) ? 1 : Number(part('new', el).opacity);
			return [{ el, x: left + e, y: top + f, width: parseFloat(width), opacity }];
		});
		transition.skipTransition();
		end();
		await transition.updateCallbackDone.catch(() => {});
		onTheirWay = stood
			.filter(({ el }) => el.isConnected)
			.map(({ el, x, y, width, opacity }) => {
				const box = el.getBoundingClientRect();
				const transform = `translate(${x - box.left}px, ${y - box.top}px) scale(${width / box.width})`;
				return el.animate(
					[
						{ transform, opacity, transformOrigin: '0 0' },
						{ transform: 'none', opacity: 1, transformOrigin: '0 0' }
					],
					{ duration: 240, easing: 'ease-out' }
				);
			});
	}

	/**
	 * A running view transition takes every click inside its scope: the hit
	 * lands on the scope itself (`pointer-events: none` on the pseudo-elements
	 * does not pass it on), so a size clicked during a size's glide, or a
	 * pill of the tick row tapped right after "Done", did nothing until the
	 * glide had ended. Such a click breaks the glide off and goes on to what
	 * lies under it, once the glide's update has run, so the newer change
	 * comes after the older one.
	 */
	async function takeClick(event: MouseEvent) {
		const scope = running?.scope;
		if (!scope || event.target !== scope) {
			return;
		}
		await breakOff();
		const hit = document.elementFromPoint(event.clientX, event.clientY);
		if (hit && hit !== scope) {
			hit.dispatchEvent(new MouseEvent('click', event));
		}
	}

	function handleSort(value: string) {
		// Select's `value` is a plain string; narrowed back to Sort since
		// sortOptions only ever offers the known values as options.
		if (isSort(value)) {
			setSort(value);
		}
	}

	/**
	 * Follows a URL this page did not write itself: the shell's "Rezepte"
	 * links point back at `/`, the command palette's "all results" adds `?q=`,
	 * and the back button or a shared link restores an earlier filter. `load`
	 * re-runs for all of those, but the filter state lives in this component,
	 * so without reseeding it the grid would keep showing the old filter and
	 * the next `syncUrl()` would put it straight back into the URL.
	 *
	 * `buildListQuery` normalizes what it is handed (see `#lib/recipe/query`),
	 * so comparing it against the string `syncUrl` wrote recognizes the page's
	 * own updates and leaves them alone.
	 */
	let fromPlate = false;
	/** The switch takes that focus once the plate turns. */
	let toScope = false;
	$effect(() => {
		void collectionsPlate;
		if (toScope && document.activeElement === document.body) focusScope();
		toScope = false;
	});
	beforeNavigate(() => {
		const { activeElement } = document;
		fromPlate = !!(plateBox?.contains(activeElement) || tickRow?.contains(activeElement));
	});

	function followUrl({ type }: { type: NavigationType }) {
		const next = askedBy(type, page.url);
		if (!next) return;
		// From here on, not once the list answers: Back and Forward before
		// that would read as no change, and the late list would replace
		// the entry returned to.
		lastQuery = buildListQuery(next);
		// Back drops the focus, and the tools it may have been on fold away
		// with a turn of the scope.
		toScope = next.scope !== scope && fromPlate;
		turnTo(next.scope);
		searchBar?.forget();
		q = next.q;
		tags = next.tags;
		ingredients = next.ingredients;
		have = ticksNamed(next.have);
		maxMinutes = next.maxMinutes;
		favoritesOnly = next.favorites;
		author = next.author;
		sort = next.sort;
		pageNum = next.page;
		// The same page the URL names, so arriving here matches arriving
		// by reload.
		void fetchPage(next.page, false);
	}

	afterNavigate(followUrl);

	onMount(() => {
		void fetchPage(pageNum, false);
		void listAuthors()
			.then((result) => {
				authors = result;
				authorsLoaded = true;
			})
			.catch(() => {
				// Without it the panel simply shows no author section.
			});
		return () => {
			abortController?.abort();
			suggestedTags.abort();
			rowTags.abort();
			clearTimeout(riseTimer);
			clearTimeout(resortTimer);
			cancelAnimationFrame(scrollFrame);
		};
	});
</script>

<svelte:head><title>{m.app_name()}</title></svelte:head>
<svelte:window
	onkeydown={handleKeydown}
	onclick={takeClick}
	onscroll={() => {
		scrolledAt = performance.now();
		readStuck();
	}}
	onresize={readStuck}
/>

<section class={['pt-5 md:pt-8', returning && !showSkeleton && 'opacity-0']}>
	<InstallBanner />
	<PushBanner />
	<UpdateBanner />
	<!-- A running head, as at the top of a cookbook page: the section on the
	     left, a dotted leader like the ones in a table of contents, and on
	     the right how many recipes the list holds and today's date. The
	     count is ResultCount, so it turns into "3 found" under a filter;
	     there is no separate count line under the filters. The section name
	     is hidden from screen readers - it repeats the navigation, and the
	     headline right below says what the page is. -->
	<HeadingLine
		title={listScope === 'collections' ? m.overview_scope_collections() : m.nav_recipes()}
		silent
		class="mb-5 md:mb-7"
	>
		<ResultCount
			count={total}
			filtered={listFor.filtered}
			text={failedEmpty
				? ''
				: listScope === 'collections'
					? listFor.q
						? m.overview_collections_found({ count: collectionTotal })
						: collectionsCount(collectionTotal)
					: undefined}
		/>
		<!-- On a phone the cards-per-row switch takes the date's place: a
		     320px line has no room for both, and the search row below none
		     for a third control. -->
		{#if !failedEmpty}<span aria-hidden="true" class="hidden md:inline">·</span>{/if}
		<time datetime={todayIso} class="hidden md:inline">{formatDay(today)}</time>
	</HeadingLine>

	<h1 class="font-display text-display-sm font-medium md:text-display-lg">
		{m.overview_headline()}
	</h1>

	<div class="mt-4 md:mt-5">
		<!-- The search plate: field, filters, sort and card size as one
		     control, folded by its own measure (OverviewSearch). -->
		<!-- Recipes or collections: the cell between the tools and the card size. -->
		{#snippet scopeSwitch({ compact }: { compact: boolean })}
			<SegmentedControl
				value={scope}
				options={compact ? compactScopeOptions : scopeOptions}
				label={m.overview_scope()}
				track="surface"
				view
				size="sm"
				onchange={switchScope}
				onrepick={retry}
			/>
		{/snippet}
		{#snippet sortSelect(fold: number)}
			<Select
				value={shownOrder}
				options={sortOptions}
				label="{m.overview_sort_label()}: {shownOrderLabel}"
				onchange={handleSort}
				variant={fold >= 1 ? 'icon' : 'tool'}
				class="text-text"
			>
				{#snippet icon()}
					<ArrowDownWideNarrow class="size-4 shrink-0" aria-hidden="true" />
				{/snippet}
			</Select>
		{/snippet}
		<div
			bind:this={plateBox}
			onfocuscapture={(event) => typingRoom.lift(event.target)}
			onfocusout={(event) => {
				// A card's `reserve` stays either way.
				if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
				typingRoom.leave(event.currentTarget.querySelector('search') ?? event.currentTarget);
			}}
		>
			<OverviewSearch
				bind:fold={plateFold}
				fieldOnly={collectionsPlate}
				scope={scopeSwitch}
				attached={showTicks && !!focus}
				still={plateStill}
				slot={showTicks && !focus ? tickSlot : undefined}
				deck={plateFold >= 3
					? filterCount > (bandPerson ? 1 : 0) || changedSortLabel
						? phoneDeck
						: undefined
					: rowOptions.length > 0 ||
						  filterCount > tags.length ||
						  (plateFold >= 1 && changedSortLabel)
						? tagDeck
						: undefined}
			>
				{#snippet field({ listClass, onlift })}
					<SearchBar
						bind:this={searchBar}
						bind:value={q}
						onsearch={handleSearch}
						suggest={!collectionsPlate}
						label={collectionsPlate ? m.overview_collections_search() : undefined}
						tags={tagOptions}
						active={tags}
						ontoggle={toggleTag}
						ingredients={collectionsPlate ? [] : ingredients}
						{have}
						onaddingredient={addIngredient}
						onremoveingredient={removeIngredient}
						{listClass}
						{onlift}
					/>
				{/snippet}
				{#snippet tools({ fold })}
					<FilterPanel
						bind:open={filterOpen}
						{...panelProps}
						iconOnly={fold >= 2}
						sortInPanel={fold >= 3}
					/>
					{#if fold < 3}{@render sortSelect(fold)}{/if}
				{/snippet}
				{#snippet measure({ fold })}
					<FilterPanel {...panelProps} id={null} iconOnly={fold >= 2} sortInPanel={fold >= 3} />
					{#if fold < 3}{@render sortSelect(fold)}{/if}
				{/snippet}
				{#snippet size()}
					{#if phone.current}
						<CardSizeControl
							value={cardSize.phone}
							options={columnOptions}
							label={m.overview_columns()}
							onchange={(columns) => glide(() => setPhoneColumns(columns), true)}
						/>
					{:else}
						<CardSizeControl
							value={cardSize.desktop}
							options={sizeOptions}
							label={m.overview_card_size()}
							onchange={(size) => glide(() => setCardSize(size), true)}
						/>
					{/if}
				{/snippet}
			</OverviewSearch>
		</div>
		<!-- What narrows the grid stays in view, in the plate's tray. With
		     room for the sort's label: the panel's choices, a hairline, then
		     the tags on offer. Once the sort folds into the panel: only what
		     is on, the tags too, resting on two lines (ActiveFilters). -->
		{#snippet panelFilters()}
			<span class="flex items-center">
				<ActiveFilters
					{...filterProps}
					sortLabel={plateFold >= 1 ? changedSortLabel : ''}
					{defaultSortLabel}
					onsortreset={resetSort}
					class="flex gap-2"
					focusfallback={focusFilters}
				/>
				{#if rowOptions.length > 0}
					<span aria-hidden="true" class="ml-2 h-6 w-px shrink-0 bg-border"></span>
				{/if}
			</span>
		{/snippet}
		{#snippet tagDeck()}
			<div class="flex">
				<TagFilter
					tags={rowOptions}
					active={tags}
					ontoggle={toggleTag}
					leading={filterCount > tags.length || (plateFold >= 1 && changedSortLabel)
						? panelFilters
						: undefined}
				/>
			</div>
		{/snippet}
		{#snippet phoneDeck()}
			<!-- The author band says who, and drops them with its ×. -->
			<ActiveFilters
				{...filterProps}
				author={bandPerson ? '' : author}
				sortLabel={changedSortLabel}
				{defaultSortLabel}
				onsortreset={resetSort}
				{tags}
				ontagremove={toggleTag}
				onreset={clearFilters}
				collapsible
				focusfallback={focusFilters}
			/>
		{/snippet}
	</div>

	{#snippet tickRowOf()}
		<TickRow
			row={row ?? []}
			ticked={have}
			{focus}
			ontoggle={toggleTick}
			onclear={clearTicks}
			ondone={() => focusCard(null, true)}
			onhover={(item) => (hovered = item?.key ?? null)}
		/>
	{/snippet}
	<!-- At rest the tick row is the plate's slot: what the pantry search
	     brings up, under the search that brought it. -->
	{#snippet tickSlot()}
		<div bind:this={tickRow} data-tick-row>{@render tickRowOf()}</div>
	{/snippet}
	<p aria-live="polite" class="sr-only">{announcement}</p>
	<!-- Focused on a card, the tick row is the plate's foot: it hangs from
	     the plate's squared bottom, its top border over the plate's, and
	     sticks to the top while the cards scroll, keeping that border as
	     its edge. Stuck, it casts the card shadow over the cards. -->
	{#if showTicks && focus}
		<div
			bind:this={tickRow}
			data-tick-row
			out:leaveRow={stuck}
			class="sticky top-0 z-20 -mt-px inert:mt-0 inert:h-0"
		>
			<div
				class="rounded-b-3xl border border-border bg-background px-3 py-2.5 transition-shadow duration-200 ease-glide motion-reduce:transition-none {stuck
					? 'shadow-card'
					: ''}"
			>
				{@render tickRowOf()}
			</div>
		</div>
	{/if}

	<!-- While the layout is frozen the page keeps the held card in place
	     itself (`focusCard`, the hold effect, the re-sort's glide), so no
	     card may anchor Chromium's scroll anchoring: it would make up for
	     the row's new height a second time, and answer a missing line
	     rewrapping inside a frozen card by scrolling the page. -->
	<div
		bind:this={results}
		data-results
		data-arrival={arrival || undefined}
		style:min-height={reserve || typingRoom.height
			? `${Math.max(reserve, typingRoom.height)}px`
			: undefined}
		style:overflow-anchor={frozen || placing ? 'none' : undefined}
		class="mt-7 md:mt-9"
	>
		{#snippet retryButton()}
			<Button
				variant="secondary"
				class="pointer-coarse:h-11"
				busy={loading}
				onclick={() => {
					if (loading) return;
					// The list or the skeleton takes the button's place.
					focusScope();
					retry();
				}}
			>
				{m.error_retry()}
			</Button>
		{/snippet}
		{#if loadError && !failedEmpty && !showSkeleton}
			<!-- Over the cards of the query before, which stay readable. -->
			<Notice
				icon={CircleAlert}
				alert
				role="alert"
				title={loadError}
				text={m.overview_load_error_text()}
				actions={retryButton}
				class="mb-6"
			/>
		{/if}
		<!-- Both scopes' lists lie in one cell while one dissolves into the
		     other, the leaving one inert and as it was. -->
		<div class="isolate grid">
			{#key layer}
				<div data-layer transition:turn class="col-start-1 row-start-1 min-w-0">
					{#if bandPerson && listScope === 'recipes'}
						<AuthorBand
							person={bandPerson}
							self={bandPerson.id === session.user?.id}
							countShown={bandPerson.count !== total}
							onclear={collectionsScope
								? undefined
								: () => {
										// The × goes with the band, and the focus with it to "Filters",
										// for a tap too: left on <body>, a screen reader's next swipe
										// started over at the top of the page.
										setAuthor('');
										focusFilters({ preventScroll: true });
									}}
						/>
					{/if}
					{#snippet more(can: boolean)}
						<!-- The button's row stays once more were loaded, empty after the
			     last page: taking it away would shorten the page by its height
			     just as the last cards arrive, and a reader at the bottom would
			     see the browser pull the whole list down by that much. -->
						{#if can || pageNum > 1}
							<div class="mt-8 flex h-10 justify-center">
								{#if can}
									<!-- Also disabled while a filter fetch is in flight: "Load more"
						     would abort it and append the new filter's page N+1 to the
						     items the old filter left behind. -->
									<Button variant="secondary" onclick={loadMore} disabled={loading || loadingMore}>
										{m.overview_load_more()}
									</Button>
								{/if}
							</div>
						{/if}
					{/snippet}
					{#if failedEmpty && !showSkeleton}
						<div role="alert">
							<EmptyState title={loadError} text={m.overview_load_error_text()}>
								{@render retryButton()}
							</EmptyState>
						</div>
					{:else if listScope === 'collections' && !showSkeleton}
						{#if collections.length > 0}
							<RecipeGrid>
								{#each collections as collection, i (collection.id)}
									<CollectionCard {collection} rise={i >= appendedFrom ? i - appendedFrom : null} />
								{/each}
							</RecipeGrid>
							{@render more(!collectionsDone)}
						{:else if !loading && collectionsDone && !listFor.q}
							<NoteEmptyState
								art={collectionArt}
								title={m.overview_collections_none_title()}
								steps={[
									[
										m.overview_collections_none_step_create(),
										m.overview_collections_none_step_create_hint()
									],
									[
										m.overview_collections_none_step_add(),
										m.overview_collections_none_step_add_hint()
									],
									[
										m.overview_collections_none_step_picture(),
										m.overview_collections_none_step_picture_hint()
									]
								]}
							>
								<AddFirstButton href={newCollectionHref}
									>{m.overview_collections_create()}</AddFirstButton
								>
							</NoteEmptyState>
						{:else if !loading && collectionsDone}
							{#snippet shelf()}
								<CollectionCover
									collectionId=""
									picture={null}
									class="h-24 w-40 rounded-3xl pb-2! *:h-[82%] md:h-36 md:w-56 md:pb-3!"
								/>
							{/snippet}
							<EmptyState
								art={shelf}
								title={m.overview_collections_empty({ query: listFor.q })}
								text={m.overview_collections_empty_text()}
							>
								<Button
									variant="secondary"
									class="pointer-coarse:h-11"
									onclick={() => refocus(() => handleSearch(''))}
								>
									{m.overview_clear_search()}
								</Button>
								<Button
									variant="primary"
									class="pointer-coarse:h-11"
									onclick={() => searchIn('recipes')}
								>
									{m.overview_collections_search_recipes()}
								</Button>
							</EmptyState>
						{/if}
					{:else if showSkeleton}
						{#if !collectionsScope && ingredients.length > 0 && serverSort(sort, searching) === 'updated'}
							<!-- The line of the heading an ingredient search's best matches
						     come under: without it they landed that much lower. -->
							<p aria-hidden="true" class="mb-2.5 font-display text-body-lg md:mb-3">&nbsp;</p>
						{/if}
						<RecipeGrid>
							{#each Array.from({ length: 8 }, (_, i) => i) as i (i)}
								<!-- `desk:`, like the card it stands in for (see RecipeGrid). -->
								<div
									data-skeletons
									class="rounded-3xl bg-surface p-1.5 shadow-card desk:rounded-4xl desk:p-2"
								>
									<Skeleton class="aspect-[4/3] rounded-xl desk:rounded-2xl" />
									<div class="space-y-2 px-2.5 pt-2.5 pb-4">
										<Skeleton class="h-3.5 w-3/4 rounded-sm" />
										<Skeleton class="h-2.5 w-1/2 rounded-sm" />
									</div>
								</div>
							{/each}
						</RecipeGrid>
					{:else if isEmpty}
						<NoteEmptyState
							art={firstRecipeArt}
							title={m.overview_empty_title()}
							steps={[
								[m.overview_empty_step_write(), m.overview_empty_step_write_hint()],
								[m.overview_empty_step_import(), m.overview_empty_step_import_hint()],
								[m.overview_empty_step_cook(), m.overview_empty_step_cook_hint()]
							]}
						>
							<Button
								variant="secondary"
								size="lg"
								onclick={() => openImport()}
								class="h-12! whitespace-nowrap max-md:px-3"
							>
								{m.overview_import()}
							</Button>
							<AddFirstButton href={resolve('/recipes/new')}
								>{m.overview_new_recipe()}</AddFirstButton
							>
						</NoteEmptyState>
					{:else if isNoResults}
						<!-- Only a typed term gets quoted back. Tags, time and favorites
			     narrow the list just as well, but naming them in the same
			     sentence would quote something nobody typed - and with none of
			     them typed at all, the sentence used to close around an empty
			     pair of quotation marks. Which tags are on is legible anyway:
			     their chips sit above the grid with the active ones marked. -->
						{#if listFor.ingredients.length > 0}
							<!-- Chips are picked from the recipes there are, so mostly a filter
				     or the text empties the grid: resetting those leads and the
				     chips stay, dropping the chips comes second. A chip that
				     matches nothing (a hand-written link) leaves only the second. -->
							{@const narrowed = listFor.filters > 0 || listFor.q !== ''}
							{@const names = listFor.ingredients.join(', ')}
							<!-- With no filter on, only the text narrows: the button says so. Each
				     way out leaves the focus in the field, not on the page, and is a
				     44px target on a touch screen. -->
							<EmptyState
								title={m.overview_no_results_title()}
								text={listFor.q
									? m.empty_pantry_text({ names, query: listFor.q })
									: listFor.filters > 0
										? m.empty_pantry({ names })
										: m.empty_pantry_none({ names })}
							>
								{#if narrowed}
									<Button
										variant="primary"
										class="pointer-coarse:h-11"
										onclick={() => refocus(resetFilters)}
									>
										{listFor.filters > 0 ? m.overview_reset_filters() : m.overview_clear_search()}
									</Button>
								{/if}
								<Button
									variant={narrowed ? 'secondary' : 'primary'}
									class="pointer-coarse:h-11"
									onclick={() => refocus(() => setIngredients([]))}
								>
									{m.empty_remove_ingredients()}
								</Button>
							</EmptyState>
						{:else}
							<EmptyState
								title={m.overview_no_results_title()}
								text={listFor.q
									? m.overview_no_results_text({ query: listFor.q })
									: m.overview_no_results_filtered()}
							>
								<Button
									variant="secondary"
									class="pointer-coarse:h-11"
									onclick={() => refocus(resetFilters)}
								>
									{listFor.filters > 0 ? m.overview_reset_filters() : m.overview_clear_search()}
								</Button>
								{#if listFor.q}
									<!-- The mirror of the collections' "Search recipes". -->
									<Button
										variant="secondary"
										class="pointer-coarse:h-11"
										onclick={() => searchIn('collections')}
									>
										{m.overview_no_results_search_collections()}
									</Button>
								{/if}
								<!-- Carrying the term over is a route param the editor reads, not
				     an API call, so this opens the editor with the search term
				     already in the title. Without a term there is nothing to
				     carry and the same button is simply the plain way on to a
				     new recipe - an empty result is still a reason to write one,
				     which is why it stays rather than disappearing. -->
								<Button
									variant="accent"
									class="pointer-coarse:h-11"
									href={listFor.q
										? resolve(`recipes/new?title=${encodeURIComponent(listFor.q)}`)
										: resolve('/recipes/new')}
								>
									{listFor.q ? m.overview_create_from_search() : m.overview_new_recipe()}
								</Button>
							</EmptyState>
						{/if}
					{:else}
						{#snippet card(recipe: RecipeCardData, at: number)}
							<RecipeCard
								{recipe}
								motif={motifs.get(recipe.id)}
								rise={at >= appendedFrom ? at - appendedFrom : null}
								ticked={have}
								focused={recipe.id === focusedId}
								onfocuspantry={() => focusCard(recipe.id === focusedId ? null : recipe.id)}
								highlightKey={hovered}
							/>
						{/snippet}
						{#if groups}
							{#each groups as group (group.key)}
								<!-- A section's title is quiet, in the running head's italic: it
					     orders the hits without outweighing the h1 or the cards'
					     titles. In the text color, not the accent, which the text
					     cards' titles already wear and which misses AA on the page's
					     background at this size. The count is all of the section's
					     hits, not just the ones loaded. -->
								<section aria-labelledby="section-{group.key}" class="mt-8 first:mt-0 md:mt-10">
									<h2
										id="section-{group.key}"
										class="mb-2.5 flex flex-wrap items-baseline gap-x-2 font-display text-body-lg font-medium italic md:mb-3"
									>
										<span>{group.label}</span>
										<span
											class="font-sans text-caption font-medium text-text-muted not-italic tabular-nums"
											>· {group.count === 1
												? m.overview_section_count_one()
												: m.overview_section_count({ count: group.count })}</span
										>
									</h2>
									<RecipeGrid {frozen}>
										{#each group.cards as { recipe, at } (recipe.id)}
											{@render card(recipe, at)}
										{/each}
									</RecipeGrid>
								</section>
							{/each}
						{:else}
							<RecipeGrid {frozen}>
								{#each items as recipe, i (recipe.id)}
									{@render card(recipe, i)}
								{/each}
							</RecipeGrid>
						{/if}
						{@render more(canLoadMore)}
					{/if}
				</div>
			{/key}
		</div>
	</div>
</section>
