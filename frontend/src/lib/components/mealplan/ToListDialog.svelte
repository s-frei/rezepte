<script lang="ts">
	import { refusedWith } from '#lib/validation/server-errors.js';
	import CalendarDays from '@lucide/svelte/icons/calendar-days';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import House from '@lucide/svelte/icons/house';
	import ShoppingBasket from '@lucide/svelte/icons/shopping-basket';
	import { parseDate, type DateValue } from '@internationalized/date';
	import { Dialog, RangeCalendar, type DateRange } from 'bits-ui';
	import { tick, untrack } from 'svelte';
	import { on } from 'svelte/events';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { toast } from 'svelte-sonner';
	import { goto } from '$app/navigation';
	import { isSignedOut } from '#lib/api/client.js';
	import {
		getEntryShoppingPreview,
		getPlan,
		getShoppingPreview,
		putPlanOnList,
		setStaple,
		type PlanEntry,
		type PreviewEntry,
		type PreviewIngredient,
		type PreviewLinked,
		type ShoppingPreview
	} from '#lib/api/mealplan.js';
	import { getShoppingList, type ShoppingSummary } from '#lib/api/shopping.js';
	import DotLine from '#lib/components/ui/DotLine.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Checkbox from '#lib/components/ui/Checkbox.svelte';
	import ResponsiveDialog from '#lib/components/ui/ResponsiveDialog.svelte';
	import LinkGone from '#lib/components/recipe/LinkGone.svelte';
	import LinkMark from '#lib/components/recipe/LinkMark.svelte';
	import LinkedGroup from '#lib/components/shopping/LinkedGroup.svelte';
	import ListPicker from '#lib/components/shopping/ListPicker.svelte';
	import PickRow from '#lib/components/shopping/PickRow.svelte';
	import Skeleton from '#lib/components/ui/Skeleton.svelte';
	import Switch from '#lib/components/ui/Switch.svelte';
	import type { PlanState } from '#lib/mealplan/plan-state.svelte.js';
	import { dayLabel, dayNames, spanLabel } from '#lib/mealplan/week.js';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { servingsLabel, typedNeed } from '#lib/recipe/links.js';
	import { countLines, linkedAdd, pickKey } from '#lib/shopping/add.js';
	import { refusalAt } from '#lib/shopping/fail.js';
	import { changedText, toastLine, undoGrowth } from '#lib/shopping/growth.js';
	import { LAST_LIST, listHref } from '#lib/shopping/href.js';
	import { byListName, quotedList } from '#lib/shopping/plan-ref.js';
	import { join, listAmount, type GroupLine } from '#lib/shopping/join.js';
	import { ListBlocks } from '#lib/shopping/list-blocks.svelte.js';
	import { load, save } from '#lib/storage.js';
	import { jumpTo } from '#lib/ui/reveal.js';
	import { undoable } from '#lib/ui/undo.js';
	import { glideHeight, unfold } from '#lib/ui/unfold.svelte.js';
	import { check } from '#lib/validation/check.js';
	import { rules } from '#lib/validation/fields.js';
	import type { Problem } from '#lib/validation/rule.js';

	/**
	 * "Put on the list": the days (the ones in view from today on, or all of
	 * them when they lie ahead; none when they are gone by), optionally the tray, the list, and per
	 * recipe its ingredients - all picked but the plan's staples. Recipes on
	 * a list the reader can open already are left out and counted in one
	 * line; the server skips them too. A changed range or tray refetches the
	 * preview, and a recipe kept in it keeps the reader's picks. A recipe they
	 * link stands below them once ("Dazu"), for all that need it.
	 *
	 * `only`: one entry, from its ⋯. No days; its ingredients open and its
	 * recipe always picked; the lists it is on already are left out of the
	 * choice, and the server puts it on another list too (`alsoListed`).
	 */
	let {
		open = $bindable(false),
		week,
		range,
		weekly = false,
		today,
		only = null
	}: {
		open?: boolean;
		week: PlanState;
		/** The days in view: a phone's week, the strip's window. */
		range: { from: string; to: string };
		/** The days are a phone's week: gone by, "Diese Woche ist vorbei"; else "Diese Tage". */
		weekly?: boolean;
		today: string;
		only?: PlanEntry | null;
	} = $props();

	const LAST_PLAN_LIST = 'rezepte:last-plan-list';
	const uid = $props.id();
	const locale = getLocale();
	const plan = $derived(week.plan);

	/** The days asked for, both ends included; the calendar's own value runs ahead while half picked. */
	let span = $state({ from: '', to: '' });
	let calendar = $state<DateRange>({ start: undefined, end: undefined });
	let picking = $state(false);
	let tray = $state(false);

	let lists = $state<ShoppingSummary[]>([]);
	let listsFailed = $state(false);
	let listId = $state('');
	let showNew = $state(false);
	let newName = $state('');
	/** The reader typed a name; until then it follows the days ("Einkauf 23.–29. Nov."). */
	let named = $state(false);
	/** The server's refusal of the new name, until it is changed. */
	let nameProblem = $state<Problem | null>(null);

	let entries = $state<PreviewEntry[]>([]);
	/** The recipes the entries link, each once. */
	let linked = $state<PreviewLinked[]>([]);
	let previewLoaded = $state(false);
	/** Why the preview is missing: the request failed, or the days span too far (a 422). */
	let previewFailed = $state<'' | 'error' | 'range'>('');
	/** A changed range, tray or staple is being fetched: the recipes shown are the old ones. */
	let refreshing = $state(false);
	/**
	 * Picked ingredients per entry and per linked recipe, by their ids; one with
	 * none stays off the list. An entry's line that links a recipe is picked
	 * only while that recipe has picks, and the other way around (`settle`).
	 */
	const picks = new SvelteMap<string, SvelteSet<string>>();
	/** Linked recipes to buy as whole recipes, while the need is not whole anyway. */
	const wholes = new SvelteSet<string>();
	/** Linked recipes the reader took off: ticking a recipe that links one does not bring it back. */
	const dropped = new SvelteSet<string>();
	const expanded = new SvelteSet<string>();
	let saving = $state(false);

	const keyOf = (i: PreviewIngredient) => pickKey(i.group, i.index);
	const idOf = (of: PreviewEntry | PreviewLinked) => ('entryId' in of ? of.entryId : of.recipeId);

	/** An entry's rows: a recipe two of its lines link is one row, as `for` adds the two up. */
	const linesOf = (entry: PreviewEntry) =>
		entry.ingredients.filter(
			(ing, i, all) =>
				!linked.some((l) => l.recipeId === ing.linkedRecipeId) ||
				all.findIndex((other) => other.linkedRecipeId === ing.linkedRecipeId) === i
		);

	/** Tray recipes the switch would add: on no list the reader can open yet. */
	const trayRecipes = $derived(
		plan.entries.filter((e) => e.day === null && e.recipeId && e.lists.length === 0).length
	);
	const fresh = $derived(only ? entries : entries.filter((e) => !e.alreadyListed));
	// A fresh start on every opening. Before `ListBlocks`, whose effect would
	// else ask for the last opening's list.
	$effect(() => {
		if (!open) return;
		untrack(start);
	});
	const blocks = new ListBlocks(() => (open && !showNew && linked.length > 0 ? listId : ''));
	const blocksWanted = $derived(linked.length > 0 && !showNew && !listsFailed);
	/** The recipes are held back until it is known what the list has of the linked ones. */
	const held = $derived(blocksWanted && blocks.unknown(listId));
	let frame = $state<HTMLElement>();
	glideHeight(
		() => frame,
		() => !previewLoaded || held
	);
	/**
	 * What goes with the recipes: per linked recipe who needs it, and how much
	 * of it that takes. Each by itself: a tick in one leaves the rows of the
	 * others alone.
	 */
	const along = $derived.by(() =>
		linked.map((l) => {
			const lines = l.ingredients.map((i) => ({
				key: keyOf(i),
				name: i.name,
				quantity: i.quantity ?? null,
				unit: i.unit ?? null,
				linkedAs: i.linkedAs,
				staple: i.staple
			}));
			const needed = $derived(l.for.filter((f) => needs(f.entryId, l.recipeId)));
			const joined = $derived.by(() => {
				// Off the list, it still says what it would be for.
				const uses = needed.length > 0 ? needed : l.for;
				return join(
					lines,
					picks.get(l.recipeId) ?? new Set(),
					uses.reduce((sum, f) => sum + f.need, 0),
					l.batch,
					wholes.has(l.recipeId),
					blocks.of(l.recipeId),
					typedNeed(uses)
				);
			});
			return {
				...l,
				get needed() {
					return needed.length > 0;
				},
				get join() {
					return joined;
				}
			};
		})
	);
	const alongOf = (ing: PreviewIngredient) => along.find((l) => l.recipeId === ing.linkedRecipeId);
	const alongCount = $derived(countLines(along.map((l) => l.join)));
	const listed = $derived(only ? [] : entries.filter((e) => e.alreadyListed));
	const chosen = $derived(fresh.filter((e) => (picks.get(e.entryId)?.size ?? 0) > 0));
	const canSubmit = $derived(
		chosen.length > 0 &&
			!listsFailed &&
			previewLoaded &&
			!previewFailed &&
			!refreshing &&
			(showNew ? !!newName.trim() : !!listId) &&
			(!blocksWanted || blocks.list === listId) &&
			!saving
	);

	/** The lists the one entry is on with items; a cleared block can be filled again. */
	const onLists = $derived(only ? only.lists.filter((l) => !l.cleared) : []);

	/** "2 recipes are already on “Weekly shop” and “Market”": every list the shown week says they are on. */
	const alreadyLine = $derived.by(() => {
		if (only)
			return onLists.length > 0
				? m.plan_to_list_one_already({
						names: quotedList(byListName(onLists).map((l) => l.name))
					})
				: '';
		const count = listed.length;
		if (count === 0) return '';
		// Every list they are on, not only the first of each.
		const names = new Set(
			listed.flatMap(
				(e) => plan.entries.find((p) => p.id === e.entryId)?.lists.map((l) => l.name) ?? []
			)
		);
		if (names.size > 0) {
			const all = quotedList([...names].sort((a, b) => a.localeCompare(b, locale)));
			return count === 1
				? m.plan_to_list_already_named_one({ names: all })
				: m.plan_to_list_already_named({ count, names: all });
		}
		return count === 1 ? m.plan_to_list_already_one() : m.plan_to_list_already({ count });
	});

	const daysText = $derived(
		!span.from
			? m.plan_to_list_days_none()
			: span.from === span.to
				? dayLabel(span.from, locale)
				: `${dayLabel(span.from, locale)} – ${dayLabel(span.to, locale)}`
	);
	/** "Einkauf 23.–29. Nov." after the days; plain "Einkauf" when none are picked (the tray has no dates). */
	const listName = (from: string, to: string) =>
		from
			? m.plan_new_list_name({ span: spanLabel(from, to, locale) })
			: m.plan_new_list_name_undated();
	/** "Sa" in the shown week, "Mo 30. Nov." beyond it, "Irgendwann" on the tray. */
	function dayOf(day: string | null): string {
		if (day === null) return m.plan_tray();
		const names = dayNames(day, locale);
		return day >= range.from && day <= range.to ? names.weekday : `${names.weekday} ${names.date}`;
	}

	function start() {
		const sunday = range.to;
		// Days gone by start with none, as the badge counts none of them;
		// the calendar still picks some to cook again.
		const from = today > sunday ? '' : today >= range.from ? today : range.from;
		span = from ? { from, to: sunday } : { from: '', to: '' };
		calendar = from
			? { start: parseDate(from), end: parseDate(sunday) }
			: { start: undefined, end: undefined };
		picking = false;
		listId = '';
		showNew = false;
		// The tray's recipes on no list count in the button's badge: they are in from the start.
		tray = !only && trayRecipes > 0;
		named = false;
		nameProblem = null;
		newName = listName(from, sunday);
		picks.clear();
		wholes.clear();
		dropped.clear();
		expanded.clear();
		if (only) expanded.add(only.id);
		entries = [];
		linked = [];
		void loadPreview();
	}

	/** A preview without the entries on a day, and without what only those need. */
	function trayOnly({ entries, linked }: ShoppingPreview): ShoppingPreview {
		const kept = entries.filter((e) => e.day === null);
		return {
			entries: kept,
			linked: linked
				.map((l) => ({
					...l,
					for: l.for.filter((f) => kept.some((e) => e.entryId === f.entryId))
				}))
				.filter((l) => l.for.length > 0)
		};
	}

	/** What the server would put on a list; `keep` merges into the picks made so far. */
	let previewReq = 0;
	async function loadPreview(keep = false) {
		const mine = ++previewReq;
		if (!keep) previewLoaded = false;
		refreshing = keep;
		previewFailed = '';
		const before = new Map([...entries, ...linked].map((of) => [idOf(of), of.ingredients]));
		try {
			let answer = await (only
				? getEntryShoppingPreview(plan.id, only.id)
				: getShoppingPreview(plan.id, span.from ? span : range, tray));
			// No days: the tray alone. ponytail: the preview has no tray-only mode,
			// so this asks for the shown week (seven days) and drops its days; the
			// filter is the point, not a leftover. A tray-only mode if it grows.
			if (!only && !span.from) answer = trayOnly(answer);
			if (mine !== previewReq || !open) return;
			for (const of of [...answer.entries, ...answer.linked]) {
				const old = before.get(idOf(of));
				const set = picks.get(idOf(of));
				if (!old || !set) {
					// New in the range: everything but the staples.
					picks.set(idOf(of), new SvelteSet(of.ingredients.filter((i) => !i.staple).map(keyOf)));
					continue;
				}
				// Kept: the reader's picks stay, but a staple marked or cleared since follows.
				for (const ing of of.ingredients) {
					const was = old.find((o) => keyOf(o) === keyOf(ing));
					if (was && was.staple !== ing.staple) {
						if (ing.staple) set.delete(keyOf(ing));
						else set.add(keyOf(ing));
					}
				}
			}
			entries = answer.entries;
			linked = answer.linked;
			for (const l of linked) {
				if (staysOff(l)) setNeeded(l, false);
				else settle(l);
			}
			previewLoaded = true;
		} catch (error) {
			if (mine !== previewReq || !open) return;
			// Said in place, with its retry: recipes of the days before must not stay.
			// A range the server refuses gets no retry; other days are the way out.
			previewFailed = refusedWith(error, 'range_reversed', 'range_too_long') ? 'range' : 'error';
		} finally {
			if (mine === previewReq) refreshing = false;
		}
	}

	/** Escape in the open calendar folds it, before the dialog's own Escape (a document listener) sees it. */
	function foldOnEscape(node: HTMLElement) {
		return on(node, 'keydown', (event) => {
			if (event.key !== 'Escape') return;
			event.stopPropagation();
			// Every Escape handler inside a covering layer calls preventDefault()
			// (design-dialogs-and-sheets, Back and focus).
			event.preventDefault();
			picking = false;
			void tick().then(() => document.getElementById(`${uid}-days`)?.focus());
		});
	}

	/** The server's limit: 62 days, both ends counted. */
	const MAX_DAYS = 62;
	/** With one end picked, the days that would make the range too long. */
	const tooFar = (date: DateValue) =>
		!!calendar.start && !calendar.end && Math.abs(date.compare(calendar.start)) >= MAX_DAYS;

	function pickRange(next: DateRange) {
		calendar = next;
		if (!next.start || !next.end) return;
		span = { from: next.start.toString(), to: next.end.toString() };
		if (!named) newName = listName(span.from, span.to);
		picking = false;
		void loadPreview(true);
		// The calendar folds away; the keyboard lands on what opened it.
		void tick().then(() => document.getElementById(`${uid}-days`)?.focus());
	}

	/** Everything but the staples (all, when there is nothing else). */
	function wanted(ingredients: PreviewIngredient[]): string[] {
		const fresh = ingredients.filter((i) => !i.staple);
		return (fresh.length ? fresh : ingredients).map(keyOf);
	}

	/** A linked recipe off the list that only the reader brings back: all staples, or taken off. */
	const staysOff = (l: PreviewLinked) =>
		picks.get(l.recipeId)?.size === 0 &&
		(dropped.has(l.recipeId) || l.ingredients.every((i) => i.staple));

	function toggleRecipe(entry: PreviewEntry, on: boolean) {
		const off = linked.filter(staysOff).map((l) => l.recipeId);
		const own = entry.ingredients.filter((i) => !off.includes(i.linkedRecipeId ?? ''));
		// A recipe of nothing else would not tick at all.
		const keys = on ? wanted(own.length ? own : entry.ingredients) : [];
		picks.set(entry.entryId, new SvelteSet(keys));
		for (const l of linked) settle(l);
	}

	/** Remembers whether the reader took a linked recipe off or wants some of it. */
	function remember(l: PreviewLinked) {
		if (picks.get(l.recipeId)?.size) dropped.delete(l.recipeId);
		else dropped.add(l.recipeId);
	}

	function toggle(id: string, keys: string[], on: boolean) {
		const set = picks.get(id);
		for (const key of keys) {
			if (on) set?.add(key);
			else set?.delete(key);
		}
	}

	/** An entry's lines that link the recipe; two are picked and dropped together. */
	const linkKeys = (entry: PreviewEntry | undefined, recipeId: string) =>
		entry?.ingredients.filter((i) => i.linkedRecipeId === recipeId).map(keyOf) ?? [];

	/** Whether the entry's line that links the recipe is picked. */
	function needs(entryId: string, recipeId: string): boolean {
		const entry = entries.find((e) => e.entryId === entryId);
		return linkKeys(entry, recipeId).some((key) => picks.get(entryId)?.has(key));
	}

	/** Picks or drops the line that links the recipe in the entries that have one. */
	function setNeeded(l: PreviewLinked, on: boolean) {
		for (const entry of entries) toggle(entry.entryId, linkKeys(entry, l.recipeId), on);
	}

	/** Brings a linked recipe's picks in line with the entries' lines that link it. */
	function settle(l: PreviewLinked) {
		const set = picks.get(l.recipeId);
		if (!l.for.some((f) => needs(f.entryId, l.recipeId))) set?.clear();
		else if (set?.size === 0) toggle(l.recipeId, wanted(l.ingredients), true);
	}

	function toggleIngredient(entry: PreviewEntry, ing: PreviewIngredient, on: boolean) {
		const l = linked.find((l) => l.recipeId === ing.linkedRecipeId);
		toggle(entry.entryId, l ? linkKeys(entry, l.recipeId) : [keyOf(ing)], on);
		if (!l) return;
		settle(l);
		remember(l);
	}

	/**
	 * Picks ingredients of a linked recipe: with the last one gone no entry
	 * needs it, and with the first one back the picked entries do again (all
	 * that link it, when none is picked).
	 */
	function toggleLinked(l: PreviewLinked, keys: string[], on: boolean) {
		// From what shows as picked: a locked line is, whatever the reader ticked.
		const shown = along.find((a) => a.recipeId === l.recipeId)?.join.picked ?? [];
		toggle(l.recipeId, [...shown], true);
		toggle(l.recipeId, keys, on);
		remember(l);
		if (picks.get(l.recipeId)?.size === 0) return setNeeded(l, false);
		if (l.for.some((f) => needs(f.entryId, l.recipeId))) return;
		const uses = entries.filter((e) => l.for.some((f) => f.entryId === e.entryId));
		const going = uses.filter((e) => picks.get(e.entryId)?.size);
		for (const entry of going.length > 0 ? going : uses)
			toggle(entry.entryId, linkKeys(entry, l.recipeId), true);
	}

	/** Stops a jump to a linked recipe still waiting to light it. */
	let stopJump: (() => void) | undefined;
	$effect(() => {
		if (open) return () => stopJump?.();
	});
	/** From a line that links a recipe down to that recipe's ingredients. */
	function showLinked(recipeId: string) {
		const group = document.getElementById(`${uid}-along-${recipeId}`);
		if (!group) return;
		stopJump?.();
		stopJump = jumpTo(
			group,
			group.querySelector('[data-group-fold]') ?? group.querySelector('[role=checkbox], input')
		);
	}

	let stapling = $state('');
	/** `id`: the entry or the linked recipe the ingredient stands in. */
	async function toggleStaple(id: string, ing: Pick<GroupLine, 'key' | 'name' | 'staple'>) {
		const next = !ing.staple;
		stapling = `${id}/${ing.key}`;
		try {
			await setStaple(plan.id, ing.name, next);
			// The row as shown now - a range refetch may have replaced it meanwhile
			// - at once; the same ingredient in the other recipes with the refetch,
			// which also supersedes one still in flight.
			const row = [...entries, ...linked]
				.find((of) => idOf(of) === id)
				?.ingredients.find((i) => keyOf(i) === ing.key);
			if (row) {
				row.staple = next;
				const l = linked.find((l) => l.recipeId === id);
				if (l) toggleLinked(l, [ing.key], !next);
				else toggle(id, [ing.key], !next);
			}
			await loadPreview(true);
		} catch (error) {
			if (!isSignedOut(error)) toast.error(m.plan_entry_error());
		} finally {
			stapling = '';
		}
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		// A name over its limit shows its bubble already; nothing is sent.
		if (!canSubmit || (showNew && check(newName, rules.plan.newListName))) return;
		saving = true;
		const before = showNew ? null : await getShoppingList(listId).catch(() => null);
		const name = showNew ? newName.trim() : (lists.find((l) => l.id === listId)?.name ?? '');
		const count = chosen.length;
		const request = putPlanOnList(
			plan.id,
			{
				...(showNew ? { newListName: name } : { listId }),
				...(only ? { alsoListed: true } : {}),
				picks: chosen.map((e) => ({
					entryId: e.entryId,
					ingredients: e.ingredients
						.filter((i) => picks.get(e.entryId)?.has(keyOf(i)))
						.map(({ group, index }) => ({ group, index }))
				})),
				linked: along.filter((l) => l.needed).flatMap((l) => linkedAdd(l.recipeId, l.join))
			},
			week.range
		);
		const done = await week.apply(
			request.then((answer) => answer.plan),
			undefined,
			(error) => {
				nameProblem = refusalAt(error, 'newListName', rules.plan.newListName, newName);
				if (!isSignedOut(error) && !nameProblem) toast.error(m.plan_to_list_error());
			}
		);
		saving = false;
		if (!done) return;
		const { listId: target } = await request;
		save(LAST_PLAN_LIST, target);
		save(LAST_LIST, target);
		open = false;
		const after = before && (await getShoppingList(target).catch(() => null));
		const changed = before && after ? changedText([[before, after]]) : [];
		const added = new Set(chosen.map((e) => e.entryId));
		const said =
			count === 1
				? m.plan_to_list_added_one({ list: name })
				: m.plan_to_list_added({ count, list: name });
		toast.success(DotLine, {
			componentProps: { parts: toastLine(said, ...changed) },
			// What grew or opened again was there before: that can be taken back.
			...(before && after && changed.length > 0
				? undoable(
						() =>
							void week.apply(
								undoGrowth(before, after, (e) => added.has(e.planEntryId ?? '')).then(() =>
									getPlan(plan.id, week.range)
								),
								undefined,
								(error) => {
									if (!isSignedOut(error)) toast.error(m.plan_to_list_error());
								}
							)
					)
				: { action: { label: m.add_to_list_open(), onClick: () => goto(listHref(target)) } })
		});
	}

	const label = 'eyebrow text-text-muted';
	const field =
		'flex min-h-11 w-full items-center gap-2.5 rounded-md border border-border bg-surface-elevated px-4 py-1.5 text-left text-body-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
	const navButton =
		'flex size-11 items-center justify-center rounded-full text-text-muted hover-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary md:size-9';
