<script lang="ts">
	import { Dialog } from 'bits-ui';
	import { tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import { ApiError, refusedWith } from '#lib/api/client.js';
	import {
		addCollectionRecipe,
		createCollection,
		deleteCollection,
		getCollection,
		listCollections,
		removeCollectionRecipe,
		type Collection,
		type CollectionCard
	} from '#lib/api/collections.js';
	import CollectionCover from '#lib/components/collections/CollectionCover.svelte';
	import CollectionLock from '#lib/components/collections/CollectionLock.svelte';
	import AddRow from '#lib/components/ui/AddRow.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import CheckRow from '#lib/components/ui/CheckRow.svelte';
	import DialogActions from '#lib/components/ui/DialogActions.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import LoadFailure from '#lib/components/ui/LoadFailure.svelte';
	import ResponsiveDialog from '#lib/components/ui/ResponsiveDialog.svelte';
	import Skeleton from '#lib/components/ui/Skeleton.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { recipesCount } from '#lib/recipe/format.js';
	import { tickedFirst, untouched } from '#lib/collections/draft.js';
	import { failureHint } from '#lib/recipe/access.js';
	import { allPages } from '#lib/recipe/paging.js';
	import { listFade } from '#lib/ui/list-fade.js';
	import { narrow } from '#lib/ui/narrow.js';
	import { dismissErrors, shortTitle } from '#lib/ui/toast.js';
	import { undoable } from '#lib/ui/undo.js';
	import { rules } from '#lib/validation/fields.js';

	/**
	 * "Add to collection": the collections the reader may edit, each a ticked
	 * or empty row; a tick puts the recipe in or takes it out at once, with
	 * Undo on the toast. A sheet on the phone, a dialog from `md`. "New
	 * collection …" is pinned under the list and makes one with the recipe in
	 * it. Which collections the reader may edit is the service's `canEdit`.
	 */
	let {
		open = $bindable(false),
		recipe,
		onchange
	}: {
		open?: boolean;
		recipe: { id: string; title: string };
		/** After the writes in a row on a collection are answered, so the page reloads the recipe. */
		onchange: () => void;
	} = $props();

	/** More than this many collections and a search field leads the list. */
	const SEARCHABLE = 8;
	/** The list's largest page. */
	const PAGE = 100;
	const uid = $props.id();

	let offered = $state<CollectionCard[] | null>(null);
	/** Why the list did not load; null when it did. */
	let failure = $state.raw<unknown>(null);
	const failed = $derived(failure !== null);
	let loading = $state(false);
	/** The instance has none at all, not only none the reader may edit. */
	let none = $state(false);
	const ticked = new SvelteSet<string>();
	let query = $state('');
	let creating = $state(false);
	let newTitle = $state('');
	let saving = $state(false);
	let frame = $state<HTMLElement>();
	let foot = $state<HTMLElement>();
	const searchable = $derived((offered?.length ?? 0) > SEARCHABLE);

	const hits = $derived.by(() => {
		const needle = query.trim().toLocaleLowerCase();
		const all = offered ?? [];
		return needle ? all.filter((c) => c.title.toLocaleLowerCase().includes(needle)) : all;
	});

	/** Rows show, or the skeletons in their place. */
	const rows = $derived((loading && !failed) || hits.length > 0);

	// ponytail: every page of the list, filtered here by `canEdit`, since the
	// service has no "editable by me" filter; a few hundred collections at most.
	// The ticks come from the same answer's members, so a page that stood
	// while someone else changed them still shows what the service holds.
	let loads = 0;
	async function load() {
		// Undo may ask once the page is gone, and `recipe` with it (`write`).
		const id = (recipe as typeof recipe | undefined)?.id;
		if (!id) return;
		const run = ++loads;
		failure = null;
		loading = true;
		try {
			const items = await allPages((page) => listCollections({ page, limit: PAGE, members: true }));
			if (run !== loads || !open) return;
			const editable = items.filter((c) => c.canEdit);
			const holds = (c: CollectionCard) => !!c.recipeIds?.includes(id);
			// The ones that hold the recipe lead, sorted once per opening: a tick
			// moves no row.
			offered = tickedFirst(editable.filter(holds), editable);
			none = items.length === 0;
			loading = false;
			ticked.clear();
			for (const c of editable) if (holds(c)) ticked.add(c.id);
			await tick();
			focusList();
		} catch (error) {
			if (run !== loads) return;
			failure = error;
			loading = false;
		}
	}

	/** On the computer the frame holds the focus until the list is there, then
	 * the search or the first row. On a phone it stays: a field raises the keyboard. */
	function focusList() {
		if (narrow.current || document.activeElement !== frame) return;
		(document.getElementById(`${uid}-search`) ?? box('ul'))?.focus();
	}
	const box = (within: string) =>
		frame?.querySelector<HTMLElement>(`${within} [role="checkbox"]`) ?? null;

	// Each opening starts fresh: the memberships as the service holds them,
	// no search, no half-typed title.
	// Only `open` starts it: the recipe reloaded after a tick must not.
	$effect(() => {
		if (!open) return;
		untrack(() => {
			query = '';
			creating = false;
			newTitle = '';
			offered = null;
			void load();
		});
	});

	/** From the new title back to the list, on "New collection …". */
	async function backToList() {
		creating = false;
		newTitle = '';
		await tick();
		foot?.querySelector('button')?.focus();
	}

	/** Escape leaves the new title first; the next one closes. */
	function escape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !creating) return;
		event.preventDefault();
		event.stopPropagation();
		if (!saving) void backToList();
	}

	/** Why a write was refused, in words of the app's. */
	function refusal(error: unknown, name: string): string {
		const title = shortTitle(name);
		if (refusedWith(error, 'locked')) return m.recipe_collections_error_locked({ title });
		if (error instanceof ApiError && error.status === 404)
			return m.recipe_collections_error_gone({ title });
		if (refusedWith(error, 'too_many')) return m.recipe_collections_error_full({ title });
		return m.recipe_collections_error({ title });
	}

	const sayRefused = (error: unknown, title: string) =>
		toast.error(refusal(error, title), { description: failureHint(error) });

	// Per collection and recipe: the latest click, and the writes in a row,
	// so the service sees them in the order they were made. A write a newer
	// click overtook before it was sent is dropped; only the newest answers.
	// `held` is what the service holds; `at` the place the recipe was last
	// taken out of, for what puts it back.
	const writes: Record<
		string,
		{ seq: number; queue: Promise<unknown>; held: boolean; at?: number }
	> = {};

	/**
	 * Puts `recipeId` into `c` or takes it out; the box moves at once, and on
	 * the answer to what the service holds: back on a refusal, and past a
	 * list that was loaded before the write landed. The id is fixed when the
	 * write starts: SvelteKit keeps this page for the next recipe, and Undo
	 * may come after that, or after the page is gone, and `recipe` with it.
	 * `undo` marks an Undo, with the place it puts the recipe back to. Answers
	 * whether the write went through; false also for one a newer click overtook.
	 */
	async function write(
		c: Pick<CollectionCard, 'id' | 'title'>,
		into: boolean,
		recipeId = recipe.id,
		undo?: { at?: number }
	): Promise<boolean> {
		dismissErrors();
		const shown = () => (recipe as typeof recipe | undefined)?.id === recipeId;
		// The row on screen: an Undo may come after the list was loaded anew.
		const row = () => offered?.find((o) => o.id === c.id);
		const key = `${c.id}/${recipeId}`;
		const line = (writes[key] ??= {
			seq: 0,
			queue: Promise.resolve(),
			held: shown() ? ticked.has(c.id) : !into
		});
		const seq = ++line.seq;
		if (undo) line.at = undo.at;
		const at = shown() ? row()?.recipeIds?.indexOf(recipeId) : undefined;
		if (!into && at !== undefined && at >= 0) line.at = at;
		const apply = (on: boolean) => {
			if (!shown() || on === ticked.has(c.id)) return;
			if (on) ticked.add(c.id);
			else ticked.delete(c.id);
			const card = row();
			if (!card) return;
			card.recipeCount += on ? 1 : -1;
			const others = (card.recipeIds ?? []).filter((id) => id !== recipeId);
			card.recipeIds = on ? others.toSpliced(line.at ?? others.length, 0, recipeId) : others;
		};
		apply(into);
		const sent = line.queue.then(async () => {
			if (line.seq !== seq) return;
			if (into) await addCollectionRecipe(c.id, recipeId, line.at);
			else await removeCollectionRecipe(c.id, recipeId);
			line.held = into;
		});
		line.queue = sent.catch(() => {});
		const refused = await sent.then(
			() => null,
			(error: unknown) => ({ error })
		);
		if (line.seq !== seq) return false;
		delete writes[key];
		// A list still loading may have been read before this write.
		if (open && loading) void load();
		else apply(line.held);
		onchange();
		if (refused) sayRefused(refused.error, c.title);
		else if (!undo) announce(c, into, recipeId, line.at);
		return !refused;
	}

	function announce(
		c: Pick<CollectionCard, 'id' | 'title'>,
		into: boolean,
		recipeId: string,
		at?: number
	) {
		toast.success(
			into
				? m.recipe_collections_added({ title: shortTitle(c.title) })
				: m.recipe_collections_removed({ title: shortTitle(c.title) }),
			undoable(() => void write(c, !into, recipeId, { at }))
		);
	}

	/**
	 * Undo of "New collection …": the collection goes again, unless someone
	 * worked on it by now (`untouched`); then only this recipe comes out.
	 * ponytail: a change between the look and the delete goes with it; a delete
	 * the service refuses once the collection changed closes the gap.
	 */
	async function uncreate(c: Collection, recipeId: string) {
		dismissErrors();
		// A tick still on its way goes first.
		await writes[`${c.id}/${recipeId}`]?.queue;
		try {
			const now = await getCollection(c.id);
			if (!untouched(c, now)) {
				const row = offered?.find((o) => o.id === c.id);
				if (row) Object.assign(row, now, { recipeIds: now.recipes.map((r) => r.id) });
				// A list still loading may have been read before the others' change.
				if (open && loading) void load();
				if (await write(now, false, recipeId, {}))
					toast(m.recipe_collections_kept({ title: shortTitle(now.title, 24) }));
				return;
			}
			await deleteCollection(c.id);
		} catch (error) {
			// Deleted elsewhere meanwhile is what was asked for.
			if (!(error instanceof ApiError && error.status === 404)) {
				sayRefused(error, c.title);
				return;
			}
		}
		offered = offered?.filter((o) => o.id !== c.id) ?? null;
		ticked.delete(c.id);
		// Or before the collection went: it would bring the row back.
		if (open && loading) void load();
		onchange();
	}

	async function create(event: SubmitEvent) {
		event.preventDefault();
		const title = newTitle.trim();
		if (!title || saving) return;
		dismissErrors();
		saving = true;
		const recipeId = recipe.id;
		try {
			const made = await createCollection({ title, description: '', recipeIds: [recipeId] });
			onchange();
			toast.success(
				m.recipe_collections_created({ title: shortTitle(made.title, 24) }),
				undoable(() => void uncreate(made, recipeId))
			);
			creating = false;
			newTitle = '';
			query = '';
			// Not loaded yet, or it failed: read again, the new one is in it.
			ticked.add(made.id);
			// A list that arrived meanwhile may hold it already.
			const others = (offered ?? []).filter((c) => c.id !== made.id);
			offered = [{ ...made, preview: [], recipeIds: [recipeId] }, ...others];
			if (loading || failed) await load();
			await tick();
			// The form went with its button: on to the new row.
			box(`[data-collection="${made.id}"]`)?.focus();
		} catch (error) {
			toast.error(m.recipe_collections_new_error(), { description: failureHint(error) });
		} finally {
			saving = false;
		}
	}
