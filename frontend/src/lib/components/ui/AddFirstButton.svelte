<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import Plus from '@lucide/svelte/icons/plus';
	import Button from './Button.svelte';

	/** An empty page's call to add its first thing; the plus turns on hover. */
	let { children, ...rest }: ComponentProps<typeof Button> = $props();
</script>

<Button
	{...rest}
	variant="primary"
	size="lg"
	class="group h-12! whitespace-nowrap shadow-cta max-md:px-3"
>
	<Plus
		aria-hidden="true"
		strokeWidth={2.5}
		class="size-5 transition-transform duration-300 ease-spring group-hover:rotate-90 motion-reduce:transition-none"
	/>
	{@render children?.()}
</Button>
