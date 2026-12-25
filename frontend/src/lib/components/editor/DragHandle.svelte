<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';
	import GripVertical from '@lucide/svelte/icons/grip-vertical';
	import { dragHandle } from 'svelte-dnd-action';
	import { pickUp } from '#lib/recipe/dnd.js';

	/**
	 * The handle of a row in a `dragHandleZone`. A div with the button role,
	 * not a <button>: svelte-dnd-action ignores Space and Enter on anything
	 * with a `disabled` property, so a <button> handle could never start a
	 * keyboard drag. A press picks its row up (`pickUp`).
	 *
	 * With `position` it is the step's pill: grip and number on the accent,
	 * the ring on the pill, its hit area widened to 44px (from the padding
	 * box, inside a border the caller may give it). The number carries
	 * `data-position`, so a dragged copy can show where it would land.
	 * Without, it is the ingredient row's grip, a slim pill in a 44px cell
	 * that takes the ring.
	 */
	let {
		label,
		position,
		held = false,
		class: className = '',
		...rest
	}: HTMLAttributes<HTMLDivElement> & {
		label: string;
		position?: number;
		/** A keyboard drag holds its row: the pill keeps the ring while the library focuses the row. */
		held?: boolean;
		class?: string;
	} = $props();
</script>

{#if position !== undefined}
	<div
		{...rest}
		use:dragHandle
		onpointerdown={pickUp}
		role="button"
		tabindex="0"
		aria-label={label}
		data-handle
		class="h-7.5 cursor-grab touch-none rounded-pill bg-accent font-display text-body-sm font-semibold text-accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary {held
			? 'outline-2 outline-offset-2 outline-primary'
			: ''} {className}"
	>
		<span aria-hidden="true" class="absolute -inset-x-1 -inset-y-2.25"></span>
		<span class="relative flex items-center justify-center gap-1 pr-2.5 pl-2">
			<GripVertical class="size-3.5 shrink-0 opacity-75" aria-hidden="true" />
			<span data-position>{position}</span>
		</span>
	</div>
{:else}
	<div
		{...rest}
		use:dragHandle
		onpointerdown={pickUp}
		role="button"
		tabindex="0"
		aria-label={label}
		data-handle
		class="relative flex h-11 cursor-grab touch-none items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary @xl:h-10 {className}"
	>
		<span
			aria-hidden="true"
			class="absolute inset-y-0 -right-1.5 -left-4.5 @xl:-right-2 @xl:-left-4"
		></span>
		<span
			class="flex h-8 w-5 items-center justify-center rounded-pill bg-accent text-accent-foreground/70 @xl:h-7"
		>
			<GripVertical class="size-4" aria-hidden="true" />
		</span>
	</div>
{/if}
