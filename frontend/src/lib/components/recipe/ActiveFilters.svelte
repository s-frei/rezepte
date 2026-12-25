<script lang="ts">
	import ArrowDownWideNarrow from '@lucide/svelte/icons/arrow-down-wide-narrow';
	import Clock from '@lucide/svelte/icons/clock';
	import Star from '@lucide/svelte/icons/star';
	import UserRound from '@lucide/svelte/icons/user-round';
	import X from '@lucide/svelte/icons/x';
	import { flip } from 'svelte/animate';
	import { cubicOut } from 'svelte/easing';
	import { prefersReducedMotion } from 'svelte/motion';
	import { scale } from 'svelte/transition';
	import type { Author } from '#lib/api/recipes.js';
	import FoldRow from '#lib/components/ui/FoldRow.svelte';
	import PersonMark from '#lib/components/ui/PersonMark.svelte';
	import TagChip from '#lib/components/ui/TagChip.svelte';
	import { formatMinutes } from '#lib/recipe/format.js';
	import { m } from '#lib/paraglide/messages.js';

	let {
		maxMinutes,
		favoritesOnly,
		author,
		authors,
		collapsible = false,
		onopen,
		onmaxminutes,
		onfavorites,
		onauthor,
		sortLabel = '',
		defaultSortLabel = '',
		onsortreset,
		tags = [],
		ontagremove,
		onreset,
		focusfallback,
		class: className = ''
	}: {
		/** The filter panel's state, as FilterPanel gets it. */
		maxMinutes: number;
		favoritesOnly: boolean;
		author: string;
		/** For the chosen author's display name and color. */
		authors: Author[];
		/** Phones: the row rests on two lines, the rest behind "+N more", as
		 * the "Already at home" row does (`FoldRow`); opened, every chip wraps
		 * and `onreset` stands beside "Less". */
		collapsible?: boolean;
		/** Opens the filter panel, where each of these is changed. */
		onopen: () => void;
		onmaxminutes: (value: number) => void;
		onfavorites: (value: boolean) => void;
		onauthor: (value: string) => void;
		/** The order, when it is not the default one - only where the sort
		 * control is out of sight (the phone, where it lives in the panel). */
		sortLabel?: string;
		/** What the default order is called, for the chip's remove label. */
		defaultSortLabel?: string;
		/** Back to the default order. */
		onsortreset?: () => void;
		/** The chosen tags, after the panel's chips - the phone's, where no
		 * tag row shows them. */
		tags?: string[];
		ontagremove?: (name: string) => void;
		/** Clears the filters and the tags at once, as the panel's reset
		 * does; offered in the opened row. */
		onreset?: () => void;
		/** Where the keyboard goes when the last control in the row removes
		 * itself, and the row with it - the "Filters" button on the overview,
		 * not the search field, whose focus would open its suggestions. */
		focusfallback?: () => void;
		/** Classes of the row itself, e.g. desktop's tray. */
		class?: string;
	} = $props();

	type Chip = { key: string; label: string; remove: () => void; removeLabel?: string };

	let row = $state<HTMLDivElement | null>(null);
	/** Whether the collapsible row stands open; it only counts while the
	 * chips run out of room (`FoldRow`). */
	let opened = $state(false);

	const person = $derived(authors.find((entry) => entry.username === author));
	/** One entry per filter panel section that is set, the order first. */
	const chips = $derived(
		(
			[
				// The order leads: it is not a filter, but on a phone this is the
				// only place that says why the grid stands the way it does.
				sortLabel !== '' && {
					key: 'sort',
					label: sortLabel,
					remove: () => onsortreset?.(),
					removeLabel: m.overview_sort_reset({ order: defaultSortLabel })
				},
				maxMinutes > 0 && {
					key: 'time',
					label: m.overview_filter_time_upto({ duration: formatMinutes(maxMinutes) }),
					remove: () => onmaxminutes(0)
				},
				favoritesOnly && {
					key: 'favorites',
					label: m.overview_filter_favorites_heading(),
					remove: () => onfavorites(false)
				},
				author !== '' && {
					key: 'author',
					// A link to someone who has since left still names the username.
					label: person?.displayName ?? author,
					remove: () => onauthor('')
				}
			] as (Chip | false)[]
		).filter((chip): chip is Chip => chip !== false)
	);
	/** The spelled-out row: the panel's chips, then the tags. One list, so a
	 * tag after a chip that goes glides up as well. */
	const entries = $derived([
		...chips.map((chip) => ({ key: chip.key, chip, tag: '' })),
		...tags.map((tag) => ({ key: `tag:${tag}`, chip: null, tag }))
	]);
	// A new chip grows into the row and the others make room; one that is
	// dropped just goes. No outro: `keepFocus` hands the focus on once the
	// removed button is out of the document, a task after the click. Local,
	// as Svelte's transitions are, so the chips standing when the row
	// appears - a page load, the first filter - do not pop in.
	const flipDuration = $derived(prefersReducedMotion.current ? 0 : 200);
	const grow = $derived({
		start: prefersReducedMotion.current ? 1 : 0.9,
		duration: 160,
		easing: cubicOut
	});
	/** The row's buttons in order, those folded away left out. */
	function controls(): HTMLElement[] {
		return row
			? [...row.querySelectorAll<HTMLElement>('button')].filter((el) =>
					el.checkVisibility({ visibilityProperty: true })
				)
			: [];
	}

	// Almost every control here removes itself when used: a ×, a tag,
	// "Remove all". Left alone, the keyboard's focus would fall back to the
	// page, so after the update it moves to whatever took the control's
	// place: the control now at the same position, the last one to
	// `focusfallback`. The fold's toggle is one button both ways and keeps it. Whenever the control held the focus,
	// which a screen reader's double tap gives it without `:focus-visible`;
	// focusing a button after a pointer draws no ring. The fallback only for
	// the keyboard, though: it leaves the row, and a tap there would move the
	// page out from under the finger.
	async function keepFocus(event: Event) {
		const button = (event.target as Element).closest('button');
		if (!button || document.activeElement !== button) {
			return;
		}
		const keyboard = button.matches(':focus-visible');
		const index = controls().indexOf(button);
		// "All" leaves at most the order's chip; its label, not its ×, which
		// a second Enter would take the order away with.
		const clearing = button.hasAttribute('data-clear');
		// A task, not `tick()`: this listener runs before the control's own
		// handler, which Svelte delegates to the document root, so at this
		// point there is no update pending yet for `tick()` to wait for.
		await new Promise((resolve) => setTimeout(resolve));
		if (button.isConnected) {
			return;
		}
		const next = controls();
		const target = clearing ? next[0] : next[Math.min(index, next.length - 1)];
		if (target) {
			target.focus();
		} else if (keyboard) {
			focusfallback?.();
		}
	}

	// On a phone or any touch screen a 36px chip half is 44px to hit, as `TagChip` is: an `::after`
	// 44px tall around its middle, so wrapped rows 8px apart never overlap.
	const uid = $props.id();
	const HIT =
		'relative after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 md:not-pointer-coarse:after:hidden';
