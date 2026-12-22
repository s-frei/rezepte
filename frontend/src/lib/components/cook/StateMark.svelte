<script lang="ts" module>
	import type { LinkedRecipe } from '#lib/api/recipes.js';
	import type { Timer } from '#lib/recipe/timers.js';

	/** A recipe one can cook from here: the outer one first, then those it links. */
	export type InPlay = {
		id: string;
		slug: string;
		title: string;
		/** "1 of 3 servings". */
		amount: string;
		/** The cook changed the amount for this visit. */
		changed: boolean;
		/** The servings it is needed in. */
		need: number;
		/** How many steps it has; none makes it ingredients only. */
		steps: number;
		/** The step it stands on, 0-based; -1 before its first, null when never opened. */
		step: number | null;
		done: boolean;
		/** Its ringing timer, else the one with the least time left. */
		timer: Timer | null;
		/** The outer recipe's steps that name it, 0-based. */
		atSteps: number[];
		minutes: LinkedRecipe['totalMinutes'];
	};
</script>

<script lang="ts">
	import Bell from '@lucide/svelte/icons/bell';
	import Check from '@lucide/svelte/icons/check';
	import TimerRing from '#lib/components/timer/TimerRing.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { formatClock, fraction, remainingMs } from '#lib/recipe/timers.js';
	import { timers } from '#lib/recipe/timers.svelte.js';

	// What goes on in a recipe, one mark at a time: a ringing bell before a
	// running ring before the check of a done one, else the step it stands on.
	let {
		item,
		step = true,
		wide = false
	}: {
		item: Pick<InPlay, 'timer' | 'done' | 'step' | 'steps'>;
		/** Off where the place already says which step it is. */
		step?: boolean;
		/** A row with room: the time left beside the ring, the step a size up. */
		wide?: boolean;
	} = $props();
</script>

{#if item.timer?.state === 'ringing'}
	<Bell class="size-4 shrink-0 bell-swing text-primary" aria-hidden="true" />
	<span class="sr-only">{m.cook_state_ringing()}</span>
{:else if item.timer}
	{@const paused = item.timer.state === 'paused'}
	<span class="inline-flex shrink-0 items-center gap-1.5 text-time-foreground">
		<TimerRing fraction={fraction(item.timer, timers.now)} class="size-4" />
		{#if wide}
			<span class="text-caption font-semibold tabular-nums"
				>{formatClock(remainingMs(item.timer, timers.now))}{#if paused}<span aria-hidden="true"
						>{` · ${m.timer_paused()}`}</span
					>{/if}</span
			>
		{/if}
		<span class="sr-only">{paused ? m.cook_state_paused() : m.cook_state_running()}</span>
	</span>
{:else if item.done}
	<Check class="size-4 shrink-0 text-success-foreground" aria-hidden="true" />
	<span class="sr-only">{m.cook_state_done()}</span>
{:else if step && item.step !== null && item.step >= 0}
	<span
		class="shrink-0 font-semibold text-text-muted tabular-nums {wide
			? 'text-caption'
			: 'text-micro'}">{item.step + 1}/{item.steps}</span
	>
{/if}
