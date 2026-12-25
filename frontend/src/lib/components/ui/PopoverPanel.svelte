<script lang="ts">
	import { Popover } from 'bits-ui';
	import type { Snippet } from 'svelte';

	let {
		label,
		arrow = false,
		alignOffset = 0,
		class: className = '',
		children
	}: {
		/** The popup's name: it is a dialog of its own. */
		label: string;
		/** An arrow onto the trigger, for a popup that explains it. */
		arrow?: boolean;
		/** Moves the popup along its trigger, e.g. to set the arrow on an icon. */
		alignOffset?: number;
		class?: string;
		children: Snippet;
	} = $props();

	let content = $state<HTMLElement | null>(null);
	// The arrow's box; with it the popup stands the arrow's height off the
	// trigger and a hairline more, without it a small gap.
	const ARROW = { width: 22, height: 11 };
	const GAP = 6;
</script>

<!-- Inside a `Popover.Root`, after its trigger. Opened by a tap, nothing in
     it lights up as if picked: the popup itself takes the focus, and Tab
     moves into it. It is focused before it is placed, so a scroll to it
     would jump the page. Escape hands the focus back to the trigger. -->
<Popover.Portal>
	<Popover.Content
		bind:ref={content}
		role="dialog"
		aria-label={label}
		tabindex={-1}
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			content?.focus({ preventScroll: true });
		}}
		side="bottom"
		align="start"
		sideOffset={arrow ? ARROW.height + 2 : GAP}
		{alignOffset}
		collisionPadding={12}
		class="z-50 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-popover-border bg-popover shadow-dialog outline-none {className}"
	>
		{#if arrow}
			<Popover.Arrow width={ARROW.width} height={ARROW.height} class="popover-arrow" />
		{/if}
		{@render children()}
	</Popover.Content>
</Popover.Portal>
