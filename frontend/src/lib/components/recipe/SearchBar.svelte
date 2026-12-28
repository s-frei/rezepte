<script lang="ts">
	import Carrot from '@lucide/svelte/icons/carrot';
	import Check from '@lucide/svelte/icons/check';
	import Command from '@lucide/svelte/icons/command';
	import Search from '@lucide/svelte/icons/search';
	import TagIcon from '@lucide/svelte/icons/tag';
	import X from '@lucide/svelte/icons/x';
	import { MediaQuery, SvelteMap } from 'svelte/reactivity';
	import type { TransitionConfig } from 'svelte/transition';
	import { tick, untrack } from 'svelte';
	import {
		listIngredients,
		mostUsedIngredients,
		type IngredientSuggestion
	} from '#lib/api/ingredients.js';
	import type { PantryItem, Tag } from '#lib/api/recipes.js';
	import { m } from '#lib/paraglide/messages.js';
	import { glidePace, glides } from '#lib/ui/ease.js';
	import { keepFocus } from '#lib/ui/keep-focus.js';
	import { palette } from '#lib/palette.svelte.js';
	import { matchedPart } from '#lib/recipe/step-references.js';
	import { rankTags } from '#lib/recipe/tag-suggestions.js';
	import { ingredientKey } from '#lib/recipe/key.js';
	import { capQuery, MAX_CHIPS } from '#lib/recipe/query.js';
	import { notChips, tickCovers } from '#lib/recipe/ticks.js';
	import { fitAboveKeyboard, softKeyboard } from '#lib/visible-area.js';

	let {
		value = $bindable(''),
		onsearch,
		tags,
		active,
		ontoggle,
		ingredients,
		have,
		onaddingredient,
		onremoveingredient,
		id = 'overview-search',
		listClass = '',
		onlift,
		suggest = true,
		label
	}: {
		/** Current field contents (bindable so callers can e.g. reset it). */
		value?: string;
		/** Called 250ms after the field settles, and immediately on clear. */
		onsearch: (value: string) => void;
		/** Tags the field suggests while it has focus: the ones that still
		 * narrow the grid under its other filters, plus the chosen ones. */
		tags: Tag[];
		/** Currently selected tag names; suggested with a check. */
		active: string[];
		/** Turns a suggested tag on or off. */
		ontoggle: (name: string) => void;
		/** Ingredient chips, shown inside the field. */
		ingredients: string[];
		/** Ticked ingredients; a suggestion they cover says it is ticked. */
		have: PantryItem[];
		/** Adds a suggested ingredient as a chip, by its name and the key it matches by. */
		onaddingredient: (name: string, key: string) => void;
		/** Drops a chip, by its ✕ or Backspace in the empty field. */
		onremoveingredient: (name: string) => void;
		/** Id of the text field, for a label or a caller that needs to reach it. */
		id?: string;
		/** Lifts the plate, folded to its field line, on a focus that raises a
		 * keyboard; settles once the plate is still. */
		onlift?: () => Promise<void>;
		/** Where the suggestions hang: the search plate places them under its
		 * field line. */
		listClass?: string;
		/** Whether the field suggests tags and ingredients; without, it is a
		 * plain search box (the overview's collections scope). */
		suggest?: boolean;
		/** The field's name and placeholder, for a search of something else
		 * than recipes. */
		label?: string;
	} = $props();

	let inputNode: HTMLInputElement | undefined;
	let wrapperHeight = $state(0);
	let debounceTimer: ReturnType<typeof setTimeout> | undefined;

	let open = $state(false);
	/** The highlighted row by its key (`rowKey`), not its place: ingredient
	 * suggestions land late, between the text row and the tags, and a highlight
	 * kept by index would move to another row under the arrow keys' feet.
	 * `null` means "nothing chosen yet", so Enter searches what was typed. */
	let highlighted = $state<string | null>(null);

	const query = $derived(value.trim().toLocaleLowerCase());

	/** The server's answers by the text they answer. For a text without one,
	 * the closest that begins it stands in, only its names with a word
	 * starting with the text: the list neither empties at every letter nor
	 * offers an earlier word's names, and no late answer can do harm. */
	const answers = new SvelteMap<string, IngredientSuggestion[]>();
	const closest = $derived.by(() => {
		for (let end = query.length; end >= 0; end--) {
			if (answers.has(query.slice(0, end))) return query.slice(0, end);
		}
	});
	/** The list's height before the text changed, kept until its own answer is
	 * in, or the list shrank and grew again: for a moment where names stand in,
	 * which is all a fast answer takes, for half a second without any. Longer,
	 * the list stood there mostly empty, so once until an answer is in. */
	let heldHeight = $state(0);
	let heldTimer: ReturnType<typeof setTimeout> | undefined;
	let listNode = $state<HTMLElement>();
	/** On `beforeinput`: by `input` the list already shows the new text. */
	function holdHeight() {
		if (!listNode || heldTimer) return;
		heldHeight = listNode.offsetHeight;
		heldTimer = setTimeout(() => (heldHeight = 0), answers.has('') ? 60 : 500);
	}
	function letHeightGo() {
		clearTimeout(heldTimer);
		heldTimer = undefined;
		heldHeight = 0;
	}

	/** What each chip also covers, for its tooltip: known from the pick, or
	 * asked for once for a chip that came with the URL. */
	let alsoOf = $state<Record<string, string[]>>({});
	$effect(() => {
		for (const name of ingredients) {
			if (untrack(() => name in alsoOf)) continue;
			alsoOf[name] = [];
			const key = ingredientKey(name);
			const also = (items: IngredientSuggestion[]) => items.find((i) => i.key === key)?.also;
			// Most chips are among the most used names, which the overview
			// asks for anyway. A rarer one asks for its own, the most the
			// server gives: the answer ranks names by use, so it sits behind
			// the common names its word starts.
			// ponytail: misses a chip behind 50 more-used names with its
			// first word; an exact-key lookup if that ever happens.
			mostUsedIngredients()
				.then((items) => also(items) ?? listIngredients(name.toLocaleLowerCase(), 50).then(also))
				.then(
					(found) => {
						if (found?.length) alsoOf[name] = found;
					},
					() => {
						// Without it the chip has no tooltip, as before the fetch.
					}
				);
		}
	});

	/** The chip a long press shows the tooltip of, on a touch screen, while
	 * the finger stays and for 3 s at most. */
	let pressed = $state<string | null>(null);
	let pressTimer: ReturnType<typeof setTimeout> | undefined;
	function press(event: PointerEvent, name: string) {
		release();
		if (event.pointerType !== 'touch') return;
		pressTimer = setTimeout(() => {
			pressed = name;
			pressTimer = setTimeout(release, 3000);
		}, 500);
	}
	function release() {
		clearTimeout(pressTimer);
		pressed = null;
	}

	/** At the server's cap a chip more would not count, so none is offered. */
	const atCap = $derived(ingredients.length >= MAX_CHIPS);

	/** Keys closer together than this are one run: `LiveSearch`'s wait. */
	const KEY_RUN = 150;

	function ask(q: string) {
		// The most the server gives, for the letters to come and past the chips.
		(q ? listIngredients(q, 50) : mostUsedIngredients())
			.then(
				(items) => answers.set(q, items),
				() => {
					// Without it what stood in stays.
				}
			)
			.then(() => {
				if (q === query) letHeightGo();
			});
	}
	// The empty text asks with the first page (`mostUsedIngredients`): its
	// names, the most used, stand in from the first letter on. Asked as the field opened, they came too late
	// on a slow connection. No text aborts the one before, or nothing came in
	// while someone typed.
	$effect(() => {
		if (suggest && !atCap) ask('');
	});
	// A text after a pause is asked at once, so its names stand in for the
	// letters to come; within a run of keys only the text it ends on is asked.
	let keyAt = 0;
	$effect(() => {
		if (!suggest || atCap || !query) return letHeightGo();
		const q = query;
		const now = Date.now();
		const timer = setTimeout(() => ask(q), now - keyAt < KEY_RUN ? KEY_RUN : 0);
		keyAt = now;
		return () => clearTimeout(timer);
	});

	/** The names a word of which starts with the text, those that start with
	 * it themselves first, as the server finds them. */
	function standIns(items: IngredientSuggestion[]): IngredientSuggestion[] {
		const before = (item: IngredientSuggestion) => matchedPart(item.name, query)?.before;
		return items
			.filter((item) => /(^|[^\p{L}\p{N}])$/u.test(before(item) ?? 'x'))
			.sort((a, b) => Number(!!before(a)) - Number(!!before(b)));
	}

	const ingredientSuggestions = $derived(
		atCap || closest === undefined
			? []
			: notChips(
					closest === query ? answers.get(closest)! : standIns(answers.get(closest)!),
					ingredients
				).slice(0, 4)
	);

	/** The text row first while there is text, then ingredients, then tags. */
	const rows = $derived(
		!suggest
			? []
			: [
					...(query ? [{ kind: 'text' as const }] : []),
					...(query ? ingredientSuggestions : []).map((item) => ({
						kind: 'ingredient' as const,
						item
					})),
					// Without text the whole list stays: on a phone it is the only way
					// to browse the tags.
					...rankTags(tags, query)
						.slice(0, query ? 3 : undefined)
						.map((tag) => ({ kind: 'tag' as const, tag }))
				]
	);
	const listboxOpen = $derived(open && rows.length > 0);
	// The rows change under a highlight while the list is open - the tags are
	// refetched whenever a filter changes, the ingredients land late - so
	// every read goes through this: the highlighted row's place now, or -1
	// once it has no row.
	const current = $derived(rows.findIndex((row) => rowKey(row) === highlighted));

	function rowKey(row: (typeof rows)[number]): string {
		return row.kind === 'text'
			? 'text'
			: row.kind === 'ingredient'
				? `ingredient:${row.item.key}`
				: `tag:${row.tag.name}`;
	}

	// Below md the page is a phone, which gets the short placeholders.
	// Wherever a software keyboard comes up (`softKeyboard`: a phone, or a
	// touch screen at any width, a landscape phone and an iPad too) the field
	// scrolls to the top on focus so the suggestions get the room between it
	// and the keyboard, and searching the text drops the keyboard so the grid
	// it changed comes into view. Picking a tag keeps it: the next tag is
	// usually what comes next.
	const phone = new MediaQuery('max-width: 767.98px');

	/** The input's text room and font, measured (`registerInput`), so a
	 * placeholder that would be cut gives way to a shorter one: chips and
	 * the plate's fold can leave the input any width, at any breakpoint. */
	let room = $state<{ width: number; font: string }>({ width: Infinity, font: '' });
	let measure: CanvasRenderingContext2D | null = null;
	const FIT_SPARE = 8;
	function fits(text: string): boolean {
		if (!room.font) return true;
		measure ??= document.createElement('canvas').getContext('2d');
		if (!measure) return true;
		measure.font = room.font;
		// Room to spare, or a fitting placeholder touched the field's edge.
		return measure.measureText(text).width <= room.width - FIT_SPARE;
	}

	/** A straight rule under the text row, inside the list's padding: the
	 * row's own border bent up at its rounded corners. A pseudo-element, since
	 * a listbox may hold only options and groups. */
	const rule =
		"mb-1 after:absolute after:inset-x-3 after:-bottom-[3px] after:border-b after:border-popover-border after:content-['']";

	const placeholder = $derived.by(() => {
		// One wording at every width, said as fully as the room allows:
		// "Dish, ingredient or tag" loses its verb, then the tag, then all
		// but "Search".
		const ladder = label
			? [label]
			: ingredients.length === 0
				? [
						m.overview_search_placeholder(),
						m.search_placeholder_mid(),
						m.search_placeholder_phone()
					]
				: [m.search_placeholder_chips(), m.search_placeholder_short()];
		// The room alone decides, never the breakpoint.
		return ladder.find(fits) ?? m.search_placeholder_tiny();
	});

	// Over a software keyboard the list ends above it and is cut through a
	// row, so it shows that it scrolls (fitAboveKeyboard in
	// #lib/visible-area.ts); from md it stays within 26rem, `md:max-h-[26rem]`.
	function fit(node: HTMLElement) {
		if (!softKeyboard.current) return;
		const cap = phone.current
			? Infinity
			: 26 * parseFloat(getComputedStyle(document.documentElement).fontSize);
		// Re-fit when the field grows a line (a chip, or the text wrapping under
		// the chips) and when the rows change; after the DOM has them.
		void wrapperHeight;
		void rows;
		let stop: (() => void) | undefined;
		let gone = false;
		tick().then(() => {
			if (!gone) stop = fitAboveKeyboard(node, cap);
		});
		return () => {
			gone = true;
			stop?.();
		};
	}

	/** The list opens downward from the field, opaque from its first frame:
	 * faded in, it lay half through the cards' text. */
	const unroll = (node: HTMLElement): TransitionConfig => ({
		...glidePace(node),
		css: (t) => `clip-path: inset(-4rem -4rem calc(${(1 - t) * 100}% - ${t * 4}rem))`
	});

	$effect(() => {
		if (!listboxOpen || current < 0) {
			return;
		}
		document.getElementById(`${id}-option-${current}`)?.scrollIntoView({ block: 'nearest' });
	});

	function handleInput() {
		// The server's cap, quietly: no count on a search field.
		value = capQuery(value);
		open = true;
		highlighted = null;
		clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => onsearch(value), 250);
	}

	function clear() {
		value = '';
		letHeightGo();
		clearTimeout(debounceTimer);
		onsearch('');
		inputNode?.focus();
	}

	function close() {
		open = false;
		highlighted = null;
	}

	function searchText() {
		clearTimeout(debounceTimer);
		onsearch(value);
		close();
		if (softKeyboard.current) {
			inputNode?.blur();
		}
	}

	// The text found the tag, it is not a second filter on top of it: it is
	// cleared, and the bound value has reached the page by the time
	// `ontoggle` fetches, so that fetch already runs without it.
	function toggle(name: string) {
		clearTimeout(debounceTimer);
		value = '';
		ontoggle(name);
		close();
		// A phone drops the keyboard as for an ingredient: the plate unfolds
		// and its deck shows the tag just picked.
		if (softKeyboard.current) {
			inputNode?.blur();
		}
	}

	// The same for an ingredient: the text found it and goes.
	function addIngredient(item: IngredientSuggestion) {
		clearTimeout(debounceTimer);
		value = '';
		alsoOf[item.name] = item.also;
		onaddingredient(item.name, item.key);
		close();
		// A phone drops the keyboard, so the chips' cards come into view.
		if (softKeyboard.current) {
			inputNode?.blur();
		}
	}

	function choose(index: number) {
		const row = rows[index];
		if (!row) {
			return;
		}
		if (row.kind === 'text') {
			searchText();
		} else if (row.kind === 'ingredient') {
			addIngredient(row.item);
		} else {
			toggle(row.tag.name);
		}
	}

	/** Set while a removed chip hands the focus back, which opens nothing. */
	let quietFocus = false;

	/** Puts the focus in the field without opening the list or scrolling the
	 * page as a tap on it would: after a chip's ✕, or an empty state's way
	 * out, the focus stays where the search is. */
	export function focus() {
		quietFocus = true;
		inputNode?.focus();
		quietFocus = false;
	}

	/** Drops the search still to come from the last key: the page has put a
	 * text of its own here, and asks for its list itself. */
	export function forget() {
		clearTimeout(debounceTimer);
	}

	// A chip's ✕ takes itself away: the field it stood in takes the focus,
	// except where that raises a keyboard and folds the plate over the list
	// the ✕ just changed.
	function removeChip(name: string) {
		onremoveingredient(name);
		if (!softKeyboard.current) focus();
	}

	/** Set while the plate lifts the field: the tap's click opens nothing yet. */
	let lifting = false;

	function handleFocus() {
		if (quietFocus) {
			return;
		}
		if (softKeyboard.current && onlift) {
			// The list opens once the plate stands still: opened at once, its
			// rows slid up under a finger about to tap one.
			lifting = true;
			void onlift().then(() => {
				lifting = false;
				if (document.activeElement === inputNode) open = true;
			});
			return;
		}
		open = true;
	}

	function handleKeydown(event: KeyboardEvent) {
		switch (event.key) {
			case 'ArrowDown':
				if (rows.length > 0) {
					event.preventDefault();
					open = true;
					highlighted = rowKey(rows[(current + 1) % rows.length]);
				}
				break;
			case 'ArrowUp':
				if (rows.length > 0) {
					event.preventDefault();
					open = true;
					highlighted = rowKey(rows[(current - 1 + rows.length) % rows.length]);
				}
				break;
			case 'Enter':
				event.preventDefault();
				if (listboxOpen && current >= 0) {
					choose(current);
				} else {
					searchText();
				}
				break;
			case 'Escape':
				if (listboxOpen) {
					event.preventDefault();
					close();
				}
				break;
			case 'Backspace': {
				const last = ingredients.at(-1);
				if (value === '' && last !== undefined) {
					event.preventDefault();
					onremoveingredient(last);
				}
				break;
			}
		}
	}

	function registerInput(node: HTMLInputElement) {
		inputNode = node;
		const read = () => {
			const style = getComputedStyle(node);
			room = {
				width: node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
				font: `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
			};
		};
		const observer = new ResizeObserver(read);
		observer.observe(node);
		// The web font sets the text wider than the fallback measured first.
		void document.fonts.ready.then(read);
		return () => {
			observer.disconnect();
			clearTimeout(debounceTimer);
			clearTimeout(heldTimer);
			inputNode = undefined;
		};
	}
</script>

{#snippet option(
	index: number,
	label: string,
	hint: string,
	count: number,
	selected: boolean | undefined,
	icon: 'carrot' | 'tag' | 'check'
)}
	{@const parts = matchedPart(label, query) ?? { before: label, hit: '', after: '' }}
	<!-- Read like a cookbook's index: the name, a dotted leader, and where
	     a book prints the page, how many recipes carry it. -->
	<!-- The keys belong to the field, which drives the options through
	     aria-activedescendant; the click is the pointer's way in. -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div
		id="{id}-option-{index}"
		role="option"
		aria-selected={selected}
		tabindex="-1"
		onclick={() => choose(index)}
		class="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg px-3 py-2.5 text-body hover:bg-popover-highlight {index ===
		current
			? 'bg-popover-highlight'
			: ''}"
	>
		{#if icon === 'check'}
			<Check class="mt-1 size-4 shrink-0 text-primary" aria-hidden="true" />
		{:else if icon === 'carrot'}
			<Carrot class="mt-1 size-4 shrink-0 text-text-muted" aria-hidden="true" />
		{:else}
			<TagIcon class="mt-1 size-4 shrink-0 text-text-muted" aria-hidden="true" />
		{/if}
		<span class="flex min-w-0 flex-col [overflow-wrap:anywhere]">
			<span class="line-clamp-2 {selected ? 'font-semibold' : ''}"
				>{parts.before}<b class="font-bold">{parts.hit}</b>{parts.after}</span
			>
			{#if hint}
				<span class="text-caption text-text-muted">{hint}</span>
			{/if}
		</span>
		<span
			aria-hidden="true"
			class="mb-1.5 min-w-4 flex-1 self-end border-b-2 border-dotted border-handle"
		></span>
		<span class="self-end text-body-sm text-text-muted">{count}</span>
	</div>
{/snippet}

<!-- Capture, so a press on another chip starts after this has let go. -->
<svelte:window onpointerdowncapture={release} />

{#snippet heading(text: string, headingId: string)}
	<div
		id={headingId}
		class="px-3 pt-2.5 pb-0.5 text-label font-bold text-text-muted uppercase [@media(max-height:30rem)]:sr-only"
	>
		{text}
	</div>
{/snippet}

<!-- `min-w-0` lets the field shrink on the plate's line: the `<input>`'s
     `size="20"` default otherwise counts as its least width, whatever
     `min-w-0` the input itself carries. Where the suggestions hang, the
     plate says (`listClass`). -->
<!-- No ground or frame of its own: the search plate's well is the field.
     The chips and the input wrap in a box of their own; ✕ and ⌘K follow it
     at the field's end, held on the first line. -->
<div bind:clientHeight={wrapperHeight} class="flex min-w-0 flex-1 items-start">
	<!-- What the scope changes, and beside it the picture it leaves
	     (`leavePicture`). -->
	<div class="relative flex min-w-0 flex-1">
		<div data-line class="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-3">
			<!-- The first chip takes the magnifier's place, so the chips start on
			     the plate's left edge and two short names share a phone's line. -->
			{#if ingredients.length === 0}
				<span class="ml-0.5 grid size-9 shrink-0 place-items-center">
					<Search class="size-5 shrink-0 text-text-muted" aria-hidden="true" />
				</span>
			{/if}
			{#each ingredients as name, i (name)}
				{@const also = alsoOf[name] ?? []}
				<!-- "Also covers" shows on hover, on focus of its ✕, which it
				     describes, and on a long press. The press is the touch screen's
				     way in; a keyboard gets the same through the ✕'s focus. From md
				     it stands above the chip, over the headline, so it never covers
				     the tag row or the suggestions below; a phone keeps it under the
				     chip, where a field lifted to the top still has room. -->
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<span
					onpointerdown={(event) => press(event, name)}
					onpointerup={release}
					onpointercancel={release}
					oncontextmenu={(event) => pressed === name && event.preventDefault()}
					data-token
					class="group/chip relative inline-flex h-9 items-center gap-1.5 rounded-pill bg-accent pl-2.5 text-body-sm font-semibold whitespace-nowrap text-accent-foreground select-none"
				>
					<Carrot class="size-3.5 shrink-0" aria-hidden="true" />
					{name}
					<!-- The hit area reaches 10px back over the chip's own name and 6px
					     out over the gap: 44x44 without touching the next chip or the
					     field. -->
					<button
						type="button"
						onclick={() => removeChip(name)}
						aria-label={m.search_remove_ingredient({ name })}
						aria-describedby={also.length > 0 ? `${id}-chip-${i}-also` : undefined}
						class="relative grid h-9 w-7 place-items-center opacity-80 after:absolute after:-inset-y-1.5 after:-right-1.5 after:-left-2.5 after:content-['']"
					>
						<X class="size-3.5" aria-hidden="true" />
					</button>
					{#if also.length > 0}
						<span
							id="{id}-chip-{i}-also"
							role="tooltip"
							class="pointer-events-none absolute top-full left-0 z-30 mt-1.5 w-max max-w-64 rounded-md border border-popover-border bg-popover px-2.5 py-1.5 text-caption font-normal whitespace-normal text-text shadow-card group-focus-within/chip:block group-hover/chip:block md:top-auto md:bottom-full md:mt-0 md:mb-3 {pressed ===
							name
								? 'block'
								: 'hidden'}"
						>
							{m.search_ingredient_covers({ names: also.join(', ') })}
						</span>
					{/if}
				</span>
			{/each}
			<input
				{id}
				{@attach registerInput}
				bind:value
				onbeforeinput={holdHeight}
				oninput={handleInput}
				onfocus={handleFocus}
				onclick={() => {
					// Picking a tag closes the list but keeps the focus here, so a
					// click on the field would not fire focus again.
					if (!lifting) open = true;
				}}
				onblur={close}
				onkeydown={handleKeydown}
				type="text"
				inputmode="search"
				autocomplete="off"
				spellcheck="false"
				{placeholder}
				aria-label={label ?? m.overview_search_label()}
				role={suggest ? 'combobox' : undefined}
				aria-expanded={suggest ? listboxOpen : undefined}
				aria-controls={suggest ? `${id}-listbox` : undefined}
				aria-autocomplete={suggest ? 'list' : undefined}
				aria-activedescendant={listboxOpen && current >= 0 ? `${id}-option-${current}` : undefined}
				aria-describedby={listboxOpen && query && atCap ? `${id}-cap` : undefined}
				class="h-9 min-w-20 flex-1 bg-transparent text-input outline-none placeholder:text-text-muted {ingredients.length >
				0
					? 'pl-2.5'
					: 'pl-0.5'}"
			/>
		</div>
	</div>
	<div class="flex h-9 shrink-0 items-center">
		{#if value}
			<!-- 32px wide, 44px to hit, on the first line. Its room to the edge
			     is its own: chips on a phone need that width to share a line. -->
			<button
				{@attach keepFocus()}
				type="button"
				onclick={clear}
				aria-label={m.common_remove()}
				class="relative mr-1.5 grid h-9 w-8 place-items-center rounded-pill after:absolute after:inset-x-0 after:-inset-y-1 focus-visible:outline-2 focus-visible:outline-primary pointer-fine:mr-0"
			>
				<X class="size-4 text-text-muted" aria-hidden="true" />
			</button>
		{/if}
		<button
			type="button"
			onclick={() => (palette.open = true)}
			aria-label={m.palette_open()}
			class="mr-3 ml-1 hidden rounded-sm border border-border px-1.5 py-0.5 text-micro text-text-muted transition hover:text-text pointer-fine:inline-flex"
		>
			<!-- The icon rather than the "⌘" character: no shipped face carries
			     that glyph, so a fallback font set it larger than the K and with
			     its own wide side bearings. -->
			<kbd class="inline-flex items-center gap-px"
				><Command class="size-2.5" strokeWidth={2.5} aria-hidden="true" />K</kbd
			>
		</button>
	</div>
	{#if listboxOpen}
		<!-- For assistive tech it is a multi-select listbox: `aria-selected`
		     marks the chosen tags - announced where `aria-checked` on an
		     option is not, by VoiceOver above all - and the arrow keys' place
		     travels by `aria-activedescendant` alone. The text row is an
		     action, not a choice, so it carries no `aria-selected`; an
		     ingredient is never chosen while it is offered (a chip leaves the
		     list), so it carries `false`. -->
		<!-- The frame is rounded and clips; the list scrolls inside its
		     padding, so a visible scrollbar runs inside the straight part of
		     the edge instead of squaring it off. 8px down a 20px radius the
		     curve is 4px in, which the 6px side padding clears. -->
		<!-- It goes at once: the focus has moved on by then, and a list fading
		     out under the next tap would still catch it. -->
		<div
			{@attach glides()}
			in:unroll
			class="absolute z-30 overflow-hidden rounded-3xl border border-popover-border bg-popover shadow-dialog {listClass}"
		>
			<div
				bind:this={listNode}
				style:min-height={heldHeight && closest !== query ? `${heldHeight}px` : undefined}
				class="px-1.5 py-2"
			>
				{#if query && atCap}
					<!-- Why no ingredient is offered. Outside the listbox, which may
				     hold only options and groups; the field points to it. -->
					<p
						id="{id}-cap"
						class="mx-3 mb-1 border-b border-popover-border pt-1 pb-2.5 text-body-sm text-text-muted"
					>
						{m.search_chip_limit({ max: MAX_CHIPS })}
					</p>
				{/if}
				<div
					id="{id}-listbox"
					role="listbox"
					tabindex="-1"
					aria-multiselectable="true"
					aria-label={m.overview_search_suggestions()}
					{@attach fit}
					{@attach keepFocus()}
					class="max-h-[50dvh] overflow-y-auto overscroll-contain md:max-h-[26rem]"
				>
					{#if query}
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<div
							id="{id}-option-0"
							role="option"
							aria-selected={undefined}
							tabindex="-1"
							onclick={() => choose(0)}
							class="relative flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg px-3 py-2.5 text-body hover:bg-popover-highlight {current ===
							0
								? 'bg-popover-highlight'
								: ''} {rows.length > 1 ? rule : ''}"
						>
							<Search class="mt-1 size-4 shrink-0 text-text-muted" aria-hidden="true" />
							<span class="flex min-w-0 flex-col [overflow-wrap:anywhere]">
								{m.overview_search_text({ query: value.trim() })}
								<!-- Where a search looks, so a hit in an ingredient is no surprise. -->
								<span class="text-caption text-text-muted [@media(max-height:30rem)]:hidden"
									>{m.overview_search_text_fields()}</span
								>
							</span>
						</div>
					{/if}
					{#if rows.some((row) => row.kind === 'ingredient')}
						<div role="group" aria-labelledby="{id}-ingredients">
							{@render heading(m.search_add_ingredient(), `${id}-ingredients`)}
							{#each rows as row, index (index)}
								{#if row.kind === 'ingredient'}
									{@render option(
										index,
										row.item.name,
										tickCovers(have, row.item.key)
											? m.search_ingredient_ticked()
											: row.item.also.length > 0
												? m.search_ingredient_also({ names: row.item.also.join(', ') })
												: '',
										row.item.count,
										false,
										'carrot'
									)}
								{/if}
							{/each}
						</div>
					{/if}
					{#if rows.some((row) => row.kind === 'tag')}
						<div role="group" aria-labelledby="{id}-tags">
							{@render heading(m.search_filter_tag(), `${id}-tags`)}
							{#each rows as row, index (index)}
								{#if row.kind === 'tag'}
									{@const on = active.includes(row.tag.name)}
									{@render option(index, row.tag.name, '', row.tag.count, on, on ? 'check' : 'tag')}
								{/if}
							{/each}
						</div>
					{/if}
				</div>
			</div>
		</div>
	{/if}
</div>
