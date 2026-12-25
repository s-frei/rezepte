<script lang="ts" module>
	import type { PantryItem } from '#lib/api/recipes.js';

	// The row rests on two lines; "+N more" opens this row only, so a new
	// row (any filter changed) starts folded. Raw, since a proxied copy of
	// `row` would never equal `row`. Held by the module, not the instance:
	// the row moves from the plate's slot to its foot and back as a card
	// takes and lets go of the focus, and stays open across that.
	let openRow = $state.raw<PantryItem[] | null>(null);
	// A focused card's pills fold the same way, opened per card so ticking
	// pills never closes it.
	let openFor = $state<string | null>(null);
</script>

<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import House from '@lucide/svelte/icons/house';
	import Info from '@lucide/svelte/icons/info';
	import List from '@lucide/svelte/icons/list';
	import { Popover } from 'bits-ui';
	import { tick } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { coveredBy, ownTick, ownTickCount, withTicks } from '#lib/recipe/ticks.js';
	import Button from '#lib/components/ui/Button.svelte';
	import FoldRow from '#lib/components/ui/FoldRow.svelte';
	import PopoverPanel from '#lib/components/ui/PopoverPanel.svelte';
	import TickMark from '#lib/components/ui/TickMark.svelte';

	let {
		row,
		ticked,
		focus,
		ontoggle,
		onclear,
		ondone,
		onhover
	}: {
		/** What the ranked cards miss, in order, once per key; frozen by the page. */
		row: PantryItem[];
		/** The user's own ticks. */
		ticked: PantryItem[];
		/** The card the row is focused on: only its missing items. */
		focus: { title: string; missing: PantryItem[] } | null;
		/** Ticks an item, or unticks the tick behind it (its own, or the one covering it). */
		ontoggle: (item: PantryItem) => void;
		/** "Clear ticks": the page clears them and offers the undo toast. */
		onclear: () => void;
		/** "Done" leaves the focused mode. */
		ondone: () => void;
		/** A mouse over a pill names its ingredient (null on leaving), for the cards to mark. */
		onhover?: (item: PantryItem | null) => void;
	} = $props();

	const id = $props.id();
	const open = $derived(focus ? openFor === focus.title : openRow === row);
	function toggle() {
		if (focus) openFor = open ? null : focus.title;
		else openRow = open ? null : row;
	}

	const items = $derived(focus ? focus.missing : withTicks(row, ticked));
	const count = $derived(ownTickCount(ticked));
	const hintText = $derived(m.ticks_hint({ stamp: '\u0000' }).split('\u0000'));
	const focusText = $derived(
		!focus
			? []
			: (focus.missing.length > 0 ? m.ticks_focus : m.ticks_focus_all_there)({
					title: '\u0000'
				}).split('\u0000')
	);

	let about = $state(false);
	let trigger = $state<HTMLElement | null>(null);

	/** "Clear ticks" from the label's popup: the popup goes first, so the
	 * cards' glide never starts with it still on the page, and the focus
	 * goes back to the label, which the undo toast leaves alone. */
	async function clearFromPopup() {
		about = false;
		await tick();
		trigger?.focus({ preventScroll: true });
		onclear();
	}
</script>