</script>

<ResponsiveDialog
	bind:open
	top
	onOpenAutoFocus={(event) => {
		if (narrow.current) return;
		event.preventDefault();
		frame?.focus();
		focusList();
	}}
>
	<!-- Phone: capped well below the recipe's 64px top bar, with a clear band
	     of the dimmed page between them; desktop: the dialog's own cap. -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		bind:this={frame}
		tabindex="-1"
		onkeydown={escape}
		class={[
			'flex min-h-0 flex-col outline-none',
			narrow.current
				? [
						// Always that high while searching, so neither the sheet nor the field moves.
						searchable ? 'h-[calc(100dvh-9rem)]' : 'max-h-[calc(100dvh-9rem)] flex-1',
						'px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]'
					]
				: 'max-h-[min(40rem,calc(100dvh-8vh-3rem))]'
		]}
	>
		<Dialog.Title class="shrink-0 font-display text-heading font-medium">
			{m.recipe_collections_add()}
		</Dialog.Title>
		<Dialog.Description class="mt-1 shrink-0 truncate text-caption text-text-muted">
			{recipe.title}
		</Dialog.Description>

		{#if searchable}
			<div class="mt-4 shrink-0">
				<Input
					id="{uid}-search"
					enterkeyhint="search"
					label={m.recipe_collections_search()}
					placeholder={m.recipe_collections_search_placeholder()}
					clear={m.overview_clear_search()}
					autocomplete="off"
					bind:value={query}
				/>
			</div>
		{/if}

		<div
			data-sheet-body
			class={[
				'-mx-2 mt-3 min-h-0 overflow-y-auto overscroll-contain',
				// One height while searching, so the dialog keeps its size.
				searchable ? [listFade, 'flex-1 md:flex-initial md:basis-112'] : 'flex-1',
				!searchable && !rows && 'pb-2'
			]}
		>
			<div role="status" class="px-2 text-body-sm text-text-muted *:[p]:py-1">
				{#if failed}
					<!-- The button goes with the press: the frame takes the focus on. -->
					<LoadFailure
						title={m.recipe_collections_load_error()}
						error={failure}
						onretry={() => {
							frame?.focus();
							void load();
						}}
					/>
				{:else if loading}
					<span class="sr-only">{m.common_loading()}</span>
					<div class="space-y-2" aria-hidden="true">
						<Skeleton class="h-14 rounded-md" />
						<Skeleton class="h-14 rounded-md" />
					</div>
				{:else if offered?.length === 0}
					<p>{none ? m.recipe_collections_none() : m.recipe_collections_none_editable()}</p>
				{:else if query.trim() && hits.length === 0}
					<p>{m.recipe_collections_no_hit({ query: query.trim() })}</p>
				{/if}
			</div>
			<ul>
				{#each hits as c (c.id)}
					<li data-collection={c.id}>
						<CheckRow
							checked={ticked.has(c.id)}
							label={c.title}
							onchange={(next) => void write(c, next)}
						>
							{#snippet media()}
								<CollectionCover
									collectionId={c.id}
									picture={c.picture}
									class="size-10 rounded-md"
								/>
							{/snippet}
							{#snippet labelEnd()}
								{#if c.locked}<CollectionLock class="text-text-muted" />{/if}
							{/snippet}
							{#snippet sub()}{recipesCount(c.recipeCount)}{/snippet}
						</CheckRow>
					</li>
				{/each}
			</ul>
		</div>

		<div bind:this={foot} class="mt-2 shrink-0 border-t border-border pt-3">
			{#if creating}
				<form onsubmit={create}>
					<Input
						id="{uid}-new"
						label={m.recipe_collections_new_label()}
						placeholder={m.recipe_collections_new_placeholder()}
						autocomplete="off"
						rule={rules.collection.title}
						autofocus
						bind:value={newTitle}
					/>
					<DialogActions class="mt-4">
						<Button variant="cancel" disabled={saving} onclick={backToList}
							>{m.common_cancel()}</Button
						>
						<Button type="submit" busy={saving} disabled={!newTitle.trim()}>
							{m.recipe_collections_new_create()}
						</Button>
					</DialogActions>
				</form>
			{:else}
				<!-- On the computer "Close" beside it, as the app's dialogs end.
				     Nothing to confirm: each tick saved. -->
				<div class="flex items-center gap-3">
					<AddRow
						label={m.recipe_collections_new()}
						indent={rows || !!offered?.length}
						class="-ml-2"
						onclick={() => {
							// A search without a hit was for one that is not there yet.
							if (hits.length === 0) newTitle = query.trim();
							creating = true;
						}}
					/>
					{#if !narrow.current}
						<Button variant="cancel" onclick={() => (open = false)}>{m.common_close()}</Button>
					{/if}
				</div>
				{#if narrow.current}
					<Button class="mt-3 w-full" onclick={() => (open = false)}
						>{m.recipe_collections_done()}</Button
					>
				{/if}
			{/if}
		</div>
	</div>
</ResponsiveDialog>
