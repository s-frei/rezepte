<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import { scale } from 'svelte/transition';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import { formatServings } from '#lib/recipe/format.js';
	import { stepServings } from '#lib/recipe/servings.js';
	import { m } from '#lib/paraglide/messages.js';

	let {
		value,
		min = 0,
		label,
		changed = false,
		ground = 'surface',
		waiting = false,
		unknown = false,
		onchange,
		class: className = ''
	}: {
		/** Current servings, 1-99; a linked recipe's may be a fraction, below 1 too. */
		value: number;
		/** Fewer than this cannot be asked for. */
		min?: number;
		/** What stands between the buttons in place of the servings: "1 of 3 servings". */
		label?: string;
		/** The label is not what was asked for. */
		changed?: boolean;
		/** What the pill stands on: a card, a bottom sheet, or a dialog that is one on phones. */
		ground?: keyof typeof GROUNDS;
		/** The value may be about to change: it dims, and nothing can be pressed. */
		waiting?: boolean;
		/** There is no value yet: its place stays empty. */
		unknown?: boolean;
		/** Called with the next value; the owner clamps and persists it. */
		onchange: (next: number) => void;
		class?: string;
	} = $props();

	/** The pill's own color, and its first button's, that show on each ground. */
	const GROUNDS = {
		surface: ['bg-background', 'bg-surface'],
		sheet: ['bg-surface', 'bg-background'],
		dialog: ['bg-surface md:bg-background', 'bg-background md:bg-surface']
	};
	const [pill, minus] = $derived(GROUNDS[ground]);

	const duration = $derived(prefersReducedMotion.current ? 0 : 150);
	const next = (delta: 1 | -1) => Math.max(stepServings(value, delta), Math.min(min, value));
	const atMin = $derived(waiting || next(-1) === value);
	const atMax = $derived(waiting || next(1) === value);

	/** The count in the display face, what it counts beside it. */
	const text = $derived(label ?? formatServings(value));
	const count = $derived(text.match(/^[\p{N}.,\s]+/u)?.[0].trimEnd() ?? '');

	/**
	 * The boundary buttons stay enabled and only announce `aria-disabled`:
	 * a truly `disabled` button loses focus the moment it is pressed at 1 or
	 * 99, which drops a keyboard user out of the stepper. The click is
	 * swallowed here instead.
	 */
	function step(delta: 1 | -1) {
		const to = next(delta);
		if (to !== value && !waiting) onchange(to);
	}

	const buttonClass =
		'relative inline-flex size-8 shrink-0 items-center justify-center rounded-full transition after:absolute after:-inset-1.5 hover-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary active:scale-[.98] aria-disabled:opacity-40 aria-disabled:pointer-events-none';
</script>

<div
	role="group"
	aria-label={m.recipe_servings()}
	class="inline-flex min-h-10 min-w-0 items-center gap-1 rounded-pill p-1 {pill} {className}"
>
	<button
		type="button"
		aria-label={m.servings_decrease()}
		aria-disabled={atMin}
		onclick={() => step(-1)}
		class="{buttonClass} {minus} text-text shadow-card"
	>
		<Minus class="size-4" aria-hidden="true" />
	</button>
	<!-- `{#key}` re-mounts the number on every change so the `in:` transition
	     runs; with no `out:` the old value leaves instantly and nothing
	     overlaps. `aria-live` reads the new count to screen readers. -->
	<span
		class="min-w-[104px] px-1 text-center whitespace-nowrap transition-opacity duration-160 motion-reduce:transition-none {unknown
			? 'invisible'
			: waiting
				? 'opacity-40'
				: ''}"
		aria-live="polite"
	>
		{#key value}
			<span class="inline-block" in:scale={{ duration, start: 0.8 }}>
				<span
					class="font-display text-body-lg font-semibold tabular-nums {changed
						? 'text-accent-foreground dark:text-primary'
						: ''}">{count}</span
				>
				<span class="text-caption text-text-muted">{text.slice(count.length)}</span>
			</span>
		{/key}
	</span>
	<button
		type="button"
		aria-label={m.servings_increase()}
		aria-disabled={atMax}
		onclick={() => step(1)}
		class="{buttonClass} bg-primary text-primary-foreground"
	>
		<Plus class="size-4" aria-hidden="true" />
	</button>
</div>
