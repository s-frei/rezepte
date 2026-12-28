<script lang="ts">
	import { closingFailure, importFailure } from '#lib/settings/import-failure.js';
	import { onDestroy } from 'svelte';
	import { resolve } from '$app/paths';
	import { SvelteMap } from 'svelte/reactivity';
	import type { RecipeCard } from '#lib/api/recipes.js';
	import { listCollections } from '#lib/api/collections.js';
	import { importZip, type Unlinked } from '#lib/api/transfer.js';
	import { allPages } from '#lib/recipe/paging.js';
	import {
		linkedFirst,
		packClosing,
		packFolder,
		readCollections,
		readExport,
		readPicture,
		twinsOf,
		type ImportCollection,
		type ImportRow
	} from '#lib/transfer/zip.js';
	import { broughtBy, fileMark, remember } from '#lib/transfer/brought.js';
	import { linkedBy, tick, tickEach, type Ticks } from '#lib/transfer/linked.js';
	import {
		comesAlong,
		didText,
		nothingNew,
		type CollectionOutcome,
		type TransferCollection,
		type WrittenCollection
	} from '#lib/transfer/collections.js';
	import Check from '@lucide/svelte/icons/check';
	import Button from '#lib/components/ui/Button.svelte';
	import ConfirmDialog from '#lib/components/ui/ConfirmDialog.svelte';
	import FieldBubble from '#lib/components/ui/FieldBubble.svelte';
	import Skeleton from '#lib/components/ui/Skeleton.svelte';
	import RecipeNames from '#lib/components/recipe/RecipeNames.svelte';
	import { slipGutter } from './TransferList.svelte';
	import HereStamp from './HereStamp.svelte';
	import TransferRow from './TransferRow.svelte';
	import TransferSlip from './TransferSlip.svelte';
	import TransferFoot from './TransferFoot.svelte';
	import TransferCollections from './TransferCollections.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { firstRows } from '#lib/ui/first-rows.svelte.js';
	import { leaveGuard, proceed, type Blocked } from '#lib/ui/leave-guard.js';
	import { collectionsCount } from '#lib/collections/counts.js';
	import { recipesCount } from '#lib/recipe/format.js';

	/** The recipes already here, to mark a title that would arrive twice. */
	let {
		existing,
		ready
	}: {
		existing: RecipeCard[];
		/** False until `existing` holds every recipe; the card waits till then. */
		ready: boolean;
	} = $props();

	type RowState =
		| { kind: 'idle' }
		| { kind: 'waiting' }
		| { kind: 'uploading'; percent: number }
		| { kind: 'processing' }
		| { kind: 'done'; slug: string; unlinked: string[] }
		| { kind: 'failed'; message: string };

	let fileName = $state('');
	let fileError = $state('');
	/** The file, for `remember`. */
	let mark = '';
	/** The opened zip; past each recipe.json and the pictures the rows show, unread until import. */
	let bytes = $state.raw(new Uint8Array());
	let rows = $state.raw<ImportRow[]>([]);
	let thumbs = $state.raw(new Map<string, string>());
	let ticked = $state.raw<Ticks>(new Map());
	// A folder or slug can be any word, `constructor` too: Maps, whose lookups
	// know no built-in names.
	const status = new SvelteMap<string, RowState>();
	let running = $state(false);
	/** A chosen file is being read; the slip still shows the one before. */
	let opening = $state(false);
	const locked = $derived(running || opening);
	let input = $state<HTMLInputElement>();
	/** The collections the archive's collections.json names. */
	let collections = $state.raw<ImportCollection[]>([]);
	/** Why collections.json cannot be read as a whole. */
	let collectionsError = $state<ImportRow['error']>(null);
	/** Their pictures in the archive, by slug. */
	let pictures = $state.raw(new Map<string, string>());
	/** Each collection here as the file was opened, with its recipe ids, by
	 * slug; null when they did not load. */
	let stored = $state.raw<Map<string, { id: string; held: Set<string> }> | null>(null);
	/** The collections ticked or unticked by hand, by slug (`comesAlong`). */
	let take = $state<Record<string, boolean>>({});
	const outcomes = new SvelteMap<string, CollectionOutcome>();
	/** The collections this card wrote from this file, by slug. */
	const written = new SvelteMap<string, WrittenCollection>();
	/** What a screen reader hears: each row's state change, never its percent. */
	let announcement = $state('');

	/** Aborted once the page is left: it takes the request that is out along, and ends the run. */
	const left = new AbortController();
	onDestroy(() => {
		left.abort();
		revokeUrls();
	});

	function revokeUrls() {
		for (const url of [...thumbs.values(), ...pictures.values()]) URL.revokeObjectURL(url);
	}
	const jpegUrl = (jpeg: Uint8Array) =>
		URL.createObjectURL(new Blob([jpeg as BlobPart], { type: 'image/jpeg' }));

	/** Recipes imported this session by id, which `existing` does not hold yet. */
	const imported = new SvelteMap<string, { id: string; slug: string; title: string }>();
	/** The recipe imported from each folder of this file. Beside `status`, so
	 * what follows from it is not worked out again on every upload progress. */
	const done = new SvelteMap<string, string>();
	/** What earlier imports of this very file brought, by folder. */
	let brought = $state.raw(new Map<string, string>());
	/** Whether the recipe `id` is surely the one of `folder`, not only one of its
	 * title: this file brought it, or a collection here that lists the folder in
	 * the file holds it. */
	const surely = (folder: string, id: string) =>
		brought.get(folder) === id ||
		collections.some((c) => stored?.get(c.slug)?.held.has(id) && c.folders.includes(folder));
	/** The recipe here with the same title, by folder; one a row of this file
	 * brought is that row's own. */
	const twins = $derived(
		twinsOf(
			rows.filter((r) => !r.error && !done.has(r.folder)),
			[...existing, ...imported.values()],
			done.values(),
			surely
		)
	);
	const pending = $derived(rows.filter((r) => ticked.has(r.folder) && !done.has(r.folder)));
	/** The rows mounted; ticks, counts and the run go by `rows`. */
	const mounted = firstRows(() => rows);
	const byFolder = $derived(new Map(rows.map((r) => [r.folder, r])));
	/** The recipe a line that links `folder` gets: the one imported from it, or
	 * the one here that surely is it, unless its row is ticked for a copy. */
	function targetOf(folder: string): string | undefined {
		const twin = twins.get(folder);
		return (
			done.get(folder) ??
			(twin && !ticked.has(folder) && surely(folder, twin.id) ? twin.id : undefined)
		);
	}
	/** A count keeps to its noun when the button's label takes two lines. */
	const unbroken = (count: string) => count.replace(' ', '\u00a0');
	const tickedRows = $derived(rows.filter((r) => ticked.has(r.folder)).length);
	const anyDone = $derived(done.size > 0);
	/**
	 * The recipe each folder stands for in a collection: the one imported from
	 * it, or the one already here when its row stays unticked. The latter is
	 * what lets the same file finish an import that was interrupted.
	 */
	const members = $derived(
		new Map(
			rows.flatMap((r): [string, string][] => {
				const id = done.get(r.folder);
				if (id) return [[r.folder, id]];
				const twin = ticked.has(r.folder) ? undefined : twins.get(r.folder);
				return twin ? [[r.folder, twin.id]] : [];
			})
		)
	);
	/** The archive's collections, each with the recipes of this file in its order. */
	const live = $derived.by((): TransferCollection[] => {
		return collections.flatMap((c) => {
			const recipes = c.folders.flatMap((f) => {
				const row = byFolder.get(f);
				if (!row) return [];
				let reason: string | null = null;
				if (row.error) reason = errorText(row.error);
				else if (!ticked.has(f) && !members.has(f))
					reason = m.settings_transfer_collection_not_ticked();
				const here = reason === null && members.has(f) && !done.has(f);
				return [{ key: f, title: row.title, thumb: thumbs.get(f) ?? null, reason, here }];
			});
			return recipes.length ? [{ slug: c.slug, title: c.title, recipes }] : [];
		});
	});
	/** A collection with what the imports made of it. */
	const withOutcome = (c: TransferCollection): TransferCollection => ({
		...c,
		outcome: outcomes.get(c.slug),
		written: written.get(c.slug),
		plan: planOf(c)
	});
	/** The rows on screen: a written collection stays as its import left it. */
	const parts = $derived(
		live.map(withOutcome).map((c) => {
			const here = stored?.get(c.slug);
			return {
				...c,
				recipes: c.written?.recipes ?? c.recipes,
				thumb: pictures.get(c.slug) ?? null,
				// The placeholder's tint is the collection's own.
				cover: here && { collectionId: here.id, picture: null }
			};
		})
	);
	/** What the import will do with `c`; not known without the collections here. */
	function planOf(c: TransferCollection): TransferCollection['plan'] {
		if (!stored) return undefined;
		const held = stored.get(c.slug)?.held;
		const added = c.recipes.filter(
			(r) => r.reason === null && !held?.has(members.get(r.key) ?? '')
		);
		return { exists: held !== undefined, added: added.length };
	}
	/** Ticked, may still go in, and lacks a recipe `members` has for it. */
	function isPending(c: TransferCollection) {
		if (!comesAlong(c, take) || (c.outcome?.kind === 'failed' && c.outcome.final)) return false;
		const held = c.written?.held;
		return (
			!held ||
			c.recipes.some((r) => {
				const id = members.get(r.key);
				return id !== undefined && !held.has(id);
			})
		);
	}
	const collectionsPending = $derived(parts.filter(isPending).length);
	/** Those with a tick, for the footer: a written one keeps its own. */
	const along = $derived(parts.filter((c) => comesAlong(c, take)).length);
	/** Something went in, and nothing of the file is left out. */
	const allIn = $derived(
		(anyDone || written.size > 0) &&
			rows.every((r) => members.has(r.folder)) &&
			parts.every((c) => (c.outcome?.kind === 'done' || nothingNew(c)) && !isPending(c))
	);

	// Leaving midway leaves out the rest, the collections first of all.
	let leaveOpen = $state(false);
	let headed: Blocked | null = null;
	const guard = leaveGuard(
		() => running,
		(to) => {
			headed = to;
			leaveOpen = true;
		}
	);
	function leave() {
		guard.bypass();
		proceed(headed, resolve('/settings'));
	}

	async function open(file: File) {
		if (locked) return;
		opening = true;
		let raw = new Uint8Array();
		let found: ImportRow[] | null = null;
		let read: ReturnType<typeof readCollections> = { collections: [], error: null };
		let here: typeof stored = null;
		try {
			raw = new Uint8Array(await file.arrayBuffer());
			found = readExport(raw);
		} catch {
			// not a zip; handled below
		}
		if (found?.length) read = readCollections(raw);
		if (read.collections.length) {
			try {
				const all = await allPages((page) => listCollections({ members: true, page, limit: 100 }));
				here = new Map(all.map((c) => [c.slug, { id: c.id, held: new Set(c.recipeIds) }]));
			} catch {
				// The rows then leave out what will become of them.
			}
		}
		opening = false;
		if (left.signal.aborted) return;
		// Only now: until the file was read, the slip was the last one's.
		revokeUrls();
		thumbs = new Map();
		pictures = new Map();
		fileName = file.name;
		fileError = '';
		status.clear();
		done.clear();
		({ collections, error: collectionsError } = read);
		stored = here;
		outcomes.clear();
		written.clear();
		bytes = raw;
		mark = fileMark(raw);
		brought = broughtBy(mark);
		// A zip that is not an export at all - no folder with a recipe.json -
		// says so too, rather than leaving the drop zone as if nothing happened.
		if (found === null || found.length === 0) {
			bytes = new Uint8Array();
			rows = [];
			fileError =
				found === null
					? m.settings_transfer_error_not_zip()
					: m.settings_transfer_error_no_recipes();
			return;
		}
		rows = found;
		take = {};
		thumbs = new Map(
			rows.flatMap((r): [string, string][] => (r.cover ? [[r.folder, jpegUrl(r.cover)]] : []))
		);
		pictures = new Map(
			collections.flatMap(({ slug }): [string, string][] => {
				const picture = readPicture(bytes, slug);
				return picture ? [[slug, jpegUrl(picture)]] : [];
			})
		);
		// A title already here stays unticked: importing it makes a second copy.
		ticked = new Map();
		ticked = tickEach(
			rows.filter((r) => r.error === null && !twins.has(r.folder)).map((r) => r.folder),
			linksOf
		);
	}

	/**
	 * What a row links, or null when it is not imported now: unreadable, in
	 * already, or surely here (`targetOf`). A linked recipe is ticked also when
	 * only its title is here: the link goes to the imported copy.
	 */
	const linksOf = (folder: string) => {
		const r = byFolder.get(folder);
		return r && r.error === null && targetOf(folder) === undefined ? r.links : null;
	};

	/** A row ticked by hand is imported, whatever is here. */
	function tickRow(r: ImportRow, on: boolean) {
		ticked = tick(ticked, r.folder, on, (f) => (f === r.folder ? r.links : linksOf(f)));
	}

	/** One pass per tick and per recipe that lands, not one per row. */
	const linking = $derived(linkedBy(pending));
	/** The titles of the recipes still to import that link `r` and get no other for it. */
	const neededBy = (r: ImportRow) =>
		targetOf(r.folder) === undefined ? (linking.get(r.folder) ?? []) : [];

	/** Why a line came without its link, told while the run is still at its recipe. */
	function unlinkedText({ name, folder, reason }: Unlinked) {
		if (reason === 'gone') return m.settings_transfer_unlinked_gone({ name });
		if (!byFolder.has(folder)) return m.settings_transfer_unlinked_missing({ name });
		// Linked recipes go first, so one still to come links this one in turn.
		return status.get(folder)?.kind === 'waiting'
			? m.settings_transfer_unlinked_circle({ name })
			: m.settings_transfer_unlinked_skipped({ name });
	}

	function pick(e: Event & { currentTarget: HTMLInputElement }) {
		const file = e.currentTarget.files?.[0];
		// Cleared so choosing the same file again still fires a change.
		e.currentTarget.value = '';
		if (file) void open(file);
	}

	/** Runs `work` with the card locked and leaving the page held back. */
	async function exclusively(work: () => Promise<void>) {
		running = true;
		// Emptied, so an outcome in the same words as the last is said again.
		announcement = '';
		await work();
		running = false;
		// It ended while the question stood: there is nothing left to stop.
		leaveOpen = false;
	}

	/** The recipes here for what `r` links, by folder; one without is missing. */
	const linkedTo = (r: ImportRow) =>
		Object.fromEntries(
			r.links.flatMap((folder): [string, string][] => {
				const id = targetOf(folder);
				return id ? [[folder, id]] : [];
			})
		);

	// One request per recipe, linked recipes first: each lands or fails on its
	// own, and the first failure stops the run so its message can be read before
	// carrying on.
	// With every recipe in, a run sends only the closing request.
	async function run() {
		const queue = linkedFirst(pending);
		for (const r of queue) status.set(r.folder, { kind: 'waiting' });
		for (const r of queue) {
			if (left.signal.aborted) return;
			status.set(r.folder, { kind: 'uploading', percent: 0 });
			try {
				const res = await importZip(
					packFolder(bytes, r.folder),
					(f) => {
						if (f < 1) {
							status.set(r.folder, { kind: 'uploading', percent: Math.floor(f * 100) });
						} else if (status.get(r.folder)?.kind !== 'processing') {
							status.set(r.folder, { kind: 'processing' });
							announcement = `${r.title}: ${m.settings_transfer_state_processing()}`;
						}
					},
					{ linked: linkedTo(r), signal: left.signal }
				);
				const { slug, id, ...created } = res.created[0];
				const unlinked = created.unlinked.map(unlinkedText);
				status.set(r.folder, { kind: 'done', slug, unlinked });
				done.set(r.folder, id);
				remember(mark, r.folder, id);
				imported.set(id, { id, slug, title: r.title });
				announcement = [`${r.title}: ${m.settings_transfer_state_done()}`, ...unlinked].join('. ');
			} catch (error) {
				const message = importFailure(error);
				status.set(r.folder, { kind: 'failed', message });
				announcement = `${r.title}: ${m.settings_transfer_state_failed()} – ${message}`;
				for (const rest of queue)
					if (status.get(rest.folder)?.kind === 'waiting') status.delete(rest.folder);
				break;
			}
		}
		if (left.signal.aborted) return;
		await closeCollections();
	}

	/**
	 * The closing step: a request for each pending collection, or for the one
	 * `only` names, so one that fails leaves the others and the recipes alone.
	 */
	async function closeCollections(only?: string) {
		const due = live.filter((c) =>
			only
				? c.slug === only
				: // A run that stopped early may have left none of its recipes here.
					c.recipes.some((r) => members.has(r.key)) && isPending(withOutcome(c))
		);
		for (const c of due) outcomes.set(c.slug, { kind: 'sending' });
		let refused: CollectionOutcome | undefined;
		// The last one first: the overview lists the newest first, so they keep
		// the order they had where the file comes from.
		for (const c of due.toReversed()) {
			const out = refused ?? (await send(c));
			if (left.signal.aborted) return;
			if (out?.kind === 'failed' && out.whole) refused = out;
			if (out) outcomes.set(c.slug, out);
			else outcomes.delete(c.slug);
		}
		// One string: a live region set twice in a row speaks only the last, so
		// what the last recipe said leads it.
		const said = due.flatMap((c) => {
			const out = outcomes.get(c.slug);
			if (out?.kind === 'done') return `${c.title}: ${didText(out.did)}`;
			if (out?.kind === 'failed')
				return `${c.title}: ${m.settings_transfer_state_failed()} – ${out.message}`;
			return [];
		});
		announcement = [announcement, ...said].filter(Boolean).join('; ');
	}

	/** Sends `c` in a closing request of its own and notes what is in it then. */
	async function send(c: TransferCollection): Promise<CollectionOutcome | undefined> {
		let zip: Uint8Array;
		try {
			zip = packClosing(bytes, members, c.slug);
		} catch {
			const message = m.settings_transfer_collection_error_picture();
			return { kind: 'failed', message, final: true };
		}
		try {
			const [answer] = (await importZip(zip, () => {}, { signal: left.signal })).collections;
			// Absent: none of its recipes is here, so the service skipped it.
			if (!answer) return undefined;
			if (answer.outcome === 'failed' || !answer.collection)
				return {
					kind: 'failed',
					message: collectionFailure(c.title, answer.error?.code),
					final: refusedWithFile(answer.error?.code)
				};
			const before = written.get(c.slug);
			const sent = c.recipes.flatMap((r) => members.get(r.key) ?? []);
			written.set(c.slug, {
				href: resolve('/collections/[slug]', { slug: answer.collection.slug }),
				held: new Set([...(before?.held ?? []), ...sent]),
				recipes: c.recipes.map((r) => {
					if (members.has(r.key)) return r;
					const was = before?.recipes.find((b) => b.key === r.key);
					if (was?.reason === null) return was;
					return { ...r, reason: r.reason ?? m.settings_transfer_collection_not_imported() };
				})
			});
			// The service says "extended" for one that lacked nothing, too.
			const same = answer.outcome === 'extended' && answer.added === 0;
			// New since the file was opened and never answered: an earlier try
			// created it, and its answer was lost.
			const created = same && !before && stored?.has(c.slug) === false;
			return { kind: 'done', did: created ? 'created' : same ? 'unchanged' : answer.outcome };
		} catch (error) {
			return { kind: 'failed', ...closingFailure(error) };
		}
	}

	/** Refusals the same file can only meet again. */
	const refusedWithFile = (code: string | undefined) =>
		code === 'too_many' || code === 'unreadable_file';

	/** Catalog copy by the refusal's code, never the service's English text. */
	function collectionFailure(title: string, code: string | undefined) {
		if (code === 'too_many') return m.recipe_collections_error_full({ title });
		if (code === 'locked') return m.recipe_collections_error_locked({ title });
		if (code === 'unreadable_file') return m.settings_transfer_collection_error_picture();
		return m.settings_transfer_import_error_failed();
	}

	function errorText(e: ImportRow['error']) {
		if (e === 'unknown-format') return m.settings_transfer_error_unknown_format();
		if (e === 'unsupported-version') return m.settings_transfer_error_unsupported_version();
		if (e === 'newer-version') return m.settings_transfer_error_newer_version();
		return m.settings_transfer_error_unreadable();
	}
