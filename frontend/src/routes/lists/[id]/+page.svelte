<script lang="ts">
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ShoppingBasket from '@lucide/svelte/icons/shopping-basket';
	import Share2 from '@lucide/svelte/icons/share-2';
	import ListPlus from '@lucide/svelte/icons/list-plus';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import { toast } from 'svelte-sonner';
	import { onDestroy, onMount, tick } from 'svelte';
	import { AiModels } from '#lib/scan/models.svelte.js';
	import { modelFor } from '#lib/scan/pages.svelte.js';
	import { afterNavigate, beforeNavigate, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { leaveTo } from '#lib/history.js';
	import {
		addFreeItem,
		deleteShoppingList,
		getShoppingList,
		inviteToList,
		leaveList,
		removeEntry,
		removeListMember,
		removeItems,
		renameShoppingList,
		setDepartment,
		setEntryServings,
		addEntryLink,
		setEntryWhole,
		type Department,
		type PlanRef,
		type ShoppingEntry,
		type ShoppingList,
		type EntryLink
	} from '#lib/api/shopping.js';
	import DotLine from '#lib/components/ui/DotLine.svelte';
	import AddItemCard from '#lib/components/shopping/AddItemCard.svelte';
	import EntryMenu from '#lib/components/shopping/EntryMenu.svelte';
	import PeopleSheet from '#lib/components/shopping/PeopleSheet.svelte';
	import PeopleStack from '#lib/components/shopping/PeopleStack.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import ShareButton from '#lib/components/ui/ShareButton.svelte';
	import ShareDialog from '#lib/components/shopping/ShareDialog.svelte';
	import ItemSheet from '#lib/components/shopping/ItemSheet.svelte';
	import ListImportDialog from '#lib/components/shopping/ListImportDialog.svelte';
	import ListGroups from '#lib/components/shopping/ListGroups.svelte';
	import ListMenu from '#lib/components/shopping/ListMenu.svelte';
	import ListPanel from '#lib/components/shopping/ListPanel.svelte';
	import ListSide from '#lib/components/shopping/ListSide.svelte';
	import ShoppingRow from '#lib/components/shopping/ShoppingRow.svelte';
	import StampRow from '#lib/components/shopping/StampRow.svelte';
	import { mondayOf } from '#lib/mealplan/week.js';
	import { uniquePlans } from '#lib/shopping/plan-ref.js';
	import { session } from '#lib/auth.svelte.js';
	import { copyText } from '#lib/clipboard.js';
	import { departmentLabel } from '#lib/shopping/departments.js';
	import { leaving } from '#lib/shopping/need.js';
	import { changedText, reopened, undoGrowth } from '#lib/shopping/growth.js';
	import { listText, listViews, removedText, stapleOrigins, type Row } from '#lib/shopping/rows.js';
	import { failList, type Refuse } from '#lib/shopping/fail.js';
	import { ListState } from '#lib/shopping/list-state.svelte.js';
	import { shopHref } from '#lib/shopping/href.js';
	import { borrowListView, listView } from '#lib/shopping/view.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import { shell } from '#lib/shell.svelte.js';
	import { jumpTo } from '#lib/ui/reveal.js';
	import { heldDeletes, undoable } from '#lib/ui/undo.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// Arrived from the draft on /lists/new: the head's actions and "Shop" fade
	// in, the dimmed rest brightens, the caret goes to "What do you need?".
	const created = page.state.created === true;
	const arrive = created ? 'motion-safe:animate-fade-in' : '';

	// Starts as the first load; `connect` follows each later one, and every
	// change replaces the list with the server's answer.
	// svelte-ignore state_referenced_locally
	const lst = new ListState(data.list, failList);
	lst.connect(() => data.list);
	// `shown`: what another device just ticked stays in place for a moment.
	const list = $derived(lst.shown);

	const { departments, recipes, done, openRows, doneRows } = $derived(
		listViews(list, listView.current)
	);
	const empty = $derived(list.items.length === 0 && list.entries.length === 0);
	// Every plan the recipes came from: a link into a plan the reader is in.
	const fromPlans = $derived(
		uniquePlans(list.entries, session.user?.id, mondayOf(today(getLocalTimeZone()).toString()))
	);

	/**
	 * A plan card's list stamp (`?entry=<plan entry>`): the recipe view, for
	 * this visit only (`borrowListView`), at that recipe's block; the address drops the
	 * parameter, so Back or a reload does not jump again.
	 */
	let giveBack: (() => void) | undefined;
	/** Stops a jump still waiting to light its block. */
	let stopJump: (() => void) | undefined;
	/** Scrolls to an entry's block in the recipe view, its heading focused and the block lit once. */
	function jumpToBlock(entryId: string) {
		const block = document.querySelector<HTMLElement>(
			`[data-entry-block="${CSS.escape(entryId)}"]`
		);
		if (!block) return;
		stopJump?.();
		stopJump = jumpTo(block, block.querySelector('h2'));
	}
	// Leaving the list (to another list too: the page stays mounted then),
	// the view the reader chose comes back, and a jump still waiting stops.
	const giveViewBack = () => {
		giveBack?.();
		giveBack = undefined;
		stopJump?.();
		stopJump = undefined;
	};
	onDestroy(giveViewBack);
	beforeNavigate(({ to }) => {
		if (to?.url.pathname !== page.url.pathname) giveViewBack();
	});
	afterNavigate(() => {
		const planEntry = page.url.searchParams.get('entry');
		if (!planEntry) return;
		const url = new URL(page.url.href);
		url.searchParams.delete('entry');
		replaceState(url, page.state);
		const entry = list.entries.find((e) => e.planEntryId === planEntry);
		if (!entry) return;
		giveViewBack();
		giveBack = borrowListView('recipe');
		void tick().then(() => jumpToBlock(entry.id));
	});

	let sheetOpen = $state(false);
	let sheetRow = $state<Row | null>(null);
	/** Its name's plans across the whole list, whichever view it was tapped in; taken with the row. */
	let sheetPlans = $state<PlanRef[]>([]);
	const sheetDepartment = $derived<Department>(
		list.items.find((i) => i.id === sheetRow?.itemIds[0])?.department ?? 'other'
	);

	$effect(() => {
		shell.breadcrumb = list.name;
		shell.parent = { href: resolve('/lists'), label: m.lists_title() };
		return () => {
			shell.breadcrumb = undefined;
			shell.parent = undefined;
		};
	});

	const owner = $derived(list.owner.id === session.user?.id);
	const people = $derived([list.owner, ...list.members]);
	let shareOpen = $state(false);
	let peopleOpen = $state(false);

	function openSheet(row: Row) {
		sheetRow = row;
		sheetPlans = stapleOrigins(list, row.key);
		sheetOpen = true;
	}

	async function pickDepartment(department: Department) {
		const row = sheetRow;
		if (!row) return;
		const before = lst.list;
		lst.list = {
			...before,
			items: before.items.map((i) => (row.itemIds.includes(i.id) ? { ...i, department } : i))
		};
		// The override reaches every item of that name, on this list too: the reload brings it.
		await lst.apply(
			setDepartment(row.name, department).then(() => getShoppingList(list.id)),
			() => before
		);
	}

	const held = heldDeletes<Promise<unknown> | undefined>();
	const unhide = (ids: string[]) => (lst.hidden = lst.hidden.filter((id) => !ids.includes(id)));

	/**
	 * Takes `ids` (items, or a recipe entry with its items) off the list at
	 * once and deletes them when the undo toast closes; Undo shows them again
	 * and sends nothing. `lst.hidden` keeps them out of whatever a member's
	 * change brings meanwhile. `send` may answer nothing to send; a failed
	 * delete shows them again.
	 */
	function removeLater(
		ids: string[],
		message: string,
		send: (keepalive: boolean) => Promise<ShoppingList> | undefined
	) {
		lst.hidden = [...lst.hidden, ...ids];
		held.hold(ids.join(), message, {
			undo: () => unhide(ids),
			commit: (unloading) => {
				const request = send(unloading);
				if (!request) return;
				if (unloading) return void request.catch(() => {});
				return lst.apply(request).then((done) => done || unhide(ids));
			}
		});
	}

	function removeSheetRow() {
		const row = sheetRow;
		if (!row) return;
		sheetOpen = false;
		const id = list.id;
		removeLater(row.itemIds, m.list_removed({ name: row.name }), (keepalive) =>
			removeItems(id, row.itemIds, { keepalive })
		);
	}

	function clearDone() {
		const id = list.id;
		const ids = list.items.filter((i) => i.checked).map((i) => i.id);
		const count = done.length;
		removeLater(
			ids,
			count === 1 ? m.list_cleared_one() : m.list_cleared({ count }),
			(keepalive) => {
				// Unticked on another device meanwhile: back on the list, not deleted.
				const still = ids.filter((at) => lst.list.items.some((i) => i.id === at && i.checked));
				unhide(ids.filter((at) => !still.includes(at)));
				return still.length > 0 ? removeItems(id, still, { keepalive }) : undefined;
			}
		);
	}

	async function deleteList() {
		try {
			await deleteShoppingList(list.id);
			await leaveTo(resolve('/lists'));
		} catch (error) {
			failList(error);
		}
	}

	async function leave() {
		try {
			await leaveList(list.id);
			toast.success(m.list_left());
			await leaveTo(resolve('/lists'));
		} catch (error) {
			failList(error);
		}
	}

	/**
	 * A change that can make more or less of a linked recipe. The toast says
	 * so, and how many ticks it opened; its undo takes the change back.
	 * `named` is a linked recipe to name in any case.
	 */
	async function changeBlock(request: Promise<ShoppingList>, named?: string): Promise<boolean> {
		const before = lst.list;
		if (!(await lst.apply(request))) return false;
		const after = await request;
		flash(reopened(before, after));
		const parts = changedText([[before, after]], named);
		if (parts.length > 0)
			toast(DotLine, {
				componentProps: { parts },
				...undoable(() => void lst.apply(undoGrowth(before, after)))
			});
		return true;
	}
	const changeServings = (entry: ShoppingEntry, servings: number) =>
		changeBlock(setEntryServings(list.id, entry.id, servings));
	const changeWhole = (entry: ShoppingEntry, whole: boolean) =>
		changeBlock(setEntryWhole(list.id, entry.id, whole));
	async function relink(entry: ShoppingEntry, { recipeId }: EntryLink) {
		if (!recipeId) return;
		// A block whose removal can still be undone goes first, or that would take the new one.
		const block = lst.list.entries.find((e) => e.linked && e.recipeId === recipeId);
		await held.flush(block?.id ?? '');
		await changeBlock(addEntryLink(list.id, entry.id, recipeId), recipeId);
	}
	function dropEntry(entry: ShoppingEntry) {
		const id = list.id;
		removeLater([entry.id], removedText(entry.title, leaving(list, entry)), (keepalive) =>
			removeEntry(id, entry.id, { keepalive })
		);
	}

	let importOpen = $state(false);
	/** The add field's sparkle: its text for the dialog, which reads it with the AI. */
	let importWithAi = $state<string | null>(null);
	// The sparkle shows only with a model to read the text.
	const models = new AiModels();
	onMount(() => models.want());
	const canRead = $derived(!!(models.ai && modelFor(models.ai, 'text')));
	/** Opens "Add from text" with the AI on, holding what was typed. */
	function aiAdd(typed: string) {
		importWithAi = typed;
		importOpen = true;
	}

	/**
	 * Pasted text added items: the answer goes through `apply` like any change,
	 * and "Undo" removes exactly the items it added, through `apply` too, so
	 * a later change's answer still wins.
	 */
	async function imported(answer: ShoppingList, addedIds: string[]) {
		if (!(await lst.apply(Promise.resolve(answer))) || addedIds.length === 0) return;
		const count = addedIds.length;
		toast.success(
			count === 1 ? m.list_import_added_one() : m.list_import_added({ count }),
			undoable(async () => {
				if (await lst.apply(removeItems(answer.id, addedIds)))
					toast.success(count === 1 ? m.list_import_undone_one() : m.list_import_undone({ count }));
			})
		);
	}

	/** The item just added, or the ones a change opened again: their rows light up where the list has them. */
	let flashIds = $state<string[]>([]);
	const flashing = $derived(new Set(flashIds));
	let flashTimer: ReturnType<typeof setTimeout> | undefined;
	function flash(ids: string[]) {
		clearTimeout(flashTimer);
		flashIds = ids;
		flashTimer = setTimeout(() => (flashIds = []), 1800);
	}

	async function add(text: string, fields: { quantity?: number; unit?: string }, refuse: Refuse) {
		const before = new Set(list.items.map((i) => i.id));
		const request = addFreeItem(list.id, text, fields);
		if (!(await lst.apply(request, undefined, (error) => failList(error, undefined, refuse))))
			return false;
		// The newest of one's own: a member's item may have come in with the same answer.
		const item = list.items.findLast(
			(i) => !before.has(i.id) && i.addedBy?.id === session.user?.id
		);
		if (item) {
			flash([item.id]);
			toast.success(
				m.list_added_to({ name: item.name, department: departmentLabel(item.department) })
			);
		}
		return true;
	}
</script>

<svelte:head><title>{list.name} · {m.app_name()}</title></svelte:head>

<div class="pt-6 pb-8 md:pt-4">
	<!-- Phone: back and ⋯ above the title; desktop: ⋯ beside it. One menu either way. -->
	<header class="mb-4 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-4">
		<IconButton
			href={resolve('/lists')}
			preloadData="tap"
			label={m.detail_back()}
			class="justify-self-start max-md:size-11 lg:hidden"
		>
			<ArrowLeft class="size-5" aria-hidden="true" />
		</IconButton>
		<div class="col-span-2 row-start-2 mt-5 min-w-0 lg:col-span-1 lg:row-start-1 lg:mt-0">
			<h1 class="font-display text-display-md font-medium wrap-break-word md:text-display-lg">
				{list.name}
			</h1>
			{#if fromPlans.length > 0}
				<!-- Where the planned recipes came from: two lines of stamps, then "+n". -->
				<div class="mt-3 flex items-start gap-x-1.5 max-sm:flex-col max-sm:gap-y-0.5">
					<span class="shrink-0 text-caption leading-6 text-text-muted" aria-hidden="true"
						>{m.link_from_plans()}</span
					>
					<StampRow
						label={m.link_from_plans()}
						class="w-full flex-1"
						stamps={fromPlans.map((p) => ({
							key: p.key,
							kind: 'plan' as const,
							label: p.label,
							href: p.href,
							quiet: !p.member
						}))}
					/>
				</div>
			{/if}
			<!--
				Phone: "Shop" is the page's main action, a wide button that also
				carries the counts and fills along its foot as items are ticked.
				From a tablet on, "Shop" leads the header's buttons and the counts
				head the list card, beside the view switch.
			-->
			<a
				href={shopHref(list.id)}
				aria-describedby="list-shop-counts"
				class="relative mt-4 flex h-14 items-center gap-3 overflow-hidden rounded-2xl bg-primary hover-tint px-5 text-primary-foreground shadow-cta transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary active:scale-[.99] md:hidden {arrive}"
			>
				<ShoppingBasket class="size-5 shrink-0" aria-hidden="true" />
				<span class="text-body font-semibold">{m.list_shop()}</span>
				<span aria-hidden="true" class="ml-auto text-body-sm whitespace-nowrap opacity-85">
					<span class="max-[359px]:hidden">{m.list_counts({ open: openRows, done: doneRows })}</span
					>
					<span class="min-[360px]:hidden">{m.list_open({ open: openRows })}</span>
				</span>
				<span aria-hidden="true" class="absolute inset-x-0 bottom-0 h-1 bg-primary-foreground/25">
					<span
						class="block h-full bg-primary-foreground transition-[width] duration-300"
						style:width="{(doneRows / Math.max(1, openRows + doneRows)) * 100}%"
					></span>
				</span>
			</a>
			<!-- The counts describe the link without joining its name, "Shop". -->
			<span id="list-shop-counts" class="sr-only"
				>{m.list_counts({ open: openRows, done: doneRows })}</span
			>
		</div>
		<div
			data-heads-page
			class="col-start-2 row-start-1 flex items-center gap-2 max-[359px]:gap-1.5 lg:mb-1 {arrive}"
		>
			<Button href={shopHref(list.id)} class="shrink-0 max-md:hidden">
				<ShoppingBasket class="size-4" aria-hidden="true" />
				{m.list_shop()}
			</Button>
			{#if people.length > 1}
				<!-- Opens who is on the list; from lg on the side card shows them too. -->
				<button
					type="button"
					aria-haspopup="dialog"
					aria-label={m.list_people_show({ count: people.length })}
					onclick={() => (peopleOpen = true)}
					class="relative rounded-pill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-2"
				>
					<PeopleStack {people} />
				</button>
			{/if}
			<!-- "Add several" opens the text dialog with the last AI choice. With
			     a model its sparkle says the AI can read; the add field's sparkle
			     is its twin. Without one a phone shows the icon in a circle. -->
			{#if canRead}
				<Button
					variant="secondary"
					ai
					onclick={() => (importOpen = true)}
					label={m.list_add_several_ai()}
				>
					<ListPlus class="size-4 max-md:size-5" aria-hidden="true" />
					<span class="max-md:hidden">{m.list_add_several()}</span>
				</Button>
			{:else}
				<IconButton
					label={m.list_add_several()}
					onclick={() => (importOpen = true)}
					class="md:hidden"
				>
					<ListPlus class="size-5" aria-hidden="true" />
				</IconButton>
				<Button variant="secondary" onclick={() => (importOpen = true)} class="max-md:hidden">
					<ListPlus class="size-4" aria-hidden="true" />
					{m.list_add_several()}
				</Button>
			{/if}
			{#if owner}
				<ShareButton
					label={m.list_share()}
					onclick={() => (shareOpen = true)}
					class="max-md:size-11 md:hidden"
				/>
				<Button variant="secondary" onclick={() => (shareOpen = true)} class="max-md:hidden">
					<Share2 class="size-4" aria-hidden="true" />
					{m.list_share()}
				</Button>
			{/if}
			<ListMenu
				name={list.name}
				{owner}
				onshare={() => (shareOpen = true)}
				onleave={leave}
				onrename={(name, refuse) =>
					lst.apply(renameShoppingList(list.id, name), undefined, (error) =>
						failList(error, undefined, refuse)
					)}
				oncopy={() => copyText(listText(list), m.list_copied())}
				ondelete={deleteList}
			/>
		</div>
	</header>

	<div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
		<div class="min-w-0 {arrive}" style:--fade-from={created ? 0.4 : undefined}>
			<AddItemCard onadd={add} onai={canRead ? aiAdd : undefined} focus={created} />
			<ListPanel open={openRows} done={doneRows} {empty}>
				<ListGroups
					{departments}
					{recipes}
					checkers={people.length > 1}
					{flashIds}
					stamps
					onToggle={(row) => lst.toggle(row)}
					onOpen={openSheet}
					onjump={jumpToBlock}
				>
					{#snippet entryMenu(entry)}
						<EntryMenu
							{entry}
							onservings={(n) => changeServings(entry, n)}
							onwhole={(whole) => changeWhole(entry, whole)}
							onlink={(link) => relink(entry, link)}
							onremove={() => dropEntry(entry)}
						/>
					{/snippet}
				</ListGroups>

				{#if done.length > 0}
					<section class="mt-5">
						<!-- The heading's text wraps, never the action alone. Not red:
						     Undo brings the items back ([Deleting]). -->
						<div class="flex items-baseline justify-between gap-x-3">
							<h2 class="min-w-0 font-display text-body-lg font-medium text-text-muted italic">
								{m.list_done_heading({ count: done.length })}
							</h2>
							<Button variant="text" onclick={clearDone}>
								{m.list_clear_checked()}
							</Button>
						</div>
						<ul>
							{#each done as row (row.key)}
								<ShoppingRow
									checkers={people.length > 1}
									{row}
									flash={row.itemIds.some((id) => flashing.has(id))}
									onToggle={(row) => lst.toggle(row)}
									onOpen={openSheet}
								/>
							{/each}
						</ul>
					</section>
				{/if}
			</ListPanel>
		</div>

		<aside class="min-w-0 max-lg:hidden {arrive}">
			<ListSide
				{list}
				onservings={changeServings}
				onlink={relink}
				onremove={dropEntry}
				onshare={owner ? () => (shareOpen = true) : undefined}
			/>
		</aside>
	</div>
</div>

<PeopleSheet
	bind:open={peopleOpen}
	owner={list.owner}
	members={list.members}
	onshare={owner ? () => (shareOpen = true) : undefined}
/>

<ShareDialog
	bind:open={shareOpen}
	title={m.list_share_title({ name: list.name })}
	text={m.list_share_text()}
	owner={list.owner}
	members={list.members}
	pending={list.pending}
	invite={(userId) => inviteToList(list.id, userId)}
	remove={(userId) => removeListMember(list.id, userId)}
	apply={(request, onfail) => lst.apply(request, undefined, onfail)}
	ongone={failList}
/>

<ListImportDialog
	bind:open={importOpen}
	bind:withAi={importWithAi}
	mode={{ kind: 'add', list }}
	ondone={imported}
/>

<ItemSheet
	bind:open={sheetOpen}
	row={sheetRow}
	plans={sheetPlans}
	department={sheetDepartment}
	onpick={pickDepartment}
	onremove={removeSheetRow}
/>
