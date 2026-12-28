<script lang="ts">
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { innerHeight, innerWidth } from 'svelte/reactivity/window';
	import { fade, fly } from 'svelte/transition';
	import { dissolve } from '#lib/ui/ease.js';
	import { glideHeight, unfold } from '#lib/ui/unfold.svelte.js';
	import { backEntry } from '#lib/ui/back-entry.svelte.js';
	import { toast } from 'svelte-sonner';
	import { afterNavigate, goto, replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Button from '#lib/components/ui/Button.svelte';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import Maximize2 from '@lucide/svelte/icons/maximize-2';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import X from '@lucide/svelte/icons/x';
	import CookProgress from '#lib/components/cook/CookProgress.svelte';
	import IngredientSheet from '#lib/components/cook/IngredientSheet.svelte';
	import RecipeRail from '#lib/components/cook/RecipeRail.svelte';
	import RecipeRow from '#lib/components/cook/RecipeRow.svelte';
	import RecipeSwitch from '#lib/components/cook/RecipeSwitch.svelte';
	import type { InPlay } from '#lib/components/cook/StateMark.svelte';
	import TypeSpecimen from '#lib/components/cook/TypeSpecimen.svelte';
	import StepPhotoPreview from '#lib/components/recipe/StepPhotoPreview.svelte';
	import StepPhotoRow from '#lib/components/recipe/StepPhotoRow.svelte';
	import { objectFocus } from '#lib/images/focus.js';
	import StepText from '#lib/components/recipe/StepText.svelte';
	import { HIT44 } from '#lib/components/recipe/TastyButton.svelte';
	import TimerBanner from '#lib/components/timer/TimerBanner.svelte';
	import TimerDock from '#lib/components/timer/TimerDock.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import Lightbox from '#lib/components/ui/Lightbox.svelte';
	import {
		clear as clearTicks,
		isChecked,
		ticksOf,
		toggle as toggleTick
	} from '#lib/recipe/checked.svelte.js';
	import { cookSession } from '#lib/recipe/cook-session.svelte.js';
	import { hasIngredients } from '#lib/recipe/fill.js';
	import { formatServings } from '#lib/recipe/format.js';
	import {
		amountLabel,
		linkedOrder,
		needIsTyped,
		neededServings,
		sameNeed,
		type Batch
	} from '#lib/recipe/links.js';
	import { createServings } from '#lib/recipe/servings.svelte.js';
	import { swipeDirection } from '#lib/recipe/swipe.js';
	import { DEFAULT_TYPE_SIZE, TYPE_SIZE_CLASSES, type TypeSize } from '#lib/recipe/type-size.js';
	import { ScreenWakeLock } from '#lib/recipe/wake-lock.svelte.js';
	import { prepareAudio } from '#lib/recipe/chime.js';
	import {
		amountParam,
		byEnding,
		clampStep,
		cookPath,
		returnStep,
		stepFromParam,
		timerId,
		type Timer
	} from '#lib/recipe/timers.js';
	import { timers } from '#lib/recipe/timers.svelte.js';
	import { imageUrl, type LinkedRecipe, type StepPhoto, type StepTime } from '#lib/api/recipes.js';
	import { cameFrom, leaveTo } from '#lib/history.js';
	import { m } from '#lib/paraglide/messages.js';
	import { dropKept, keepRecipes } from '#lib/recipe/load.js';
	import { lineBoxes } from '#lib/ui/line-count.js';
	import { phone } from '#lib/ui/phone.svelte.js';
	import { closeOnBack } from '#lib/ui/close-on-back.svelte.js';
	import { undoable } from '#lib/ui/undo.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const recipe = $derived(data.recipe);
	const count = $derived(recipe.steps.length);
	// The recipe this one was opened from, which links it; else null. `outer`
	// is the recipe the cook came to cook, on its own page this one.
	const holder = $derived(data.holder);
	const outer = $derived(holder ?? recipe);

	// The step on screen lives in the URL as `?step=N` (1-based), so a
	// reload, a shared link and a timer all open it. Read from the address,
	// not `page.url`: `replaceState` leaves `page.url` at the URL the page
	// loaded with, and a back or forward onto this entry loads that one again,
	// while `page.shallow.url` holds the step written since. On the holder's
	// entry that `seedBack` wrote, the address is another recipe's.
	const address = $derived.by(() => {
		const written = page.shallow?.url;
		return written?.pathname === page.url.pathname ? written : page.url;
	});

	// Same storage key as the detail page, so "Scaling persists" (spec §7)
	// without passing anything through the URL.
	const outerServings = $derived(createServings(outer.id, outer.servings));
	const needOf = (linked: Pick<LinkedRecipe, 'id' | 'servings'>) =>
		neededServings(outer.ingredientGroups, linked, outer.servings, outerServings.value);
	/** An amount of a linked recipe, with the number the holder's line writes while it is that. */
	const labelOf = (linked: Pick<LinkedRecipe, 'id' | 'servings'>, value: number) =>
		amountLabel(
			value,
			linked.servings,
			sameNeed(value, needOf(linked)) &&
				needIsTyped(outer.ingredientGroups, linked, outer.servings, outerServings.value)
		);
	/** How much of a linked recipe is cooked: the one answer for its steps, the sheet, the control and the cards. */
	const amountOf = (linked: Pick<LinkedRecipe, 'id' | 'servings'>) =>
		cookSession.amount(linked.id, outer.id, needOf(linked)) ??
		(linked.id === recipe.id ? amountParam(address) : null) ??
		needOf(linked);

	// A linked recipe cooks what its holder needs, which the address hands
	// over, or what the cook made of that on this visit. Never its own
	// remembered servings, and never written to them.
	const servings = $derived.by(() => {
		if (!holder) return outerServings;
		const need = needOf(recipe);
		const value = amountOf(recipe);
		const set = (next: number) => {
			const back = sameNeed(next, need);
			cookSession.setAmount(recipe.id, holder.id, back ? null : next, need);
			// The address may hand over another amount: a timer started before
			// the holder was scaled.
			if (back) showStep(index, need);
			settled = back && page.state.over ? need : null;
		};
		return {
			value,
			base: recipe.servings,
			scaled: !sameNeed(value, need),
			set,
			reset: () => set(need)
		};
	});
	const amount = $derived(holder ? labelOf(recipe, servings.value) : undefined);

	const order = $derived(linkedOrder(outer));
	// Which timer each recipe in play shows, as ids: a ringing one, which has
	// no time left, else the one that ends first. Text, and the only reader of
	// the clock here: a tick that changes no answer rebuilds no recipe in
	// play, so nothing that hangs on them runs each second.
	const leading = $derived(
		JSON.stringify(
			[outer.id, ...order.map(({ linked }) => linked.id)].map((id) => {
				const from = id === outer.id ? undefined : outer.slug;
				const own = timers.list.filter((t) => t.recipeId === id && t.from === from);
				return [id, byEnding(own, timers.now)[0]?.id ?? ''];
			})
		)
	);
	const leadingIds = $derived<Record<string, string>>(Object.fromEntries(JSON.parse(leading)));

	/** What the bell, the ring and the check of a recipe in play go by. */
	function standOf(id: string) {
		const inside = id === outer.id ? undefined : outer;
		return {
			step: cookSession.step(id, inside?.id),
			done: !!inside && cookSession.done(id, inside.id),
			timer: timers.byId(leadingIds[id]) ?? null
		};
	}

	const linkedInPlay = $derived<InPlay[]>(
		order.map(({ linked, atSteps }) => {
			const need = needOf(linked);
			const value = amountOf(linked);
			return {
				id: linked.id,
				slug: linked.slug,
				title: linked.title,
				amount: labelOf(linked, value),
				changed: !sameNeed(value, need),
				need,
				steps: linked.steps.length,
				atSteps,
				minutes: linked.totalMinutes,
				...standOf(linked.id)
			};
		})
	);
	/** The recipes one can switch between; one that is only ingredients has no cook mode. */
	const cookable = $derived<InPlay[]>([
		{
			id: outer.id,
			slug: outer.slug,
			title: outer.title,
			amount: formatServings(outerServings.value),
			changed: false,
			need: outerServings.value,
			steps: outer.steps.length,
			atSteps: [],
			minutes: null,
			...standOf(outer.id)
		},
		...linkedInPlay.filter((item) => item.steps > 0)
	]);

	// "Goes with it" comes before step 1 of a recipe that links others, as
	// step -1, and is all there is for one without steps of its own. One level
	// only: a linked recipe opened from its holder has none.
	const first = $derived(!holder && linkedInPlay.length > 0 ? -1 : 0);

	// A value out of range is clamped (the recipe may have lost steps since
	// the timer started); a missing or malformed one opens the first screen.
	// Another recipe on this page brings its own step in the same update.
	let index = $derived(stepFromParam(address.searchParams.get('step'), count, first));
	/** The step on screen, unlike any of another recipe. */
	const shown = $derived(`${recipe.id}:${index}`);
	$effect(() => {
		for (const { id, need } of linkedInPlay) cookSession.dropLapsed(id, outer.id, need);
	});
	$effect(() => cookSession.setStep(recipe.id, index, holder?.id));

	/** The holder's step this recipe was opened from, as the address says it. */
	const heldStep = $derived(clampStep(returnStep(address), outer.steps.length, -1));

	/** What the address of a linked recipe carries on; nothing on the outer one. */
	const cookedFrom = (amount = servings.value) =>
		holder ? { from: holder.slug, fromStep: heldStep, amount } : {};

	// Replaced, not pushed: paging steps is not a history entry of its own.
	function showStep(step: number, amount = amountParam(address) ?? undefined) {
		void replaceState(
			resolve(cookPath({ slug: recipe.slug, step, ...cookedFrom(amount) })),
			page.state
		);
	}

	let sheetOpen = $state(false);
	let sheet = $state<IngredientSheet>();
	/** The linked recipe the sheet was opened for; the sheet's own button opens it folded. */
	let sheetAt = $state<string>();
	// The open sheet is an entry over this one. An amount taken back to the
	// need in it is written here too, once this is on top again.
	let settled: number | null = null;
	$effect(() => {
		if (page.state.over || settled === null) return;
		const need = settled;
		settled = null;
		untrack(() => showStep(index, need));
	});
	let listOpen = $state(false);
	/** The recipe picked in the control, while its page loads: the control is there already. */
	let picked = $state<string | null>(null);
	const slugs = $derived(cookable.map((item) => item.slug).join('/'));
	$effect(() => {
		if (slugs.includes('/')) keepRecipes(slugs.split('/'), [outer, recipe]);
	});
	onDestroy(dropKept);
	const loading = $derived(picked !== null && picked !== recipe.id);
	// The browser's Back folds the list. While a recipe loads the list has no
	// entry: that one replaces what is on top.
	const leaveList = backEntry(
		'recipes',
		() => listOpen && !loading,
		(on) => (listOpen = on)
	);
	$effect(() => {
		if (!sheetOpen && !listOpen) return;
		cookSession.setOver(sheetOpen ? 'sheet' : 'recipes');
		return () => cookSession.setOver(undefined);
	});
	/** Why a recipe one level too deep opens nothing; gone with the next tap, Escape or step. */
	let note = $state<string | null>(null);
	// Held for this visit only: every visit to cook mode starts at the
	// default, and a long step is sized down for the cook it is in.
	let typeSize = $state<TypeSize>(DEFAULT_TYPE_SIZE);
	let specimenOpen = $state(false);
	// Which way the next step slides in: +1 forward, -1 back, 0 not at all,
	// for another recipe's.
	let direction = $state<1 | -1 | 0>(1);
	/** A step comes in where the last one has just left. */
	function arrive(node: HTMLElement) {
		const change = dissolve(node, { apart: true });
		const x = 40 * direction;
		return {
			...change,
			css: (t: number, u: number) => `${change.css!(t, u)}; translate: ${x * u}px`
		};
	}
	const isLast = $derived(index >= count - 1);
	/** The next recipe to cook where linked ones are all there is; null once each is done. */
	const upNext = $derived(
		!holder && count === 0
			? (linkedInPlay.find((item) => item.steps > 0 && !item.done) ?? null)
			: null
	);
	const duration = $derived(prefersReducedMotion.current ? 0 : 200);

	// A step taller than its room: the recipe title steps back for it, the
	// text fades where more of it waits, and "Whole step" opens the reading
	// view - text, type size and timers only. `longFor` remembers the step
	// and size that overflowed, so hiding the title (which may make the step
	// fit) never brings the title back in a loop.
	let longFor = $state<string | null>(null);
	const long = $derived(longFor === `${shown}:${typeSize}`);
	let scrolls = $state(false);
	/** The step scrolls without the room a note takes. */
	let tall = $state(false);
	let atTop = $state(true);
	let atEnd = $state(false);
	/** The step's lines and the part of them in view, both from the top of its section. */
	let view = $state.raw<{ lines: ReturnType<typeof lineBoxes>; from: number; to: number }>({
		lines: [],
		from: 0,
		to: 0
	});
	let reading = $state(false);

	function measure(node: HTMLElement) {
		const step = untrack(() => shown);
		const update = () => {
			// The outgoing step of a page turn is still mounted for its fade.
			if (!node.isConnected || step !== shown) {
				return;
			}
			// Without the room kept for "Whole step", which else would hold itself
			// up: a step that fits once the title is gone needs no button.
			const kept = note ? 0 : (node.lastElementChild as HTMLElement).offsetHeight;
			scrolls = node.scrollHeight - kept > node.clientHeight + 1;
			if (!note) tall = scrolls;
			// Not while a photo reshapes the step for a moment: the sheet pads
			// it (`revealAbove`), the panel narrows it, the note takes its room,
			// and the latch would keep the title away once they are gone.
			if (scrolls && !photoOpen && !side && !note) {
				longFor = `${shown}:${typeSize}`;
			}
			const text = node.querySelector<HTMLElement>('p[data-step-text]');
			const above = text
				? text.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop
				: 0;
			view = {
				lines: (scrolls && text ? lineBoxes(text) : []).map(({ top, bottom }) => ({
					top: top + above,
					bottom: bottom + above
				})),
				from: node.scrollTop,
				to: node.scrollTop + node.clientHeight
			};
			atTop = node.scrollTop <= 1;
			atEnd = node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
		};
		const observer = new ResizeObserver(update);
		observer.observe(node);
		for (const child of node.children) {
			observer.observe(child);
		}
		node.addEventListener('scroll', update, { passive: true });
		return () => {
			observer.disconnect();
			node.removeEventListener('scroll', update);
		};
	}

	const height = $derived(innerHeight.current ?? 800);
	/** A phone on its side. */
	const inHeader = $derived(height < 480);

	// Fades only where text waits: none at the top before scrolling, none at
	// the bottom once the end is in view. What floats over the step - the
	// note, the "Whole step" button - has its height kept free under the
	// text. The view ends on a whole line, which the fade dims and leaves
	// readable: a line that would show in part does not show at all.
	const wholeStep = $derived(scrolls && !reading && index >= 0);
	let noteHeight = $state(0);
	const covered = $derived(note ? noteHeight + (inHeader ? 8 : 14) : wholeStep ? 58 : 0);
	const DIM = 'color-mix(in srgb, black 30%, transparent)';
	const mask = $derived.by(() => {
		if (!scrolls) {
			return undefined;
		}
		const { lines, from, to } = view;
		const first = lines.findIndex(({ top }) => top >= from - 1);
		const last = lines.findLastIndex(({ bottom }) => bottom <= to - covered + 1);
		if (first >= 0 && last >= first) {
			const stops = ['black 0', 'black 100%'];
			if (first > 0) {
				const cut = Math.max(lines[first].top, lines[first - 1].bottom) - from;
				stops.splice(
					0,
					1,
					`transparent ${cut}px, ${DIM} ${cut}px, black ${lines[first].bottom - from}px`
				);
			}
			if (last < lines.length - 1) {
				const cut = Math.min(lines[last].bottom, lines[last + 1].top) - from;
				stops.splice(
					-1,
					1,
					`black ${lines[last].top - from}px, ${DIM} ${cut}px, transparent ${cut}px`
				);
			}
			return `linear-gradient(to bottom, ${stops.join(', ')})`;
		}
		// The cards before step 1, or a type size of which no line fits whole.
		const top = atTop ? 'black 0' : 'transparent 0, black 40px';
		const bottom = atEnd
			? 'black 100%'
			: `black calc(100% - ${covered + 64}px), transparent calc(100% - ${covered}px)`;
		return `linear-gradient(to bottom, ${top}, ${bottom})`;
	});

	async function openReading() {
		// Text, type size and timers only.
		side = null;
		reading = true;
		await tick();
		document.querySelector<HTMLElement>('[data-reading-close] button')?.focus();
	}

	// "Whole step" comes back only once the step is measured again, after
	// the next layout, so it takes the focus itself when it mounts.
	let focusWholeStep = false;

	function closeReading() {
		focusWholeStep = true;
		reading = false;
	}

	closeOnBack(() => reading, closeReading);

	function go(next: number) {
		if (next < first || next >= count || next === index) {
			return;
		}
		if (listOpen) {
			// The list's entry goes first, so the step is written on this page's.
			listOpen = false;
			void leaveList().then(() => go(next));
			return;
		}
		reading = false;
		focusWholeStep = false;
		side = null;
		note = null;
		direction = next > index ? 1 : -1;
		index = next;
		showStep(next);
	}

	/** The step a timer or the rail asked for in the holder, while the way back to it runs. */
	let landing: number | null = null;
	/** The recipe on screen before this one, and whether the control was tapped to leave it. */
	let before = '';
	let switched = false;

	// The focus was on what the last recipe showed. It goes on to the
	// control that was tapped, or back to the name or card that had led into
	// the recipe just left.
	async function followFocus(left: string) {
		const target = switched
			? '[data-cook-rail] [aria-current], [data-bar]'
			: `[data-recipe-chip="${left}"], [data-cook-card="${left}"]`;
		switched = false;
		await tick();
		// A rail that does not fit is there unseen and takes no focus.
		for (const el of document.querySelectorAll<HTMLElement>(target))
			if (document.activeElement === document.body) el.focus();
	}

	afterNavigate(({ type }) => {
		// Back to a meal that was cooked to its end, over an entry an address or
		// a link left behind: the recipe, not cook mode at its start.
		const [load] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
		const back = type === 'popstate' || (type === 'enter' && load?.type === 'back_forward');
		if (back && cookSession.finished(outer.id)) {
			void goto(resolve('/recipes/[slug]', { slug: outer.slug }), { replace: true });
			return;
		}
		cookSession.setFinished(outer.id, false);
		const written = page.shallow?.url;
		if (written && written.pathname !== page.url.pathname) {
			// Back onto the entry `seedBack` wrote: only now the holder loads.
			void goto(written.href, { replace: true });
			return;
		}
		// Another recipe reuses this page; what was open belonged to the last one.
		side = null;
		note = null;
		sheetOpen = page.state.over === 'sheet';
		listOpen = page.state.over === 'recipes';
		picked = null;
		if (before && before !== recipe.id) void followFocus(before);
		before = recipe.id;
		if (landing !== null) {
			index = clampStep(landing, count, first);
			landing = null;
		}
		if (first < count && address.searchParams.get('step') !== String(index + 1)) {
			showStep(index);
		}
		// Reloaded with the sheet or the list open, this is its entry, and Back would do nothing.
		const { over } = cookSession;
		if (over && !page.state.over) {
			if (type === 'enter' && load?.type !== 'navigate') {
				void replaceState(location.href, { ...page.state, over });
				return;
			}
			// Left by another address meanwhile: that is over.
			cookSession.setOver(undefined);
		}
		// Under an open sheet or list is this page's own entry, which has its holder below.
		if (!page.state.over) void seedBack();
	});

	// The browser's Back leads out of a linked recipe where the arrow does. A
	// timer, a push or a pasted address opens it without its holder below, so
	// the holder's cook mode is written under it, once. Only the address: that
	// entry loads when the cook comes back to it. This recipe goes on top as a
	// navigation of its own, not shallow, or SvelteKit takes a later Forward
	// onto it for one that changes no page. Without the Navigation API a reload
	// would look the same, and Back stays the browser's own.
	async function seedBack() {
		if (!holder || !('navigation' in window)) return;
		const below = resolve(cookPath({ slug: holder.slug, step: heldStep }));
		if (cameFrom(new URL(below, location.href).pathname)) return;
		const here = address.href;
		await replaceState(below, {});
		await goto(here, { reset: false });
	}

	// Out of a linked recipe: to its holder, at the step left there, which its
	// own entry below knows best; `fromStep` serves where there is none. Out of
	// cook mode: done, the cook leaves no entry behind, as Back from the
	// recipe must not drop them into cooking mode again.
	function leave(step?: number) {
		if (!holder) {
			void leaveTo(resolve('/recipes/[slug]', { slug: recipe.slug }));
			return;
		}
		direction = 0;
		landing = step ?? null;
		const to = { slug: holder.slug };
		void leaveTo(
			resolve(cookPath({ ...to, step: step ?? heldStep })),
			resolve('/recipes/[slug]/cook', to)
		);
	}

	// Into a linked recipe is one history entry, whichever of them it is by
	// then: from one to the next replaces it, so Back is always the holder.
	function openRecipe(item: InPlay, step = item.step ?? 0) {
		if (item.id === recipe.id) return go(clampStep(step, count, first));
		if (holder && item.id === holder.id) return leave(step);
		reading = false;
		direction = 0;
		const path = cookPath({
			slug: item.slug,
			step: clampStep(step, item.steps),
			from: outer.slug,
			fromStep: holder ? heldStep : index,
			amount: item.need
		});
		void goto(resolve(path), { replace: holder !== null });
	}

	/** From the list or the rail: the holder again at the step left there. */
	async function pick(item: InPlay) {
		const under = loading;
		switched = item.id !== recipe.id;
		picked = item.id;
		// Shown as picked, the list folds, and its entry goes first.
		await tick();
		listOpen = false;
		await leaveList();
		if (!switched && under) {
			// Back to the recipe on screen while another loads: that one is dropped.
			landing = null;
			void goto(address.href, { replace: true, reset: false });
			return;
		}
		if (item.id === holder?.id) leave();
		else openRecipe(item);
	}

	const inPlayIds = $derived([outer.id, ...linkedInPlay.map((item) => item.id)]);
	/** Whether there is anything "Start over" takes back; the outer recipe is before its first step anyway. */
	const begun = $derived(
		linkedInPlay.some((item) => item.done || item.step !== null || item.changed) ||
			inPlayIds.some((id) => ticksOf(id).length > 0)
	);

	// Timers run on: they are what is on the stove.
	function startOver() {
		const linkedIds = linkedInPlay.map((item) => item.id);
		const ticks = inPlayIds.flatMap(ticksOf);
		const putBack = cookSession.startOver(linkedIds, recipe.id);
		for (const id of inPlayIds) clearTicks(id);
		// The button is gone with what it took back.
		document.querySelector<HTMLElement>('[data-cook-card]')?.focus();
		toast(
			m.cook_started_over(),
			undoable(() => {
				putBack();
				for (const key of ticks) if (!isChecked(key)) toggleTick(key);
			})
		);
	}

	/** A card or a chip: the recipe's cook mode, or its ingredients when it has no steps. */
	function openLinked(id: string) {
		const item = linkedInPlay.find((other) => other.id === id);
		if (!item) return;
		if (item.steps > 0) return openRecipe(item);
		reading = false;
		sheetAt = id;
		sheetOpen = true;
	}

	/** The name of a recipe that the linked one on screen links in turn. */
	function explain({ title, steps }: Batch) {
		const words = steps?.length ? m.cook_own_cook : m.cook_own_see;
		// At most two of a phone's lines for the second name: the step stays in view.
		const here = recipe.title;
		note = words({
			name: title,
			here: here.length > 70 ? here.slice(0, 69).replace(/\s+\S*$/, '') + '…' : here
		});
	}

	// The alarm's audio output is built before the first tap on a time, which
	// then only wakes it (the root layout, on the timer's start).
	onMount(() => {
		if (recipe.steps.some((step) => step.times.length > 0)) prepareAudio();
	});

	// A range runs on its lower bound, never `maxSeconds`.
	function startTime(time: StepTime) {
		timers.start({
			recipeId: recipe.id,
			slug: recipe.slug,
			recipeTitle: recipe.title,
			step: index,
			phrase: time.phrase,
			seconds: time.seconds,
			...cookedFrom()
		});
	}

	const activeTimer = (time: StepTime) => timers.byId(timerId(recipe.id, index, time.phrase));

	// A dough's timer that was started for another recipe opens there.
	function openTimer(t: Timer) {
		const here = t.from === outer.slug || (!t.from && t.recipeId === outer.id);
		const item = here && cookable.find((other) => other.id === t.recipeId);
		if (item) openRecipe(item, t.step);
		else void goto(resolve(cookPath(t)));
	}

	function next() {
		if (!isLast) return go(index + 1);
		if (upNext) return openRecipe(upNext);
		if (holder) cookSession.setDone(recipe.id, holder.id);
		// The meal is cooked: next time its linked recipes start over too.
		else {
			for (const { id } of linkedInPlay) cookSession.restart(id, recipe.id);
			cookSession.setFinished(recipe.id, true);
		}
		leave();
	}

	let photo = $state<StepPhoto | null>(null);
	let photoAnchor = $state<HTMLElement | null>(null);
	let photoOpen = $state(false);
	let lightboxOpen = $state(false);
	let lightboxIndex = $state(0);

	// On a large screen the photo opens beside the step, inside the stage,
	// so it never covers the footer or the ingredient bar; anywhere else (or
	// at a type size that leaves the text too narrow) it opens as the sheet.
	let side = $state<{ photo: StepPhoto; anchor: HTMLElement; width: number } | null>(null);

	const SIDE_GAP = 48; // gap-12 between text and photo
	const SIDE_ROW = 52; // "Photo n of m · View large" under the photo

	/**
	 * The photo's width when it fits beside the step, else null: a window of
	 * 64rem and up without a phone's coarse pointer, a photo of at least 22rem
	 * (at most 36rem, 45% of the row, and as tall as the stage allows at 4:3),
	 * and the text keeping 14em of its own type size, about 28 characters.
	 */
	function sideWidth(anchor: HTMLElement): number | null {
		const section = anchor.closest<HTMLElement>('section[data-step]');
		const text = anchor.closest('p');
		if (phone.value || window.innerWidth < 1024 || !section || !text) return null;
		const box = getComputedStyle(section);
		const row = section.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight);
		const title = section.querySelector('h1');
		const height =
			section.clientHeight -
			parseFloat(box.paddingTop) -
			parseFloat(box.paddingBottom) -
			covered -
			(title ? title.offsetHeight + 16 : 0) -
			SIDE_ROW;
		const width = Math.floor(Math.min(576, row * 0.45, (height * 4) / 3));
		const em = parseFloat(getComputedStyle(text).fontSize);
		return width >= 352 && row - SIDE_GAP - width >= 14 * em ? width : null;
	}

	function closeSide(focus = true) {
		const anchor = side?.anchor;
		side = null;
		if (focus && anchor?.isConnected) anchor.focus();
	}

	closeOnBack(() => side !== null, closeSide);

	function openStepPhoto(next: StepPhoto, trigger: HTMLElement) {
		if (side?.photo.phrase === next.phrase) {
			closeSide();
			return;
		}
		const width = sideWidth(trigger);
		if (width) {
			side = { photo: next, anchor: trigger, width };
			return;
		}
		side = null;
		photo = next;
		photoAnchor = trigger;
		photoOpen = true;
	}

	// A resized window or another type size measures again; a photo that no
	// longer fits beside the step closes.
	$effect(() => {
		void typeSize;
		void innerWidth.current;
		void innerHeight.current;
		const current = untrack(() => side);
		if (!current) return;
		void tick().then(() => {
			if (side !== current) return;
			const width = sideWidth(current.anchor);
			if (width) current.width = width;
			// Focus back to the phrase only from inside the panel, never off
			// whatever else the cook was on.
			else closeSide(document.activeElement?.closest('[data-step-photo-panel]') != null);
		});
	});

	const sideIndex = $derived(
		side ? recipe.images.findIndex((image) => image.id === side!.photo.imageId) : -1
	);

	function enlarge(index: number) {
		lightboxIndex = index;
		lightboxOpen = true;
	}

	function onkeydown(event: KeyboardEvent) {
		// The sheet's own listener may already have handled the key (Escape).
		if (event.defaultPrevented) {
			return;
		}
		// Cmd+Left and Alt+Left are the browser's own Back; never page a step
		// (or leave cooking mode) out from under a browser shortcut.
		if (event.altKey || event.metaKey || event.ctrlKey) {
			return;
		}
		// The open sheet owns the keyboard: it closes itself on Escape instead
		// of leaving cook mode, and the arrows must not page steps the cook
		// cannot see. The open specimen owns the arrows for its radio group.
		if (sheetOpen || specimenOpen || photoOpen || lightboxOpen) {
			return;
		}
		// The note goes first, then the open recipe list folds; the arrows still page.
		if (event.key === 'Escape' && (note !== null || (listOpen && listShown))) {
			event.preventDefault();
			if (note !== null) note = null;
			else listOpen = false;
			return;
		}
		// The photo beside the step closes on Escape; the arrows still page.
		if (side && event.key === 'Escape') {
			event.preventDefault();
			closeSide();
			return;
		}
		// The reading view pages nothing; Escape takes the cook back to the step.
		if (reading) {
			if (event.key === 'Escape') {
				event.preventDefault();
				closeReading();
			}
			return;
		}
		// Inside the timer dock the keys belong to its buttons.
		if (event.target instanceof Element && event.target.closest('[data-timer-dock]')) {
			return;
		}
		switch (event.key) {
			case 'ArrowRight':
				event.preventDefault();
				go(index + 1);
				break;
			case 'ArrowLeft':
				event.preventDefault();
				go(index - 1);
				break;
			case 'Escape':
				event.preventDefault();
				leave();
				break;
		}
	}

	// Pointer swipe, same shape as the lightbox: remember where the pointer
	// went down, decide on up; a canceled or departed pointer forgets the
	// start so the next unrelated `pointerup` is not measured against it.
	let swipeStart: number | null = null;

	function onpointerdown(event: PointerEvent) {
		swipeStart = reading ? null : event.clientX;
	}

	function onpointerup(event: PointerEvent) {
		if (swipeStart === null) {
			return;
		}
		const swipe = swipeDirection(swipeStart, event.clientX);
		swipeStart = null;
		if (swipe === 'next') {
			go(index + 1);
		} else if (swipe === 'previous') {
			go(index - 1);
		}
	}

	function cancelSwipe() {
		swipeStart = null;
	}

	const wakeLock = new ScreenWakeLock();

	onMount(() => wakeLock.hold());

	// The recipes in play as a rail from 768 px where every name fits, else as
	// one bar that unfolds. It must not cost a step its room: a low screen
	// tightens it, a phone on its side has it in the header (`inHeader`), and on a short
	// one a ringing banner, which names its recipe, takes its place, there too.
	const short = $derived(height < 660);
	let railFits = $state(true);
	const asRail = $derived((innerWidth.current ?? 1024) >= 768 && railFits);
	const control = $derived(
		cookable.length > 1 &&
			!reading &&
			!(timers.ringing.length > 0 && height < 700 && (!asRail || inHeader))
	);
	const listShown = $derived(control && !asRail);
	const dimmed = $derived((listOpen && listShown) || loading);
	const timersOnCards = $derived(
		timers.list.every((t) => linkedInPlay.some((item) => item.timer === t))
	);
	/** The header's and the bar's spacing: the same on every step, so neither moves. */
	const snug = $derived(inHeader || (short && cookable.length > 1));
	const tight = $derived(snug || (control && long));

	let nextButton = $state<HTMLElement>();
	glideHeight(
		() => nextButton,
		() => shown
	);

	const navButtonClass =
		'inline-flex items-center justify-center gap-2 rounded-pill text-body font-semibold transition hover-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary active:scale-[.98] disabled:pointer-events-none disabled:opacity-40';