</script>

<section id="import" class="rounded-2xl bg-surface p-6 md:p-7" aria-labelledby="transfer-import">
	<h2 id="transfer-import" class="font-display text-heading font-medium">
		{m.settings_transfer_import_title()}
	</h2>
	<p class="mt-1 mb-4 text-body-sm text-text-muted">{m.settings_transfer_import_hint()}</p>
	<p class="sr-only" aria-live="polite">{announcement}</p>
	{#if !ready}
		<!-- Until every recipe here is known, a file would tick its duplicates,
		     so not even the file field exists yet. -->
		<Skeleton class="h-14 rounded-md" />
		<Skeleton class="mt-2 h-14 rounded-md" />
	{:else}
		<input
			bind:this={input}
			type="file"
			tabindex="-1"
			accept=".zip,application/zip"
			class="sr-only"
			aria-label={m.settings_transfer_choose_file()}
			onchange={pick}
		/>
		{#if rows.length === 0}
			<div
				role="presentation"
				id="import-drop"
				class={[
					'rounded-lg border-[1.5px] border-dashed bg-surface-elevated p-6 text-center text-body-sm text-text-muted',
					fileError ? 'border-destructive' : 'border-border'
				]}
				ondragover={(e) => e.preventDefault()}
				ondrop={(e) => {
					e.preventDefault();
					const file = e.dataTransfer?.files[0];
					if (file) void open(file);
				}}
			>
				{m.settings_transfer_drop()}
				<Button variant="text" onclick={() => input?.click()}>
					{m.settings_transfer_choose_file()}
				</Button>
			</div>
			<!-- Under the drop zone, pointing into it, like any field's bubble. -->
			{#if fileError}
				<div role="alert" class="pt-2">
					<FieldBubble
						id="import-file-error"
						problem={{
							kind: 'app',
							severity: 'error',
							why: fileError,
							how: m.settings_transfer_error_file_how()
						}}
					/>
				</div>
			{/if}
		{:else}
			<!-- The delivery slip: what arrived, on paper, before any of it is kept. -->
			<TransferSlip
				labelledby="transfer-import"
				count={mounted.rows.length}
				stamp={rows.length === 1
					? m.settings_transfer_received_one({ file: fileName })
					: m.settings_transfer_received({ file: fileName, count: rows.length })}
			>
				{#snippet list()}
					{#each mounted.rows as r, i (r.folder)}
						{@const st = status.get(r.folder) ?? { kind: 'idle' }}
						{@const twin = twins.get(r.folder)}
						{@const unlinked = st.kind === 'done' ? st.unlinked : []}
						{@const needing = st.kind !== 'done' ? neededBy(r) : []}
						{#snippet caption()}
							{#if needing.length > 0}
								{@const text = ticked.has(r.folder)
									? m.settings_transfer_needed_by
									: m.settings_transfer_needed_by_without}
								{@const [before, after] = text({ titles: '\0' }).split('\0')}
								{before}<RecipeNames names={needing} limit={2} />{after}
							{:else}
								{#each unlinked as line, i (i)}
									<span class="block text-text">{line}</span>
								{/each}
							{/if}
						{/snippet}
						<TransferRow
							bind:checked={() => ticked.has(r.folder), (on) => tickRow(r, on)}
							place={[i + 1, rows.length]}
							disabled={r.error !== null || locked || st.kind === 'done'}
							title={r.title}
							tags={r.tags}
							thumb={thumbs.get(r.folder) ?? null}
							recipeId={twin?.id ?? r.folder}
							href={st.kind === 'done'
								? resolve('/recipes/[slug]', { slug: st.slug })
								: twin
									? resolve('/recipes/[slug]', { slug: twin.slug })
									: null}
							note={r.error ? errorText(r.error) : st.kind === 'failed' ? st.message : null}
							caption={needing.length > 0 || unlinked.length > 0 ? caption : undefined}
							hrefLabel={st.kind === 'done'
								? m.settings_transfer_open({ title: r.title })
								: m.settings_transfer_open_existing({ title: r.title })}
						>
							{#snippet trailing()}
								<span class="text-micro whitespace-nowrap text-text-muted">
									{#if r.error}
										<!-- the reason is the note below the title -->
										<span class="text-destructive">✗</span>
									{:else if st.kind === 'waiting'}
										{m.settings_transfer_state_waiting()}
									{:else if st.kind === 'uploading'}
										{m.settings_transfer_state_uploading({ percent: st.percent })}
									{:else if st.kind === 'processing'}
										{m.settings_transfer_state_processing()}
									{:else if st.kind === 'done'}
										<span class="text-text">✓ {m.settings_transfer_state_done()}</span>
									{:else if st.kind === 'failed'}
										<span class="text-destructive">✗ {m.settings_transfer_state_failed()}</span>
									{:else if twin}
										<HereStamp />
									{:else if r.imageCount === 1}
										{m.settings_transfer_photos_one()}
									{:else}
										{m.settings_transfer_photos({ count: r.imageCount })}
									{/if}
								</span>
							{/snippet}
						</TransferRow>
					{/each}
					<li {@attach mounted.more} aria-hidden="true"></li>
				{/snippet}
				{#snippet sections()}
					{#if parts.length}
						<TransferCollections
							collections={parts}
							bind:take
							{locked}
							onretry={(slug) => void exclusively(() => closeCollections(slug))}
						/>
					{:else if collectionsError}
						<div class={slipGutter}><div class="border-t border-border"></div></div>
						<div role="alert" class="py-3">
							<FieldBubble
								id="import-collections-error"
								arrow="none"
								problem={{
									kind: 'app',
									severity: 'error',
									why:
										collectionsError === 'newer-version'
											? m.settings_transfer_collections_newer()
											: m.settings_transfer_collections_unreadable(),
									how: m.settings_transfer_collections_error_how()
								}}
							/>
						</div>
					{/if}
				{/snippet}
			</TransferSlip>
			<TransferFoot>
				{#snippet count()}
					<span>
						{rows.length === 1
							? m.settings_transfer_import_summary_one({ ticked: tickedRows })
							: m.settings_transfer_import_summary({ ticked: tickedRows, total: rows.length })}
						{#if parts.length}
							·
							<span class="whitespace-nowrap"
								>{parts.length === 1
									? m.settings_transfer_import_summary_collections_one({ ticked: along })
									: m.settings_transfer_import_summary_collections({
											ticked: along,
											total: parts.length
										})}</span
							>
						{/if}
					</span>
					<Button variant="text" size="sm" disabled={locked} onclick={() => input?.click()}>
						{m.settings_transfer_other_file()}
					</Button>
				{/snippet}
				{#snippet actions()}
					<!-- Both counts take two lines on a small phone. -->
					<Button
						variant="primary"
						class="text-center text-balance max-md:h-auto! max-md:min-h-11 max-md:max-w-full max-md:py-2 max-md:whitespace-normal"
						disabled={locked || pending.length + collectionsPending === 0}
						onclick={() => void exclusively(run)}
					>
						{#if allIn}
							<Check class="size-4" aria-hidden="true" />
							{!collectionsError
								? m.settings_transfer_state_done()
								: rows.length === 1
									? m.settings_transfer_recipes_done_one()
									: m.settings_transfer_recipes_done()}
						{:else if anyDone}
							{m.settings_transfer_import_remaining()}
						{:else if pending.length > 0 && collectionsPending > 0}
							{m.settings_transfer_import_button_both({
								recipes: recipesCount(pending.length),
								collections: unbroken(collectionsCount(collectionsPending))
							})}
						{:else if pending.length === 0 && collectionsPending === 1}
							{m.settings_transfer_import_button_collections_one()}
						{:else if pending.length === 0 && collectionsPending > 1}
							{m.settings_transfer_import_button_collections({ count: collectionsPending })}
						{:else if pending.length === 1}
							{m.settings_transfer_import_button_one()}
						{:else}
							{m.settings_transfer_import_button({ count: pending.length })}
						{/if}
					</Button>
				{/snippet}
			</TransferFoot>
		{/if}
	{/if}
</section>

<ConfirmDialog
	bind:open={leaveOpen}
	title={m.settings_transfer_leave_title()}
	text={m.settings_transfer_leave_text()}
	confirmLabel={m.settings_transfer_leave_confirm()}
	cancelLabel={m.settings_transfer_leave_stay()}
	destructive
	onconfirm={leave}
/>
