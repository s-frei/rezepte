<script lang="ts">
	import { Checkbox } from 'bits-ui';
	import { prefersReducedMotion } from 'svelte/motion';
	import { backOut } from 'svelte/easing';
	import { scale } from 'svelte/transition';
	import Check from '@lucide/svelte/icons/check';

	// The round tick of an ingredient line, on its first line however far the
	// name wraps. The `::after` takes the tap to 44px; the border is outside
	// it. A pointer over the `group/tick` around it (hover-capable only) rings
	// it in primary.
	let {
		id,
		label,
		checked,
		indeterminate = false,
		ontoggle
	}: {
		id: string;
		label: string;
		checked: boolean;
		/** Some of what the line stands for is ticked: a dash, read as "mixed". */
		indeterminate?: boolean;
		ontoggle: () => void;
	} = $props();

	// The check springs in; taking it back has no out transition, so it snaps.
	const grow = $derived(prefersReducedMotion.current ? 0 : 150);
</script>

<Checkbox.Root
	{id}
	{checked}
	{indeterminate}
	onCheckedChange={ontoggle}
	aria-label={label}
	class="relative col-start-1 row-start-1 mt-[calc((1lh_-_20px)/2)] flex size-5 items-center justify-center self-start rounded-full border-[1.5px] border-handle text-body transition after:absolute after:-inset-3.5 after:content-[''] data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary group-hover/tick:data-[state=unchecked]:border-primary group-hover/tick:data-[state=unchecked]:bg-primary/10"
>
	{#snippet children({ checked, indeterminate })}
		{#if indeterminate}
			<span class="h-[1.5px] w-2 rounded-pill bg-primary" aria-hidden="true"></span>
		{:else if checked}
			<span class="flex" in:scale={{ start: 0.4, duration: grow, easing: backOut }}>
				<Check class="size-3 text-primary-foreground" aria-hidden="true" />
			</span>
		{/if}
	{/snippet}
</Checkbox.Root>