</script>

{#snippet retry(text: string, again: () => void)}
	<button type="button" onclick={again} class="{field} justify-between text-text-muted">
		<span class="min-w-0 text-caption leading-tight">{text}</span>
		<span
			class="shrink-0 pl-3 font-semibold whitespace-nowrap text-accent-foreground dark:text-primary"
			>{m.add_to_list_retry()}</span
		>
	</button>
{/snippet}

<!-- "Haben wir immer" at the end of an ingredient's row; `id` as in `toggleStaple`. -->
{#snippet house(id: string, ing: Pick<GroupLine, 'key' | 'name' | 'staple'>)}
	<button
		type="button"
		aria-label={m.plan_staple_toggle({ name: ing.name })}
		aria-pressed={ing.staple}
		title={m.plan_staple()}
		disabled={stapling !== ''}
		onclick={() => toggleStaple(id, ing)}
		class="flex size-11 shrink-0 items-center justify-center rounded-full hover-tint transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60 md:size-10 {ing.staple
			? 'text-primary'
			: 'text-text-muted'}"
	>
		<House
			class="size-4"
			fill={ing.staple ? 'currentColor' : 'none'}
			fill-opacity={ing.staple ? 0.18 : 0}
			aria-hidden="true"
		/>
	</button>
{/snippet}

{#snippet body()}
	<Dialog.Title class="font-display text-heading font-medium"
		>{!only
			? m.plan_to_list()
			: onLists.length > 0
				? m.plan_to_list_one_title_another()
				: m.plan_to_list_one_title()}</Dialog.Title
	>
	{#if only}
		<!-- The recipe below names the meal; said once for assistive technology. -->
		<Dialog.Description class="sr-only">{only.title} · {dayOf(only.day)}</Dialog.Description>
	{/if}
	<div class="mt-5 space-y-5">
		{#if !only}
			<div>
				<span id="{uid}-days-label" class="mb-2 block {label}">{m.plan_to_list_days()}</span>
				<button
					id="{uid}-days"
					type="button"
					aria-labelledby="{uid}-days-label {uid}-days-value"
					aria-expanded={picking}
					aria-controls="{uid}-calendar"
					onclick={() => (picking = !picking)}
					class={field}
				>
					<CalendarDays class="size-4 shrink-0 text-text-muted" aria-hidden="true" />
					<span id="{uid}-days-value" class="min-w-0 flex-1 font-medium">{daysText}</span>
					<ChevronDown
						class="size-4 shrink-0 text-text-muted transition-transform {picking
							? 'rotate-180'
							: ''}"
						aria-hidden="true"
					/>
				</button>
				{#if picking}
					<!-- Each day is a seventh of the width: at 320px that is 40px, a
				     row of adjoining targets with no gap to miss into. -->
					<div {@attach foldOnEscape}>
						<RangeCalendar.Root
							id="{uid}-calendar"
							value={calendar}
							placeholder={calendar.start ?? parseDate(range.from)}
							onValueChange={pickRange}
							isDateDisabled={tooFar}
							weekStartsOn={1}
							{locale}
							fixedWeeks
							weekdayFormat="short"
							class="mt-2 rounded-2xl border border-border bg-surface-elevated p-2"
						>
							{#snippet children({ months, weekdays })}
								<RangeCalendar.Header class="flex items-center justify-between pb-1">
									<RangeCalendar.PrevButton class={navButton}>
										<ChevronLeft class="size-4.5" aria-hidden="true" />
									</RangeCalendar.PrevButton>
									<RangeCalendar.Heading class="font-display text-body font-medium" />
									<RangeCalendar.NextButton class={navButton}>
										<ChevronRight class="size-4.5" aria-hidden="true" />
									</RangeCalendar.NextButton>
								</RangeCalendar.Header>
								{#each months as month (month.value.toString())}
									<RangeCalendar.Grid class="w-full border-collapse">
										<RangeCalendar.GridHead>
											<RangeCalendar.GridRow class="flex">
												{#each weekdays as weekday, i (i)}
													<RangeCalendar.HeadCell
														class="flex-1 pb-1 text-center text-micro font-semibold text-text-muted"
													>
														{weekday.replace(/\.$/, '')}
													</RangeCalendar.HeadCell>
												{/each}
											</RangeCalendar.GridRow>
										</RangeCalendar.GridHead>
										<RangeCalendar.GridBody>
											{#each month.weeks as days, w (w)}
												<RangeCalendar.GridRow class="flex">
													{#each days as date (date.toString())}
														<RangeCalendar.Cell {date} month={month.value} class="flex-1 p-0">
															<RangeCalendar.Day
																class="flex h-11 w-full items-center justify-center text-body-sm text-text tabular-nums transition-colors focus-visible:relative focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-primary data-[disabled]:cursor-not-allowed data-[disabled]:text-text-muted/40 data-[outside-month]:text-text-muted/60 data-[range-middle]:bg-accent data-[range-middle]:text-accent-foreground data-[selected]:bg-accent data-[selection-end]:rounded-r-md data-[selection-end]:bg-primary data-[selection-end]:font-semibold data-[selection-end]:text-primary-foreground data-[selection-start]:rounded-l-md data-[selection-start]:bg-primary data-[selection-start]:font-semibold data-[selection-start]:text-primary-foreground data-[today]:font-bold data-[today]:underline data-[today]:decoration-2 data-[today]:underline-offset-4 md:h-10 [&:not([data-selected])]:rounded-md [&:not([data-selected])]:hover:bg-background"
															/>
														</RangeCalendar.Cell>
													{/each}
												</RangeCalendar.GridRow>
											{/each}
										</RangeCalendar.GridBody>
									</RangeCalendar.Grid>
								{/each}
							{/snippet}
						</RangeCalendar.Root>
					</div>
				{/if}
				{#if trayRecipes > 0}
					<div class="mt-3 flex items-center justify-between gap-3">
						<span class="min-w-0">
							<span class="block text-body-sm font-medium">{m.plan_to_list_tray()}</span>
							<span class="block text-caption text-text-muted"
								>{trayRecipes === 1
									? m.plan_to_list_tray_count_one()
									: m.plan_to_list_tray_count({ count: trayRecipes })}</span
							>
						</span>
						<Switch
							checked={tray}
							label={m.plan_to_list_tray()}
							onchange={(on) => {
								tray = on;
								void loadPreview(true);
							}}
						/>
					</div>
				{/if}
			</div>
		{/if}

		<!-- The list the plan went to last, else the one the week went to, else
		     the last one used at all; none of them: a new one. One entry: any
		     list it is not on will do, a new one only when there is none. -->
		<ListPicker
			bind:lists
			bind:listId
			bind:newName
			bind:creating={showNew}
			bind:failed={listsFailed}
			exclude={onLists.map((l) => l.id)}
			byName={!!only}
			prefer={[load(LAST_PLAN_LIST), plan.lists[0]?.id, load(LAST_LIST)]}
			newUnlessKnown={!only}
			problem={nameProblem}
			rule={rules.plan.newListName}
			onname={() => {
				named = true;
				nameProblem = null;
			}}
		>
			{#snippet none()}
				{#if only}
					<p class="mt-2 text-caption text-text-muted">{m.plan_to_list_one_all()}</p>
				{/if}
			{/snippet}
			{#if only && alreadyLine}
				<p class="mt-2 flex items-center gap-2 text-caption text-success-foreground">
					<ShoppingBasket class="size-4 shrink-0" aria-hidden="true" />
					{alreadyLine}
				</p>
			{/if}
		</ListPicker>

		<div bind:this={frame} class="overflow-clip">
			{#if fresh.length > 0 && !previewFailed && !only}
				<span class="mb-2 block {label}"
					>{m.plan_to_list_recipes({ selected: chosen.length, total: fresh.length })}</span
				>
			{/if}
			{#if previewFailed === 'range'}
				<p
					class="flex min-h-11 items-center rounded-md border border-border bg-surface-elevated px-4 py-1.5 text-caption leading-tight text-text-muted"
				>
					{m.plan_to_list_range_error()}
				</p>
			{:else if previewFailed}
				{@render retry(m.plan_to_list_load_error(), () => loadPreview())}
			{:else if !previewLoaded || held}
				<Skeleton class="h-28 rounded-2xl" />
			{:else}
				{#if fresh.length > 0}
					<!-- Not a scroller of its own: with what goes along below it, two would
					     share the dialog. -->
					<div
						aria-busy={refreshing}
						class="overflow-hidden rounded-2xl border border-border bg-surface-elevated transition-opacity {refreshing
							? 'opacity-55'
							: ''}"
					>
						<ul>
							{#each fresh as entry (entry.entryId)}
								{@const set = picks.get(entry.entryId)}
								{@const lines = linesOf(entry)}
								{@const selected = lines.filter((i) => set?.has(keyOf(i))).length}
								{@const goesOn = selected > 0}
								{@const day = dayOf(entry.day)}
								{@const isOpen = expanded.has(entry.entryId)}
								<li class="border-b border-border last:border-b-0">
									<div class="flex items-center gap-1 pr-1.5 pl-3.5">
										<label
											class="flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-3 py-2"
										>
											<!-- One entry: its recipe stays picked, only its ingredients can go. -->
											{#if !only}
												<Checkbox
													bind:checked={() => goesOn, (on) => toggleRecipe(entry, on)}
													label={entry.title}
												/>
											{/if}
											<span class="min-w-0 {goesOn ? 'text-text' : 'text-text-muted'}">
												<span
													class="block font-semibold break-words hyphens-auto [hyphenate-limit-chars:12_6_6]"
													>{entry.title}</span
												>
												<span class="block text-caption text-text-muted"
													>{day} · {entry.servings === 1
														? m.plan_servings_one()
														: m.plan_servings({ count: entry.servings })}</span
												>
											</span>
										</label>
										<button
											type="button"
											aria-label={m.plan_to_list_ingredients({ title: entry.title })}
											aria-expanded={isOpen}
											aria-controls="{uid}-ing-{entry.entryId}"
											onclick={() =>
												isOpen ? expanded.delete(entry.entryId) : expanded.add(entry.entryId)}
											class="flex min-h-11 shrink-0 items-center gap-1 rounded-md hover-tint px-2 text-caption whitespace-nowrap text-text-muted tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
										>
											{m.plan_to_list_picked({ selected, total: lines.length })}
											<ChevronDown
												class="size-4 transition-transform duration-(--duration-glide) ease-glide motion-reduce:transition-none {isOpen
													? 'rotate-180'
													: ''}"
												aria-hidden="true"
											/>
										</button>
									</div>
									{#if isOpen}
										<div transition:unfold class="flow-root">
											<ul
												id="{uid}-ing-{entry.entryId}"
												class="mx-3.5 mb-2 border-t border-dashed border-border"
											>
												{#each lines as ing (keyOf(ing))}
													{@const key = keyOf(ing)}
													{@const l = alongOf(ing)}
													<li
														class="flex items-start gap-1 border-b border-dashed border-border last:border-b-0 {l
															? 'flex-col'
															: ''}"
													>
														<PickRow
															picked={set?.has(key) ?? false}
															label={ing.name}
															locked={!!set?.has(key) && !!l?.join.enough}
															onpick={(on) => toggleIngredient(entry, ing, on)}
															small
															class={l ? 'self-stretch' : 'flex-1'}
														>
															{#if l}
																{@const f = l.for.find((f) => f.entryId === entry.entryId)}
																{servingsLabel(f?.need ?? 0, f?.typed)}
																<LinkMark after caption={ing.name} />
															{:else}
																{listAmount(
																	{
																		quantity: ing.quantity ?? null,
																		unit: ing.unit ?? null,
																		linkedAs: ing.linkedAs,
																		typed: entry.servings === entry.baseServings
																	},
																	1,
																	1
																)}
																{ing.name}
																{#if ing.linkedAs && !ing.linkedRecipeId}<LinkGone />{/if}
																{#if ing.staple}
																	<span class="block text-caption text-text-muted"
																		>{m.plan_staple()}</span
																	>
																{/if}
															{/if}
														</PickRow>
														{#if l}
															<!-- The group stands under all recipes, far down on a phone; without
														     ingredients where the list has enough. -->
															{#if !l.join.enough}
																<div transition:unfold class="flow-root">
																	<Button
																		variant="text"
																		size="sm"
																		class="-mt-2.5 mb-2.5 ml-8"
																		label={m.link_below_aria({ title: l.title })}
																		onclick={() => showLinked(l.recipeId)}>{m.link_below()}</Button
																	>
																</div>
															{/if}
														{:else}
															{@render house(entry.entryId, {
																key,
																name: ing.name,
																staple: ing.staple
															})}
														{/if}
													</li>
												{/each}
											</ul>
										</div>
									{/if}
								</li>
							{/each}
						</ul>
					</div>
					{#if along.length > 0}
						<span class="mt-5 mb-2 block {label}"
							>{alongCount.total > 0 ? m.link_along(alongCount) : m.link_along_enough()}</span
						>
						<div
							aria-busy={refreshing}
							class="overflow-hidden rounded-2xl border border-border bg-surface-elevated px-3.5 py-2 transition-opacity {refreshing
								? 'opacity-55'
								: ''}"
						>
							{#each along as l (l.recipeId)}
								{#snippet aside(line: GroupLine)}
									{@render house(l.recipeId, line)}
								{/snippet}
								<LinkedGroup
									id="{uid}-along-{l.recipeId}"
									title={l.title}
									join={l.join}
									picked={!!picks.get(l.recipeId)?.size}
									onpick={(on, keys = l.ingredients.map(keyOf)) => toggleLinked(l, keys, on)}
									onwhole={(on) => (on ? wholes.add(l.recipeId) : wholes.delete(l.recipeId))}
									small
									{aside}
								/>
							{/each}
						</div>
					{/if}
					<p class="mt-2 text-caption text-text-muted">{m.plan_to_list_hint()}</p>
				{:else}
					<p
						class="rounded-2xl border border-dashed border-handle px-4 py-5 text-center text-body-sm text-text-muted"
					>
						{!span.from && !tray
							? today > range.to
								? weekly
									? m.plan_to_list_no_days_past()
									: m.plan_to_list_no_days_past_days()
								: m.plan_to_list_no_days()
							: listed.length > 0
								? m.plan_to_list_nothing_new()
								: m.plan_to_list_none()}
					</p>
				{/if}
				{#if alreadyLine && !only}
					<p class="mt-3 flex items-center gap-2 text-caption text-success-foreground">
						<ShoppingBasket class="size-4 shrink-0" aria-hidden="true" />
						{alreadyLine}
					</p>
				{/if}
			{/if}
		</div>
	</div>
{/snippet}

{#snippet footer()}
	<Button variant="cancel" onclick={() => (open = false)}>{m.common_cancel()}</Button>
	<Button
		type="submit"
		busy={saving}
		disabled={!canSubmit}
		class="min-w-0 grow whitespace-nowrap md:grow-0"
	>
		<ShoppingBasket class="size-4 shrink-0 {only ? '' : 'max-[340px]:hidden'}" aria-hidden="true" />
		{only || chosen.length === 0 || previewFailed
			? m.plan_to_list()
			: chosen.length === 1
				? m.plan_to_list_submit_one()
				: m.plan_to_list_submit({ count: chosen.length })}
	</Button>
{/snippet}

<ResponsiveDialog
	bind:open
	onsubmit={submit}
	footerClass="flex gap-2 px-4 pt-5 min-[340px]:px-5 {only
		? 'max-md:flex-col-reverse max-md:*:w-full'
		: ''}"
	{body}
	{footer}
/>
