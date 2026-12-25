<script lang="ts">
	import type { Snippet } from 'svelte';
	import { DropdownMenu } from 'bits-ui';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import MenuContent from './MenuContent.svelte';

	/**
	 * A photo tile's corner menu: a small pill in the tile's top right corner
	 * inside a 44px target, and the menu it opens. The items are the
	 * caller's. The tile is the positioned parent.
	 */
	let {
		label,
		class: className = '',
		children
	}: {
		/** The trigger's accessible name. */
		label: string;
		/** On the trigger, such as when it hides. */
		class?: string;
		children: Snippet;
	} = $props();
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger
		data-sortable-ignore
		aria-label={label}
		class="group/more absolute top-0 right-0 grid size-11 place-items-center pb-1 pl-1 text-text outline-none {className}"
	>
		<span
			class="grid size-6 place-items-center rounded-pill bg-surface/90 shadow-card group-focus-visible/more:outline-2 group-focus-visible/more:outline-offset-2 group-focus-visible/more:outline-primary group-data-[state=open]/more:bg-surface group-data-[state=open]/more:outline-2 group-data-[state=open]/more:outline-offset-1 group-data-[state=open]/more:outline-primary"
		>
			<Ellipsis class="size-3.5" aria-hidden="true" />
		</span>
	</DropdownMenu.Trigger>
	<MenuContent sideOffset={2} align="end" class="min-w-46">
		{@render children()}
	</MenuContent>
</DropdownMenu.Root>