{#snippet pill(item: PantryItem, folded = false)}
	{@const by = coveredBy(item, ticked)}
	{@const on = ownTick(item, ticked) !== null}
	<!-- eslint-disable-next-line design/raw-button-look -- a tick row: a toggle line holding an ingredient, not an action pill -->
	<button
		type="button"
		aria-pressed={on || by !== null}
		aria-label={by ? m.ticks_covered({ name: item.name, by: by.name }) : undefined}
		title={by ? m.ticks_covered({ name: item.name, by: by.name }) : undefined}
		data-key={item.key}
		onclick={() => ontoggle(by ?? item)}
		onpointerenter={(event) => event.pointerType === 'mouse' && onhover?.(item)}
		onpointerleave={(event) => event.pointerType === 'mouse' && onhover?.(null)}
		class="relative inline-flex h-10 max-w-full min-w-0 shrink-0 items-center gap-1.75 rounded-pill border pr-3 pl-1.5 text-body-sm font-medium whitespace-nowrap transition-[background-color,border-color,color] after:absolute after:-inset-x-1 after:-inset-y-0.75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary {by
			? 'border-dashed border-handle bg-transparent text-text'
			: on
				? 'border-accent bg-accent text-accent-foreground'
				: 'border-border bg-surface text-text hover:border-handle'} {folded
			? 'invisible absolute!'
			: ''}"
	>
		<TickMark checked={on} covered={by !== null} size="md" />
		<!-- A long name ends in an ellipsis rather than pushing the row
		     past the plate; its full text stays the button's name. -->
		<span class="flex min-w-0 items-baseline">
			<span class="truncate">{item.name}</span>
			{#if by}<span class="shrink-0 text-caption text-text-muted">&nbsp;·&nbsp;{by.name}</span>{/if}
		</span>
	</button>
{/snippet}

{#snippet label()}
	<!-- The row's name leads its first line, a pill's height without a
	     pill's frame, and opens what the row is for and the ticks to clear.
	     A tick count stands in its icon's place, the same width, so no pill
	     moves on the first tick. -->
	<Popover.Root bind:open={about}>
		<Popover.Trigger
			bind:ref={trigger}
			data-lead
			aria-label="{m.ticks_heading()}, {count > 0 ? m.ticks_count({ count }) : m.ticks_about()}"
			class="relative inline-flex h-10 shrink-0 items-center gap-1.5 rounded-pill pr-1.5 text-body-sm font-semibold whitespace-nowrap text-text transition-colors after:absolute after:inset-x-0 after:-inset-y-0.75 hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary data-[state=open]:text-primary"
		>
			<House class="size-4 text-primary" aria-hidden="true" />
			{m.ticks_heading()}
			{#if count > 0}
				<span
					aria-hidden="true"
					class="grid size-5 place-items-center rounded-pill bg-inverse text-micro font-bold text-inverse-foreground tabular-nums"
					>{count}</span
				>
			{:else}
				<span class="grid size-5 place-items-center text-text-muted"
					><Info class="size-4" aria-hidden="true" /></span
				>
			{/if}
		</Popover.Trigger>
		<!-- "Clear ticks" does not light up as if about to be pressed: the
		     popup takes the focus itself. -->
		<PopoverPanel
			label={m.ticks_about()}
			arrow
			alignOffset={-14}
			class="w-80 p-4 text-body-sm text-text"
		>
			<p class="flex items-center gap-2 font-display text-body font-semibold">
				<House class="size-4 text-primary" aria-hidden="true" />{m.ticks_heading()}
			</p>
			<p class="mt-2">{m.ticks_explain()}</p>
			<p class="mt-2 text-text-muted">
				{hintText[0]}<span
					class="mx-0.5 inline-flex items-center gap-1 rounded-pill border border-popover-border bg-popover-highlight px-2 py-0.5 align-middle text-micro font-bold text-text"
					><List class="size-3.5" aria-hidden="true" />{m.ticks_hint_stamp()}</span
				>{hintText[1]}
			</p>
			{#if count > 0}
				<div class="mt-3 flex items-center justify-between gap-3 border-t border-border pt-1">
					<span class="text-text-muted">{m.ticks_count({ count })}</span>
					<Button variant="text" size="sm" onclick={clearFromPopup} class="h-11">
						{m.ticks_clear()}
					</Button>
				</div>
			{/if}
		</PopoverPanel>
	</Popover.Root>
{/snippet}

{#if focus}
	<!--
		Focused on a card the row lists only that card's missing items and
		"Done", which sits in the header below `lg` and at the right from
		there: a two-column grid, a flex row from `lg` with Done last.
	-->
	<div
		class="grid grid-cols-[minmax(0,1fr)_auto] content-start items-center gap-x-3 lg:flex lg:items-start"
	>
		<div class="flex min-h-7 min-w-0 items-center gap-x-1.5 text-body-sm lg:min-h-10 lg:shrink-0">
			<span id="{id}-label" class="min-w-0 truncate font-bold lg:overflow-visible">
				{focusText[0]}<em
					class="font-display text-body font-semibold text-accent-foreground italic dark:text-primary"
					>{focus.title}</em
				>{focusText[1]}
			</span>
		</div>
		{#if items.length > 0}<div class="col-span-2 min-w-0 lg:flex-1">
				<!-- Up to five rows stand open, fewer on a short screen, which
				     must keep the focused card's lines in view under the sticky
				     row; beyond that the pills scroll inside. -->
				<FoldRow
					{open}
					ontoggle={toggle}
					watch={items}
					cap="sheet"
					labelledby="{id}-label"
					class="-m-1 mt-0.5 lg:-mt-1"
				>
					{#snippet pills(hide)}
						{#each items as item (item.key)}{@render pill(item, hide(item.key))}{/each}
					{/snippet}
				</FoldRow>
			</div>{/if}
		<!-- After the pills in the document, so Tab reaches it last; below
		     `lg` it is placed back into the header's second column. A text
		     action: 44px under a finger, 40px beside the pills for a mouse. -->
		<Button
			variant="text"
			onclick={ondone}
			class="max-lg:col-start-2 max-lg:row-start-1 lg:h-10 lg:self-start pointer-coarse:h-11"
		>
			<Check class="size-4" strokeWidth={3} aria-hidden="true" />{m.ticks_done()}
		</Button>
	</div>
{:else}
	<!-- At rest the row wraps at every width: its label leads the first line,
	     two lines rest, the rest behind "+N more". The group is named by a
	     label outside it, not by the button inside it. -->
	<span id="{id}-label" class="sr-only">{m.ticks_heading()}</span>
	<FoldRow
		{open}
		ontoggle={toggle}
		watch={items}
		labelledby="{id}-label"
		class="-m-1 mt-0.5 lg:-mt-1"
	>
		{#snippet pills(hide)}
			{@render label()}
			{#each items as item (item.key)}{@render pill(item, hide(item.key))}{/each}
		{/snippet}
	</FoldRow>
{/if}
