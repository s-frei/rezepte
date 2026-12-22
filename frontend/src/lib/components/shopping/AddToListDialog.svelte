<script lang="ts">
	import ShoppingBasket from '@lucide/svelte/icons/shopping-basket';
	import { Dialog } from 'bits-ui';
	import { toast } from 'svelte-sonner';
	import { untrack } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { isSignedOut } from '#lib/api/client.js';
	import type { IngredientGroup, LinkedContent } from '#lib/api/recipes.js';
	import {
		addRecipeToList,
		createShoppingList,
		getShoppingList,
		type ShoppingList,
		type ShoppingSummary
	} from '#lib/api/shopping.js';
	import DotLine from '#lib/components/ui/DotLine.svelte';
	import ResponsiveDialog from '#lib/components/ui/ResponsiveDialog.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Skeleton from '#lib/components/ui/Skeleton.svelte';
	import LinkGone from '#lib/components/recipe/LinkGone.svelte';
	import ServingsStepper from '#lib/components/recipe/ServingsStepper.svelte';
	import LinkedGroup from '#lib/components/shopping/LinkedGroup.svelte';
	import ListPicker from '#lib/components/shopping/ListPicker.svelte';
	import PickRow from '#lib/components/shopping/PickRow.svelte';
	import { isChecked } from '#lib/recipe/checked.svelte.js';
	import {
		beyondNeed,
		forRecipes,
		linkOf,
		linkTitle,
		needIsTyped,
		neededServings,
		readServings,
		servingsLabel,
		typedNeed
	} from '#lib/recipe/links.js';
	import { clampServings } from '#lib/recipe/servings.js';
	import {
		hostLines,
		countLines,
		hostsOf,
		linkedAdd,
		ownKeys,
		pickKey,
		pickedRefs,
		preselected,
		preselectedOf,
		type Host
	} from '#lib/shopping/add.js';
	import { refusalAt } from '#lib/shopping/fail.js';
	import { changedText, toastLine, undoGrowth, whole } from '#lib/shopping/growth.js';
	import { LAST_LIST, listHref } from '#lib/shopping/href.js';
	import { join, listAmount } from '#lib/shopping/join.js';
	import { ListBlocks } from '#lib/shopping/list-blocks.svelte.js';
	import { load, save } from '#lib/storage.js';
	import { m } from '#lib/paraglide/messages.js';
	import { foldNames } from '#lib/user/holders.js';
	import { check } from '#lib/validation/check.js';
	import { rules } from '#lib/validation/fields.js';
	import type { Problem } from '#lib/validation/rule.js';
	import { scrollFades } from '#lib/ui/scroll-fades.svelte.js';
	import { undoable } from '#lib/ui/undo.js';
	import { glideHeight, unfold } from '#lib/ui/unfold.svelte.js';

	let {
		open = $bindable(false),
		recipeId,
		groups,
		linked = [],
		baseServings,
		servings,
		title
	}: {
		open?: boolean;
		recipeId: string;
		groups: IngredientGroup[];
		/** The recipes its lines link: each a group of its own ingredients. */
		linked?: LinkedContent[];
		baseServings: number;
		/** The reader's servings; the dialog starts there, unless the list misses some of this recipe. */
		servings: number;
		/** The recipe's title, shown under the dialog's own. */
		title?: string;
	} = $props();

	let lists = $state<ShoppingSummary[]>([]);
	let loadFailed = $state(false);
	let listId = $state('');
	let showNew = $state(false);
	let newName = $state('');
	/** The server's refusal of the new name, until it is changed. */
	let nameProblem = $state<Problem | null>(null);
	/** The servings the reader set in the dialog, by list, as each may miss others; '' is a new one. */
	const touched = new SvelteMap<string, number>();
	// A fresh start on every opening: the reader's servings, what the recipe
	// page has not ticked off, and the lists as they are now. Before
	// `ListBlocks`, whose effect would else ask for the last opening's list.
	$effect(() => {
		if (!open) return;
		untrack(start);
	});
	const target = $derived(showNew ? '' : listId);
	const listed = new ListBlocks(() => (open ? target : ''));
	// Of the list whose blocks stand, so that both change at once.
	const set = $derived(touched.get(listed.list) ?? null);
	const chosen = $derived(set ?? clampServings(servings));
	let saving = $state(false);
	/** Picked lines of the recipe's own, by `pickKey`. */
	const picked = new SvelteSet<string>();
	/** Picked ingredients per linked recipe. */
	const linkedPicks = new SvelteMap<string, SvelteSet<string>>();
	/** Linked recipes to buy as whole recipes, while the need is not whole anyway. */
	const wholes = new SvelteSet<string>();
	const hosts = $derived(hostsOf(groups, linked));
	/** What the picked list misses of this recipe is not known yet. */
	const waiting = $derived(!showNew && !loadFailed && (!listId || listed.list !== listId));
	/** Held back until it is known what the list has of the linked recipes. */
	const held = $derived(hosts.length > 0 && !showNew && !loadFailed && listed.unknown(listId));
	let frame = $state<HTMLElement>();
	glideHeight(
		() => frame,
		() => held
	);
	glideHeight(
		() => frame,
		() => listed.list,
		{ grows: true }
	);
	let caption = $state<HTMLElement>();
	glideHeight(
		() => caption,
		() => listed.list
	);
	// Each recipe by itself: a tick in one leaves the rows of the others alone.
	const linkedGroups = $derived.by(() =>
		hosts.map((host) => {
			const { id, servings: batch } = host.recipe;
			const picks = $derived(linkedPicks.get(id) ?? new Set<string>());
			const joined = $derived(
				join(
					hostLines(host),
					picks,
					neededServings(groups, host.recipe, baseServings, chosen),
					batch,
					wholes.has(id),
					listed.of(id),
					needIsTyped(groups, host.recipe, baseServings, chosen)
				)
			);
			return {
				...host,
				get picks() {
					return picks;
				},
				get join() {
					return joined;
				}
			};
		})
	);
	/** The group a line opens; null for a line whose recipe an earlier one opened, undefined for a plain one. */
	function groupAt(key: string) {
		const group = linkedGroups.find((l) => l.keys.includes(key));
		return group && group.keys[0] !== key ? null : group;
	}
	const own = $derived(ownKeys(groups, hosts));
	const { selected: count, total } = $derived(
		countLines(
			linkedGroups.map((l) => l.join),
			own,
			picked
		)
	);
	// The recipe on the picked list already: adding again adds its amounts to the ones there.
	const already = $derived(
		!!lists.find((l) => l.id === listed.list)?.recipes.some((r) => r.recipeId === recipeId)
	);
	/** A line that links a recipe is picked while any of that recipe's is. */
	const going = $derived(linkedGroups.filter((l) => l.picks.size > 0));
	// What recipes on the list need of this one. The service covers all they
	// miss first, unless this one brings linked recipes along itself, and only
	// whole servings beyond that are an entry of its own (`addRecipe` in
	// service/internal/shopping/service.go).
	const holders = $derived(listed.holders(recipeId));
	const missing = $derived(going.length === 0 ? holders.missing : 0);
	/** The fewest to ask for: what is missing as the line below the list reads, in whole servings. */
	const least = $derived(
		missing > 0 ? clampServings(Math.ceil(readServings(missing, holders.typed) - 1e-6)) : 0
	);
	/** The servings asked for: until the reader sets them, just those that are missing, else the page's. */
	const asked = $derived(least > 0 ? Math.max(set ?? least, least) : chosen);
	const { servings: sent, beyond } = $derived(beyondNeed(asked, missing, holders.typed));
	/** The servings that go on the list. */
	const lands = $derived(missing + beyond);
	const holderLine = $derived.by(() => {
		if (missing > 0) {
			const titles = [...new Set(holders.titles)];
			const need = servingsLabel(missing, holders.typed);
			return titles.length === 1
				? m.link_missing_one({ title: titles[0], need })
				: m.link_missing({ titles: foldNames(titles), need });
		}
		const { block, extra } = holders;
		if (!block) return;
		const there = {
			have: servingsLabel(block.bought, typedNeed(block.for)),
			for: forRecipes(block.for.map((f) => f.title))
		};
		return extra > 0 ? m.link_covered_extra({ ...there, extra }) : m.link_covered(there);
	});
	/** What goes on that the list does not have yet; the rest only grows there. */
	const added = $derived(
		linkedGroups.reduce(
			(sum, l) => sum + l.join.lines.filter((i) => !i.locked && l.join.picked.has(i.key)).length,
			missing > 0 && beyond === 0
				? [...picked].filter((key) => !listed.of(recipeId)?.items[key]).length
				: picked.size
		)
	);
	const canSubmit = $derived(
		// A recipe whose linked ones the list has enough of adds nothing but its need.
		(count > 0 || going.length > 0) &&
			!loadFailed &&
			(showNew ? !!newName.trim() : !!listId) &&
			!waiting &&
			!saving
	);

	function start() {
		touched.clear();
		listId = '';
		showNew = false;
		newName = '';
		nameProblem = null;
		wholes.clear();
		pick(
			preselected(recipeId, groups, isChecked).filter((key) => own.includes(key)),
			(host) => preselectedOf(host, recipeId, isChecked)
		);
	}

	function allPicked() {
		return count === total && going.length === linkedGroups.length;
	}

	/** Starts the picks over: these lines of the recipe's own, and these of each linked recipe. */
	function pick(own: string[], of: (host: Host) => string[]) {
		picked.clear();
		for (const key of own) picked.add(key);
		linkedPicks.clear();
		for (const host of hosts) linkedPicks.set(host.recipe.id, new SvelteSet(of(host)));
	}

	function toggleAll() {
		if (allPicked()) pick([], () => []);
		else pick(own, (host) => hostLines(host).map((l) => l.key));
	}

	function pickLinked(group: (typeof linkedGroups)[number], on: boolean, keys?: string[]) {
		// From what shows as picked: a locked line is, whatever the reader ticked.
		const set = new SvelteSet(keys ? group.join.picked : []);
		for (const key of keys ?? hostLines(group).map((l) => l.key)) {
			if (on) set.add(key);
			else set.delete(key);
		}
		linkedPicks.set(group.recipe.id, set);
	}

	/** A list made for an add that then failed: picked, so the retry goes to it and makes no second one. */
	function keep(created: ShoppingList) {
		lists = [
			{
				id: created.id,
				name: created.name,
				openCount: 0,
				doneCount: 0,
				recipes: [],
				updatedAt: created.updatedAt,
				owner: created.owner,
				members: [],
				updatedBy: null
			},
			...lists
		];
		listId = created.id;
		if (set !== null) touched.set(created.id, set);
		touched.delete('');
		showNew = false;
		newName = '';
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		// A name over its limit shows its bubble already; nothing is sent.
		if (!canSubmit || (showNew && check(newName, rules.shopping.listName))) return;
		saving = true;
		let created: ShoppingList | undefined;
		try {
			let to = listId;
			let name = lists.find((l) => l.id === listId)?.name ?? '';
			let before: ShoppingList;
			if (showNew) {
				// The dialog stays on the name: turning to the new list would read it.
				created = await createShoppingList(newName.trim());
				before = created;
				to = created.id;
				name = created.name;
			} else before = await getShoppingList(to);
			const n = added;
			const extra = missing > 0 && beyond > 0 ? whole(m.add_to_list_extra({ count: beyond })) : '';
			const after = await addRecipeToList(to, {
				recipeId,
				servings: sent,
				ingredients: pickedRefs(groups, new Set([...picked, ...going.flatMap((l) => l.keys)])),
				linked: going.flatMap((l) => linkedAdd(l.recipe.id, l.join))
			});
			save(LAST_LIST, to);
			open = false;
			const changed = changedText([[before, after]], missing > 0 ? recipeId : undefined);
			const said =
				n === 0 ? '' : n === 1 ? m.add_to_list_added_one() : m.add_to_list_added({ count: n });
			const parts = toastLine(said, ...changed, extra);
			toast.success(DotLine, {
				componentProps: {
					parts: parts.length > 0 ? parts : [m.add_to_list_grown({ list: name })]
				},
				// What grew or opened again is another recipe's: that can be taken back.
				...(changed.length > 0
					? undoable(
							() =>
								void undoGrowth(before, after, (e) => e.recipeId === recipeId).catch((error) => {
									if (!isSignedOut(error)) toast.error(m.list_action_error());
								})
						)
					: { action: { label: m.add_to_list_open(), onClick: () => goto(listHref(to)) } })
			});
		} catch (error) {
			// Only the new list's own refusal is the name's; the add after it is not.
			nameProblem =
				showNew && !created ? refusalAt(error, 'name', rules.shopping.listName, newName) : null;
			if (created) keep(created);
			if (!isSignedOut(error) && !nameProblem) toast.error(m.add_to_list_error());
		} finally {
			saving = false;
		}
	}

	const label = 'eyebrow text-text-muted';
