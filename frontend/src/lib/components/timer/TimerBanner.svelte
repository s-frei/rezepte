<script lang="ts">
	import Button from '#lib/components/ui/Button.svelte';
	import Bell from '@lucide/svelte/icons/bell';
	import { m } from '#lib/paraglide/messages.js';
	import type { Timer } from '#lib/recipe/timers.js';
	import { timers } from '#lib/recipe/timers.svelte.js';
	import { narrow } from '#lib/ui/narrow.js';
	import TimerName from './TimerName.svelte';
	import { timerLine } from './status';

	let {
		timer,
		showRecipe,
		onopen,
		slim = false
	}: {
		timer: Timer;
		showRecipe: boolean;
		/** Cook mode: the text of another recipe's banner opens the timer's step. */
		onopen?: () => void;
		/** A low screen: one row, another recipe's name cut to it and without the phrase. */
		slim?: boolean;
	} = $props();

	const name = $derived(m.timer_name({ number: timer.step + 1, phrase: timer.phrase }));
</script>

<!-- `role="alert"`: a banner that appears is announced once, which is the
     end of the timer for a screen reader; the countdown itself never is. -->
<div
	role="alert"
	class="ringing-halo flex items-center gap-3 rounded-2xl bg-primary pr-2 pl-3.5 text-primary-foreground {slim
		? 'py-1'
		: 'py-2'}"
>
	{#snippet body()}
		<Bell class="size-6 shrink-0 bell-swing" aria-hidden="true" />
		<span
			class="flex min-w-0 flex-1 text-left leading-tight {slim
				? 'items-baseline gap-2'
				: 'flex-col'}"
		>
			<span class="font-semibold {slim ? 'text-body' : 'text-card'}">{m.timer_done()}</span>
			{#if showRecipe && !slim}
				{#if narrow.current}
					<!-- A phone's step has no room for a long name, least of all under two banners. -->
					<span
						data-timer-name
						class="line-clamp-2 text-caption font-medium text-balance break-words hyphenate-words"
						>{timerLine(timer)}</span
					>
				{:else}
					<TimerName {timer} class="text-caption font-medium" />
				{/if}
				<span class="text-micro font-medium opacity-90">{timer.phrase}</span>
			{:else}
				<span data-timer-name class="truncate text-caption font-medium"
					>{showRecipe ? timerLine(timer) : name}</span
				>
			{/if}
		</span>
	{/snippet}
	{#if onopen}
		<button
			type="button"
			onclick={onopen}
			aria-label={m.timer_open({ name: `${timer.recipeTitle} · ${name}` })}
			class="-my-2 -ml-3.5 flex min-w-0 flex-1 items-center gap-3 self-stretch rounded-l-2xl py-2 pl-3.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-foreground"
		>
			{@render body()}
		</button>
	{:else}
		{@render body()}
	{/if}
	<Button
		variant="accent"
		size={slim ? 'sm' : undefined}
		class="shrink-0"
		onclick={() => timers.stop(timer.id)}
	>
		{m.timer_off()}
	</Button>
</div>
