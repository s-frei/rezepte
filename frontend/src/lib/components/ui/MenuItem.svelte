<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import { DropdownMenu } from 'bits-ui';

	let {
		variant = 'default',
		class: className = 'h-11 gap-2 md:h-10',
		checked,
		children,
		...rest
	}: Omit<DropdownMenu.ItemProps, 'class'> & {
		/** `destructive` for the one item that deletes or leaves, set apart below a separator. */
		variant?: 'default' | 'primary' | 'destructive';
		/** Height and gap: `h-11 gap-2 md:h-10` (44px on a phone) unless given, so a caller never fights them. */
		class?: string;
		/** Given, the row turns a setting on and off (`onSelect`) and shows a check while it is on. */
		checked?: boolean;
	} = $props();

	const tone = {
		default: 'text-text data-highlighted:bg-popover-highlight',
		primary: 'text-accent-foreground data-highlighted:bg-popover-highlight',
		destructive: 'text-destructive data-highlighted:bg-destructive-soft'
	};
	const row = $derived(
		`flex items-center rounded-sm px-3 text-body-sm transition outline-none data-disabled:opacity-50 ${tone[variant]} ${className}`
	);
</script>

<!-- A row of a ⋯ menu. The highlight follows the pointer and the arrow keys alike;
     a disabled row stays readable at half strength. -->
{#if checked === undefined}
	<DropdownMenu.Item {...rest} class={row}>
		{@render children?.()}
	</DropdownMenu.Item>
{:else}
	<DropdownMenu.CheckboxItem {...rest} {checked} class={row}>
		{@render children?.()}
		{#if checked}<Check class="ml-auto size-4 shrink-0 text-primary" aria-hidden="true" />{/if}
	</DropdownMenu.CheckboxItem>
{/if}