</script>

{#snippet body()}
	<Dialog.Title class="font-display text-heading font-medium">{m.add_to_list_title()}</Dialog.Title>
	{#if title}<p class="mt-2 text-body text-text-muted">{title}</p>{/if}
	<div class="mt-5 space-y-5">
		<ListPicker
			bind:lists
			bind:listId
			bind:newName
			bind:creating={showNew}
			bind:failed={loadFailed}
			prefer={[load(LAST_LIST)]}
			problem={nameProblem}
			onname={() => (nameProblem = null)}
		>
			{#if holderLine || already}
				<div transition:unfold>
					<p
						bind:this={caption}
						class="overflow-clip pt-1.5 text-caption text-pretty break-words hyphenate-words text-text-muted"
					>
						{holderLine ?? m.add_to_list_already()}
					</p>
				</div>
			{/if}
		</ListPicker>
		<div class="flex items-center justify-between">
			<span class={label}>{m.add_to_list_servings()}</span>
			<ServingsStepper
				value={asked}
				min={least}
				ground="dialog"
				{waiting}
				unknown={waiting && !listed.list}
				onchange={(next) => touched.set(target, clampServings(next))}
			/>
		</div>
		<div>
			<div class="mb-2 flex flex-wrap items-baseline justify-between gap-x-4">
				<span class="{label} text-balance"
					>{total === 0 || held
						? m.recipe_ingredients()
						: total === 1
							? m.add_to_list_ingredients_one({ selected: count })
							: m.add_to_list_ingredients({ selected: count, total })}</span
				>
				<Button variant="text" size="sm" class="ml-auto" onclick={toggleAll}>
					{allPicked() ? m.add_to_list_select_none() : m.add_to_list_select_all()}
				</Button>
			</div>
			<!-- The frame is rounded and clips; on a computer the ingredients scroll
			     inside its padding, so the scrollbar runs on the straight part of the
			     edge (as SearchBar's list). -->
			<div
				bind:this={frame}
				aria-busy={held}
				class="scroll-fades relative overflow-hidden rounded-2xl border border-border bg-surface-elevated px-1.5 py-2 [--fade-bottom:0.5rem] [--fade-top:0.5rem]"
			>
				{#if held}<Skeleton class="absolute inset-0" />{/if}
				<!-- A new start once the list is known: nothing folds from what was a guess. -->
				{#key held}
					<div
						{@attach scrollFades()}
						class="px-2.5 md:max-h-[40dvh] md:overflow-y-auto md:overscroll-contain {held
							? 'invisible'
							: ''}"
					>
						{#each groups as group, g (g)}
							<!-- A heading with nothing but a recipe an earlier line opened stays out. -->
							{#if group.name && !group.ingredients.every((_, i) => groupAt(pickKey(g, i)) === null)}
								<h3
									class="mt-3 mb-1 font-display text-body-lg font-medium text-primary italic first:mt-1"
								>
									{group.name}
								</h3>
							{/if}
							{#each group.ingredients as ingredient, i (i)}
								{@const key = pickKey(g, i)}
								{@const link = groupAt(key)}
								{#if link}
									{@const { id, title } = link.recipe}
									<LinkedGroup
										{title}
										join={link.join}
										picked={link.picks.size > 0}
										onpick={(on, keys) => pickLinked(link, on, keys)}
										onwhole={(on) => (on ? wholes.add(id) : wholes.delete(id))}
									/>
								{:else if link === undefined}
									{@const linkage = linkOf(ingredient, linked)}
									{@const name = linkTitle(ingredient, linkage)}
									<PickRow
										picked={picked.has(key)}
										label={name}
										onpick={(on) => (on ? picked.add(key) : picked.delete(key))}
										class="border-b border-dashed border-border last:border-b-0"
									>
										{listAmount(ingredient, baseServings, lands)}
										{name}
										{#if linkage && !linkage.recipe}<LinkGone />{/if}
									</PickRow>
								{/if}
							{/each}
						{/each}
					</div>
				{/key}
			</div>
			<p class="mt-2 text-caption text-text-muted">{m.add_to_list_hint()}</p>
		</div>
	</div>
{/snippet}

{#snippet footer()}
	<Button variant="cancel" onclick={() => (open = false)}>{m.common_cancel()}</Button>
	<Button
		type="submit"
		busy={saving}
		disabled={!canSubmit}
		class="min-w-0 max-md:h-auto! max-md:min-h-11 max-md:max-w-full max-md:py-2 max-md:text-center max-md:text-balance max-md:whitespace-normal!"
	>
		<ShoppingBasket class="size-4 shrink-0 max-[340px]:hidden" aria-hidden="true" />
		{added === 0 && (count > 0 || going.length > 0) ? m.add_to_list_grow() : m.add_to_list_submit()}
	</Button>
{/snippet}

<ResponsiveDialog bind:open onsubmit={submit} actions="mt-6" {body} {footer} />