</script>

<svelte:head>
	<title>{recipe.title} · {m.detail_cook_mode()}</title>
</svelte:head>

<svelte:window {onkeydown} onpointerdown={() => (note = null)} />

{#snippet recipes()}
	<!-- Above the step, which would else take the taps on the edge of its targets,
	     and above what closes the open list. -->
	<div class="relative z-20">
		{#if asRail || (innerWidth.current ?? 1024) >= 768}
			<!-- Mounted while a name does not fit, to see when it does again. -->
			<div class={asRail ? '' : 'invisible absolute inset-x-0 top-0'} inert={!asRail}>
				<RecipeRail
					items={cookable}
					active={picked ?? recipe.id}
					onselect={pick}
					bind:fits={railFits}
				/>
			</div>
		{/if}
		{#if !asRail}
			<RecipeSwitch
				items={cookable}
				active={picked ?? recipe.id}
				onselect={pick}
				bind:open={listOpen}
				{short}
				nameOnly={inHeader}
			/>
		{/if}
	</div>
{/snippet}

{#snippet banners()}
	{#each timers.ringing as t (t.id)}
		<div transition:unfold>
			<div class={inHeader ? 'py-0.5' : 'pt-2'}>
				<TimerBanner
					timer={t}
					showRecipe={t.recipeId !== recipe.id}
					slim={inHeader}
					onopen={t.recipeId === recipe.id
						? undefined
						: async () => {
								await sheet?.close();
								timers.stop(t.id);
								openTimer(t);
							}}
				/>
			</div>
		</div>
	{/each}
{/snippet}

{#snippet goesWithIt()}
	<h2
		class="font-display font-medium {tight ? 'pt-4' : ''} {inHeader
			? 'mb-2 text-body-lg'
			: 'mb-4 text-heading'}"
	>
		{m.cook_before_title()}
	</h2>
	<div
		class="grid w-full gap-2 {inHeader
			? 'max-w-[760px] grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))]'
			: 'max-w-[400px]'}"
	>
		{#each linkedInPlay as item (item.id)}
			<button
				type="button"
				data-cook-card={item.id}
				onclick={() => openLinked(item.id)}
				class="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-background hover-tint py-2 pr-3 pl-4 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary active:scale-[.98]"
			>
				<RecipeRow {item} card />
			</button>
		{/each}
	</div>
	{#if begun}
		<div transition:unfold>
			<div class={inHeader ? 'pt-2' : 'pt-4'}>
				<Button variant="text-quiet" size="sm" onclick={startOver} class={HIT44}>
					<RotateCcw class="size-4" aria-hidden="true" />
					{m.cook_start_over()}
				</Button>
			</div>
		</div>
	{/if}
{/snippet}

{#snippet stepBody()}
	<!-- Hyphenation only for words of twelve characters or more, split no
	     closer than four from either end: a long German compound
	     breaks at the largest size instead of being clipped, while
	     "potatoes" never turns into "pota-toes" on a line that had
	     room. Browsers without `hyphenate-limit-chars` hyphenate
	     every word instead. `w-full`: shrunk to its text, Chromium
	     sizes the step to "word(quantity)" unhyphenated and clips it. -->
	<div class="flex w-full items-center justify-center gap-12">
		<p
			data-step-text
			class="w-full max-w-[640px] font-display {TYPE_SIZE_CLASSES[
				typeSize
			]} leading-[1.3] font-medium wrap-break-word hyphens-auto [hyphenate-limit-chars:12_4_4] {side
				? 'min-w-0 flex-1 text-left'
				: ''}"
		>
			<StepText
				step={recipe.steps[index]}
				groups={recipe.ingredientGroups}
				servings={servings.value}
				baseServings={servings.base}
				onstarttime={startTime}
				{activeTimer}
				onphoto={openStepPhoto}
				linked={recipe.linkedRecipes}
				onlink={holder ? explain : (linked) => openLinked(linked.id)}
				nested={holder !== null}
			/>
		</p>
		{#if side}
			<div
				role="dialog"
				aria-label={m.step_photo_caption({ step: index + 1, phrase: side.photo.phrase })}
				data-step-photo-panel
				class="relative shrink-0"
				style:width="{side.width}px"
				in:fly={{ x: 24, duration }}
				{@attach (node) => node.querySelector('button')?.focus()}
			>
				<IconButton
					label={m.step_photo_close()}
					onclick={() => closeSide()}
					class="absolute top-3 right-3 z-10 border-transparent bg-surface shadow-card"
				>
					<X class="size-5" aria-hidden="true" />
				</IconButton>
				<img
					src={imageUrl(recipe.id, side.photo.imageId, 'detail')}
					alt={side.photo.phrase}
					{@attach objectFocus(() => recipe.images[sideIndex] ?? {})}
					class="aspect-[4/3] w-full rounded-3xl object-cover shadow-cover"
				/>
				<div class="mt-3 flex items-center justify-between gap-3 text-body-sm">
					<StepPhotoRow index={sideIndex} count={recipe.images.length} onenlarge={enlarge} />
				</div>
			</div>
		{/if}
	</div>
{/snippet}

<div class="flex h-dvh flex-col bg-surface text-text">
	<!-- `display: contents`, so the regions stay flex items of the column while
	     one `inert` makes the whole page behind the sheet unreachable - which
	     is what the sheet's `aria-modal="true"` promises. -->
	<div inert={sheetOpen} class="contents">
		<div data-covers-top class="shrink-0">
			<header class="flex items-center gap-3 px-5 md:px-8 {snug ? 'pt-3' : 'pt-4'}">
				<!-- The header sits on `bg-surface`; the button needs the lighter
			     `bg-background` to be visible against it. -->
				{#if reading}
					<span class="contents" data-reading-close>
						<IconButton
							label={m.cook_whole_step_close()}
							onclick={closeReading}
							class="relative bg-background before:absolute before:-inset-1"
						>
							<X class="size-5" aria-hidden="true" />
						</IconButton>
					</span>
				{:else}
					<IconButton
						label={holder ? m.cook_back_to({ title: holder.title }) : m.cook_back()}
						onclick={() => leave()}
						class="relative bg-background before:absolute before:-inset-1"
					>
						<ArrowLeft class="size-5" aria-hidden="true" />
					</IconButton>
				{/if}
				<p
					class="min-w-0 flex-1 text-center text-body-sm font-semibold text-text-muted {reading
						? 'invisible'
						: ''}"
					aria-live="polite"
				>
					{#if index < 0}
						{m.cook_before()}
					{:else if count > 0}
						{m.cook_step_counter({ number: index + 1, count })}
					{/if}
					<!-- A bar with a line of its own says it beside the name. -->
					{#if (!listShown || inHeader) && (amount || cookable.length > 1)}
						<!-- On the outer recipe only its room, so the counter stays put. -->
						<span
							class="block min-h-[1lh] text-caption leading-tight font-medium {servings.scaled
								? 'text-accent-foreground dark:text-primary'
								: ''}">{amount}</span
						>
					{/if}
				</p>
				{#if inHeader && timers.ringing.length}
					<div
						class="-my-1 flex max-w-[480px] min-w-0 flex-[2] flex-col {sheetOpen
							? 'invisible'
							: ''}"
					>
						{@render banners()}
					</div>
				{:else if control && inHeader}
					<div class="-my-1 w-1/2 max-w-[480px] shrink-0">{@render recipes()}</div>
				{/if}
				<!-- Same width as the back button, so the counter stays centered. -->
				{#if count > 0}
					<TypeSpecimen bind:value={typeSize} bind:open={specimenOpen} />
				{:else}
					<span class="size-10 shrink-0" aria-hidden="true"></span>
				{/if}
			</header>

			{#if first < count}
				<div class="px-5 md:px-8 {snug ? 'pt-2' : 'pt-3'}">
					{#if count === 0}
						<!-- The room of the bar it has none of, so the switch below stands
					     where it does in the recipes it opens. -->
						<div class="invisible" aria-hidden="true"><CookProgress count={1} current={0} /></div>
					{:else if !reading}
						<CookProgress {count} current={index} />
					{/if}
					{#if control && !inHeader}
						<div transition:unfold class="mx-auto max-w-[760px]">
							<div class={snug ? 'pt-1.5' : 'pt-2'}>{@render recipes()}</div>
						</div>
					{/if}
					{#if !inHeader}
						<div class="mx-auto max-w-[760px] {sheetOpen ? 'invisible' : ''}">
							{@render banners()}
						</div>
					{/if}
				</div>
			{/if}
		</div>

		{#if first < count}
			<!-- `role="group"`: a div with pointer handlers needs a role
			     (a11y_no_static_element_interactions). The `grid` stacks the
			     outgoing and incoming step on one cell, where they dissolve
			     without a layout jump. -->
			<div
				class="relative flex min-h-0 flex-1 flex-col {(long && !control && !inHeader) || reading
					? 'mt-2.5'
					: ''}"
			>
				<div
					role="group"
					class="isolate grid min-h-0 flex-1 touch-pan-y overflow-hidden"
					{onpointerdown}
					{onpointerup}
					onpointercancel={cancelSwipe}
					onpointerleave={cancelSwipe}
				>
					{#key shown}
						<!-- Centered between two boxes that share the free room, so a step
					     taller than the view starts at the top and scrolls. The lower
					     one keeps free what floats there: a step that is clear of the
					     note does not move for it.
					     The padding is the section's, not the group's, so the
					     scrollbar sits at the screen edge rather than on the text.
					     `touch-pan-y` again here, not only on the group: `overflow-y-auto`
					     makes the section a scroll container, `touch-action` is not
					     combined past one, and without it a phone takes the horizontal
					     pan and cancels the pointer before the swipe is measured. -->
						<!-- The step steps back for the open recipe list, and for a picked
						     recipe until that is here: dimmed itself, not covered, so it
						     leaves for that recipe no brighter than it was. -->
						<section
							data-step={index}
							data-dimmed={dimmed || undefined}
							class="flex touch-pan-y flex-col items-center overflow-y-auto [mask-repeat:no-repeat] px-5 text-center transition-opacity duration-(--duration-glide) ease-glide [grid-area:1/1] data-dimmed:opacity-25 motion-reduce:transition-none md:px-8 {tight
								? 'pt-2'
								: 'pt-6'} {tight ? 'pb-2' : 'pb-6'}"
							style:mask-image={mask}
							in:arrive
							out:dissolve={{ apart: true }}
							{@attach measure}
						>
							<div class="flex-1"></div>
							{#if control}
								<!-- The rail or the bar names the recipe. -->
								<h1 class="sr-only">{recipe.title}</h1>
							{:else if !long && !reading}
								<h1
									class="mb-4 font-display text-body-lg text-accent-foreground italic dark:text-primary"
								>
									{recipe.title}
								</h1>
							{/if}
							{#if index < 0}
								{@render goesWithIt()}
							{:else}
								{@render stepBody()}
							{/if}
							<div class="flex-1" style:min-height="{covered}px"></div>
						</section>
					{/key}
				</div>
				<!-- Outside the clipped group for their shadows: "Whole step", and the
				     note in its place, or on a phone's side beside it. -->
				<div
					class="pointer-events-none absolute inset-x-5 {note && inHeader
						? 'bottom-1'
						: 'bottom-2.5'} flex items-end justify-center gap-3"
				>
					<div role="status" class="flex min-w-0 justify-center">
						{#if note}
							<p
								data-nested-note
								bind:offsetHeight={noteHeight}
								in:fade={{ duration }}
								class="{inHeader
									? 'max-w-[640px] py-1.5 text-caption'
									: 'max-w-[400px] py-2.5 text-body-sm'} rounded-2xl bg-background px-4 text-center leading-snug text-balance break-words hyphenate-words shadow-lift dark:inset-ring dark:inset-ring-border"
							>
								{note}
							</p>
						{/if}
					</div>
					{#if wholeStep && (!note || (tall && inHeader))}
						<Button
							variant="secondary"
							size="sm"
							data-whole-step
							onclick={openReading}
							{@attach (node) => {
								if (focusWholeStep) {
									focusWholeStep = false;
									node.focus();
								}
							}}
							class="pointer-events-auto shrink-0 shadow-lift md:h-11"
						>
							<Maximize2 class="size-4" aria-hidden="true" />
							{m.cook_whole_step()}
						</Button>
					{/if}
				</div>
			</div>

			{#if !inHeader}
				<TimerDock recipeId={recipe.id} onopen={openTimer} />
			{/if}

			{#if !reading || (inHeader && timers.list.length > 0)}
				<footer class="flex shrink-0 items-center justify-center gap-4 px-5 pt-2 pb-3 md:px-8">
					{#if !reading}
						<button
							type="button"
							onclick={() => go(index - 1)}
							disabled={index === first}
							aria-label={m.cook_previous()}
							class="{navButtonClass} size-14 shrink-0 bg-background text-text"
						>
							<ChevronLeft class="size-6" aria-hidden="true" />
						</button>
					{/if}
					<!-- A phone on its side has no line to spare for the timers. Nor
					     for one that the cards of "Goes with it" show anyway. It stands
					     after Back, so that the open panel leaves Back in view. -->
					{#if inHeader && !(index < 0 && timersOnCards)}
						<TimerDock recipeId={recipe.id} onopen={openTimer} slim />
					{/if}
					{#if !reading}
						<button
							type="button"
							bind:this={nextButton}
							onclick={next}
							class="{navButtonClass} min-h-14 w-full max-w-[320px] min-w-0 {isLast &&
							(holder || upNext)
								? 'rounded-3xl! px-5 py-2 max-[340px]:px-3'
								: 'px-8'} {isLast && !upNext
								? 'bg-primary text-primary-foreground'
								: 'bg-inverse text-inverse-foreground'}"
						>
							{#if isLast && holder}
								<span class="flex min-w-0 flex-col leading-tight">
									{m.cook_keep_cooking()}
									<span
										class="line-clamp-2 text-caption font-medium text-balance break-words hyphens-auto [hyphenate-limit-chars:12_6_6]"
										>{holder.title}</span
									>
								</span>
							{:else if upNext}
								<span
									class="min-w-0 text-balance break-words hyphens-auto [hyphenate-limit-chars:12_6_6]"
									>{m.cook_open_recipe({ title: upNext.title })}</span
								>
							{:else}
								{isLast ? m.cook_finish() : index < 0 ? m.cook_to_step_one() : m.cook_next()}
							{/if}
							{#if !isLast || holder || upNext}
								<ArrowRight class="size-5 shrink-0" aria-hidden="true" />
							{/if}
						</button>
					{/if}
				</footer>
			{/if}
		{/if}
	</div>

	{#if listOpen && listShown}
		<!-- A tap beside the open list folds it and reaches nothing below. -->
		<div role="presentation" onclick={() => (listOpen = false)} class="fixed inset-0 z-10"></div>
	{/if}

	{#if sheetOpen && timers.ringing.length > 0}
		<!-- A timer rings over the open sheet instead, in reach of one tap. -->
		<div class="fixed inset-x-0 top-0 z-60 px-5 pt-1 md:px-8">
			<div class="mx-auto w-full max-w-[760px]">{@render banners()}</div>
		</div>
	{/if}

	{#if !reading && hasIngredients(recipe.ingredientGroups)}
		<IngredientSheet
			bind:this={sheet}
			bind:open={
				() => sheetOpen,
				(open) => {
					sheetOpen = open;
					sheetAt = undefined;
				}
			}
			{recipe}
			{servings}
			{amount}
			unfolded={sheetAt}
			wakeLockActive={wakeLock.active}
		/>
	{/if}

	<StepPhotoPreview
		bind:open={photoOpen}
		sheet
		{photo}
		anchor={photoAnchor}
		images={recipe.images}
		src={(id, variant) => imageUrl(recipe.id, id, variant)}
		stepNumber={index + 1}
		onenlarge={enlarge}
	/>
	<Lightbox
		bind:open={lightboxOpen}
		bind:index={lightboxIndex}
		recipeId={recipe.id}
		title={recipe.title}
		images={recipe.images}
	/>
</div>
