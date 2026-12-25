<script lang="ts">
	import type { Snippet } from 'svelte';
	import CutText from '#lib/components/recipe/CutText.svelte';
	import Checkbox from './Checkbox.svelte';

	/**
	 * One row of a list that picks several things: the square box first, then
	 * an optional picture, the label and a line under it. The whole row is
	 * the box's label, so a tap anywhere on it ticks.
	 */
	let {
		checked = $bindable(false),
		disabled = false,
		label,
		labelEnd,
		media,
		sub,
		children,
		onchange
	}: {
		checked?: boolean;
		disabled?: boolean;
		label: string;
		/** Small marks right after the label, such as a lock; they describe the box. */
		labelEnd?: Snippet;
		/** A picture between the box and the label. */
		media?: Snippet;
		/** Under the label, muted. */
		sub?: Snippet;
		/** The whole row beside the box, in place of `media`, the label, `labelEnd` and `sub`; `label` still names the box. */
		children?: Snippet;
		/** Called with the new state after a tick by the reader. */
		onchange?: (next: boolean) => void;
	} = $props();

	const endId = $props.id();
</script>

<label
	class={[
		'flex min-h-14 w-full items-center gap-3 rounded-md px-2 transition-colors',
		children ? 'py-1.5' : 'py-2',
		disabled ? 'cursor-default' : 'cursor-pointer hover:bg-background max-md:hover:bg-surface'
	]}
>
	<Checkbox
		bind:checked={
			() => checked,
			(next) => {
				checked = next;
				onchange?.(next);
			}
		}
		{disabled}
		{label}
		describedby={labelEnd && !children ? endId : undefined}
	/>
	{#if children}
		{@render children()}
	{:else}
		{@render media?.()}
		<span class="min-w-0 flex-1">
			<span class="flex min-w-0 items-center gap-1.5">
				<span class="grid min-w-0 grid-cols-1">
					<CutText
						as="span"
						text={label}
						type="[grid-area:1/1] line-clamp-2 text-body-sm font-medium wrap-break-word hyphens-auto [hyphenate-limit-chars:12_4_4]"
						tone="text-text"
					/>
				</span>
				{#if labelEnd}<span id={endId} class="contents">{@render labelEnd()}</span>{/if}
			</span>
			{#if sub}<span class="block text-caption text-text-muted">{@render sub()}</span>{/if}
		</span>
	{/if}
</label>
