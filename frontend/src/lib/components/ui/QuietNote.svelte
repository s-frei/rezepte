<script lang="ts">
	import type { Component, Snippet } from 'svelte';

	/**
	 * A fact that belongs to what stands around it: an icon and muted words on
	 * the page's ground. For what calls for attention there is `Notice`.
	 */
	let {
		icon: Icon,
		iconClass = '',
		roomy = false,
		centered = false,
		class: klass = 'py-2.5',
		children,
		...rest
	}: {
		icon: Component<{ class?: string; 'aria-hidden'?: 'true' }>;
		iconClass?: string;
		/** In body text, where it stands alone. */
		roomy?: boolean;
		/** The icon beside the middle of the words, not their first line. */
		centered?: boolean;
		/** Its height: padding, a least one. */
		class?: string;
		children: Snippet;
	} & { [data: `data-${string}`]: unknown } = $props();
</script>

<!-- `flex-wrap` alone lets `content-center` center words shorter than a least height. -->
<div
	{...rest}
	class="flex flex-wrap content-center rounded-md bg-background text-pretty text-text-muted {centered
		? 'items-center'
		: 'items-start'} {roomy ? 'gap-2 px-4 text-body-sm' : 'gap-3 px-3 text-caption/[1.35]'} {klass}"
>
	<Icon class="size-4.5 shrink-0 {iconClass}" aria-hidden="true" />
	<span class="min-w-0 flex-1 break-words">{@render children()}</span>
</div>
