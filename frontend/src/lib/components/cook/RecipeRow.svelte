<script lang="ts">
	import BookOpen from '@lucide/svelte/icons/book-open';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Clock from '@lucide/svelte/icons/clock';
	import { m } from '#lib/paraglide/messages.js';
	import { formatMinutes } from '#lib/recipe/format.js';
	import { stepsText } from '#lib/recipe/links.js';
	import DotLine from '#lib/components/ui/DotLine.svelte';
	import StateMark, { type InPlay } from './StateMark.svelte';

	// The inside of a recipe's button, in the open recipe list and on the card
	// of "Goes with it": book, name in full, and an arrow to where the tap
	// leads: aside into its cook mode, up for the ingredient sheet and the list
	// that folds. The line below begins with the time or the state, so it stands
	// in one place whatever wraps, then the amount, on a line of its own where
	// the two do not fit. The steps always have theirs.
	let {
		item,
		card = false,
		open = false
	}: {
		item: InPlay;
		/** Before step 1: adds the step that needs it and, until it is started, its time. */
		card?: boolean;
		/** The recipe on screen: its step is in the header, and the tap folds the list. */
		open?: boolean;
	} = $props();

	/** Only ingredients: a card, never the outer recipe, which may have nothing but linked steps. */
	const bare = $derived(card && item.steps === 0);
	const started = $derived(
		item.timer !== null || item.done || (item.step !== null && item.step >= 0)
	);
	/** Whether `StateMark` has anything to show. */
	const marked = $derived(started && (!open || item.timer !== null || item.done));
	const time = $derived(card && !started ? formatMinutes(item.minutes) : '');
	/** A bell or a check: no words of its own, so no dot parts it from the amount. */
	const icon = $derived(item.timer ? item.timer.state === 'ringing' : item.done);
	const steps = $derived(card ? stepsText(item.atSteps, m.cook_for_step, m.cook_for_steps) : null);
</script>

{#snippet amount()}
	{#if icon}{@render mark()}{/if}
	<span class={item.changed && !bare ? 'text-accent-foreground dark:text-primary' : ''}
		>{bare ? m.cook_only_ingredients() : item.amount}</span
	>
{/snippet}

{#snippet mark()}
	<span class="inline-flex h-[1lh] items-center gap-1 align-top whitespace-nowrap">
		{#if time}
			<Clock class="size-3.5" aria-hidden="true" />{time}
		{:else if card && !item.timer && !item.done && item.step !== null}
			{m.cook_step_counter({ number: item.step + 1, count: item.steps })}
		{:else}
			<StateMark {item} step={!open} wide />
		{/if}
	</span>
{/snippet}

<BookOpen data-part class="size-4 shrink-0 row-part text-text-muted" aria-hidden="true" />
<span class="min-w-0 flex-1 text-left leading-tight">
	<span
		data-name
		data-part
		class="block row-part text-body leading-tight font-semibold text-pretty break-words hyphens-auto text-text [hyphenate-limit-chars:12_6_6]"
		>{item.title}</span
	>
	<span
		class="mt-0.5 block text-caption text-text-muted opacity-[clamp(0,(var(--unfold,1)-0.3)/0.4,1)]"
	>
		<DotLine parts={[...(!icon && (time || marked) ? [mark] : []), amount]} />
		{#if steps}<span class="block">{steps}</span>{/if}
	</span>
</span>
<ChevronDown
	data-part
	class="size-5 shrink-0 row-part text-text-muted {open
		? 'rotate-[calc(var(--unfold,1)*180deg)]'
		: bare
			? 'rotate-180'
			: '-rotate-90'}"
	aria-hidden="true"
/>