</script>

{#snippet icon(key: string, size: string)}
	{#if key === 'sort'}
		<ArrowDownWideNarrow class="{size} shrink-0 text-primary" aria-hidden="true" />
	{:else if key === 'time'}
		<Clock class="{size} shrink-0 text-primary" aria-hidden="true" />
	{:else if key === 'favorites'}
		<Star class="{size} shrink-0 fill-current text-primary" aria-hidden="true" />
	{:else if person}
		<!-- As on a card: the picture, or the initial on the person's color. -->
		<PersonMark {person} size="xs" />
	{:else}
		<!-- A link to someone who has since left: no picture, no color. -->
		<UserRound class="{size} shrink-0 text-text-muted" aria-hidden="true" />
	{/if}
{/snippet}

{#snippet full(chip: Chip)}
	<span
		class="inline-flex h-9 max-w-full min-w-0 shrink-0 items-center rounded-pill border border-border bg-surface text-body-sm font-medium text-text"
	>
		<button
			type="button"
			aria-haspopup="dialog"
			onclick={onopen}
			class="{HIT} inline-flex h-full min-w-0 items-center gap-1.5 rounded-l-pill pr-1 {chip.key ===
				'author' && person
				? 'pl-2'
				: 'pl-3'}"
		>
			{@render icon(chip.key, 'size-4')}
			<span class="truncate">{chip.label}</span>
		</button>
		<button
			type="button"
			onclick={chip.remove}
			aria-label={chip.removeLabel ?? m.overview_filter_remove({ name: chip.label })}
			class="{HIT} inline-flex h-full shrink-0 items-center rounded-r-pill pr-3 pl-1"
		>
			<X class="size-3.5 opacity-70" aria-hidden="true" />
		</button>
	</span>
{/snippet}

{#snippet tagChip(name: string)}
	<TagChip
		label={name}
		active
		chosen
		ariaLabel={m.overview_filter_remove({ name })}
		onclick={() => ontagremove?.(name)}
	/>
{/snippet}

<!-- Light chips, where a tag's is dark: these come from the filter panel,
     and a tap goes back there to change them, while the × drops just this
     one. Two buttons side by side in one pill, since a button cannot hold
     another. -->
<!-- The row is not a control, it only watches the clicks of the ones
     inside it - in the capture phase, a native listener, so it runs before
     their handlers, which Svelte delegates to the document root. -->
<!-- The wrapper carries the chip's own flex sizing, so a long name still
     truncates inside the row; folded away, it leaves the flow. -->
{#snippet list(hide: (key: string) => boolean)}
	{#each entries as entry (entry.key)}
		<span
			data-key={entry.key}
			class="flex max-w-full min-w-0 shrink-0 {hide(entry.key) ? 'invisible absolute!' : ''}"
			in:scale={grow}
			animate:flip={{ duration: flipDuration, easing: cubicOut }}
		>
			{#if entry.chip}
				{@render full(entry.chip)}
			{:else}
				{@render tagChip(entry.tag)}
			{/if}
		</span>
	{/each}
{/snippet}

<div bind:this={row} onclickcapture={keepFocus} class={className}>
	{#if collapsible}
		<span id="{uid}-label" class="sr-only">{m.overview_filter_chosen()}</span>
		<FoldRow
			open={opened}
			ontoggle={() => (opened = !opened)}
			watch={entries}
			labelledby="{uid}-label"
			class="-m-1"
		>
			{#snippet pills(hide)}{@render list(hide)}{/snippet}
			{#snippet actions()}
				{#if onreset}
					<!-- A quiet text action: muted, destructive only on hover and focus,
					     so it never reads as the row's one call to act. -->
					<!-- eslint-disable-next-line design/raw-button-look -- muted text action that turns destructive on hover -->
					<button
						type="button"
						data-clear
						onclick={onreset}
						aria-label={m.overview_filter_clear_all_label()}
						class="relative inline-flex h-9 shrink-0 items-center rounded-sm px-2 text-body-sm font-semibold whitespace-nowrap text-text-muted transition-colors after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 hover:text-destructive focus-visible:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
					>
						{m.overview_filter_remove_all()}
					</button>
				{/if}
			{/snippet}
		</FoldRow>
	{:else}
		{@render list(() => false)}
	{/if}
</div>
