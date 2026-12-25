<script lang="ts" generics="T extends string | number">
	import type { Component } from 'svelte';
	import type { LucideProps } from '@lucide/svelte';
	import { Tooltip } from 'bits-ui';
	import { rovingRadio } from '#lib/ui/roving-radio.js';

	type Option = { value: T; label: string; icon: Component<LucideProps> };

	let {
		value,
		options,
		label,
		onchange
	}: {
		value: T;
		options: Option[];
		/** Accessible name of the group. */
		label: string;
		onchange: (value: T) => void;
	} = $props();

	let buttons: HTMLButtonElement[] = $state([]);
	const index = $derived(options.findIndex((option) => option.value === value));

	// Roving tabindex, as the WAI-ARIA radio group pattern expects: only the
	// checked option is in the tab order, the keys move and check.
	function handleKey(event: KeyboardEvent, index: number) {
		rovingRadio(event, index, options.length, (next) => {
			onchange(options[next].value);
			buttons[next]?.focus();
		});
	}
</script>

<!--
	Icons only, so each option is named by its label and the label shows as a
	tooltip under a mouse; the tooltip says the same words, so it is not the
	button's description too, or a screen reader would read them twice. It
	is the settings' segmented control in the search plate's cell: a sunken
	pill track and a raised neutral thumb that glides to the chosen square
	(at once under reduced motion), the chosen icon drawn heavier. Quieter
	than the scope's sand, it is a view setting, not a place. Each square is
	44px to hit through its `::after`. Only keyboard focus opens the
	tooltip: a tap focuses the button after the finger has lifted, so every
	switch on a phone opened it, and it stayed.
-->
<Tooltip.Provider delayDuration={300} ignoreNonKeyboardFocus>
	<div
		role="radiogroup"
		aria-label={label}
		class="relative inline-flex shrink-0 items-center rounded-pill border border-handle bg-background p-0.5"
	>
		{#if index >= 0}
			<span
				aria-hidden="true"
				class="absolute top-0.5 left-0.5 size-9 rounded-pill bg-surface-elevated shadow-card ring-1 ring-text-muted/80 transition-transform duration-(--duration-glide) ease-glide ring-inset motion-reduce:transition-none dark:ring-text-muted/60"
				style:transform="translateX(calc({index} * 100%))"
			></span>
		{/if}
		{#each options as option, i (option.value)}
			{@const checked = option.value === value}
			<Tooltip.Root>
				<Tooltip.Trigger>
					{#snippet child({ props })}
						<!-- eslint-disable-next-line design/raw-button-look -- a radio segment of the size track, not an action pill -->
						<button
							{...props}
							bind:this={buttons[i]}
							aria-describedby={undefined}
							type="button"
							role="radio"
							aria-checked={checked}
							aria-label={option.label}
							tabindex={checked ? 0 : -1}
							onclick={() => onchange(option.value)}
							onkeydown={(event) => handleKey(event, i)}
							class="relative inline-flex size-9 items-center justify-center rounded-pill transition after:absolute after:inset-x-0 after:-inset-y-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary {checked
								? 'text-text'
								: 'text-text-muted hover:text-text'}"
						>
							<option.icon class="size-4.5" strokeWidth={checked ? 2.5 : 2} aria-hidden="true" />
						</button>
					{/snippet}
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Content
						side="bottom"
						sideOffset={6}
						class="z-50 rounded-md border border-popover-border bg-popover px-2.5 py-1.5 text-micro font-semibold text-text shadow-dialog"
					>
						{option.label}
					</Tooltip.Content>
				</Tooltip.Portal>
			</Tooltip.Root>
		{/each}
	</div>
</Tooltip.Provider>
