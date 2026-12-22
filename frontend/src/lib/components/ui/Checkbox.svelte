<script lang="ts">
	import { Checkbox } from 'bits-ui';

	let {
		checked = $bindable(false),
		label,
		describedby,
		disabled = false,
		indeterminate = false
	}: {
		checked?: boolean;
		label: string;
		describedby?: string;
		disabled?: boolean;
		/** Some of what the box stands for is ticked: a dash, read as "mixed". */
		indeterminate?: boolean;
	} = $props();

	// The tick draws itself only when this box was clicked: a box that loads
	// checked, or that "select all" checks, shows it at once.
	let picked = $state(false);
</script>

<!-- `tap-44` grows the 20px box to a 44px hit square for a finger; rows of 44px
     pitch keep neighbors apart. -->
<Checkbox.Root
	bind:checked
	{disabled}
	{indeterminate}
	aria-label={label}
	aria-describedby={describedby}
	onCheckedChange={() => (picked = true)}
	class="tap-44 flex size-5 shrink-0 items-center justify-center rounded-word border-[1.5px] border-text-muted bg-surface-elevated transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-40 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary"
>
	{#snippet children({ checked, indeterminate })}
		{#if indeterminate}
			<span class="h-[1.5px] w-2.5 rounded-pill bg-primary" aria-hidden="true"></span>
		{:else if checked}
			<!-- Lucide's check, its path turned around so it draws from the short
			     stroke to the long one. -->
			<svg
				xmlns="http://www.w3.org/2000/svg"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="3"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
				class="size-3.5 text-primary-foreground"
			>
				<path d="m4 12 5 5L20 6" pathLength="1" class={picked ? 'draw' : ''} />
			</svg>
		{/if}
	{/snippet}
</Checkbox.Root>

<style>
	path {
		stroke-dasharray: 1;
	}

	@media (prefers-reduced-motion: no-preference) {
		/* The way a hand ticks a box. */
		.draw {
			animation: draw 200ms var(--ease-glide) both;
		}
	}

	@keyframes draw {
		from {
			stroke-dashoffset: 1;
		}
		to {
			stroke-dashoffset: 0;
		}
	}
</style>
