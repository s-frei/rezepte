<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { Dialog } from 'bits-ui';
	import Button from './Button.svelte';
	import ResponsiveDialog from './ResponsiveDialog.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { narrow } from '#lib/ui/narrow.js';

	/**
	 * A titled list of `LinkRow`s: a sheet on the phone (closed by its handle),
	 * a dialog on the computer with "Close" at its foot. The title and its line
	 * stay in view while a long list scrolls under them. `foot` is pinned under
	 * the rows, beside "Close" from `md`, and the rows fade into it once they
	 * overflow.
	 */
	let {
		open = $bindable(false),
		title,
		text,
		children,
		foot
	}: {
		open?: boolean;
		title: string;
		text?: string;
		/** The `LinkRow`s. */
		children: Snippet;
		/** Pinned under the scrolling rows, e.g. an `AddRow`. */
		foot?: Snippet;
	} = $props();

	let overflows = $state(false);

	// Whether the rows run past the scroller they sit in (the sheet's body or
	// the dialog's box), which differs by layout, so it is found, not passed.
	const watchOverflow: Attachment<HTMLElement> = (list) => {
		let scroller: HTMLElement | null = list.parentElement;
		while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY))
			scroller = scroller.parentElement;
		if (!scroller) return;
		const box = scroller;
		const measure = () => (overflows = box.scrollHeight > box.clientHeight + 1);
		const observer = new ResizeObserver(measure);
		observer.observe(box);
		observer.observe(list);
		return () => observer.disconnect();
	};
</script>

{#snippet body()}
	<!-- Pinned to the scroller's top edge, reaching over its padding and sides
	     as the footer does at the foot, on the ground of the sheet or dialog. -->
	<div
		class="sticky top-0 z-10 -mx-5 bg-background px-5 pb-3 md:-top-(--dialog-pad) md:-mx-7 md:-mt-(--dialog-pad) md:bg-surface md:px-7 md:pt-(--dialog-pad)"
	>
		<Dialog.Title class="font-display text-heading font-medium text-balance">{title}</Dialog.Title>
		{#if text}
			<Dialog.Description class="mt-1 text-body-sm text-pretty text-text-muted"
				>{text}</Dialog.Description
			>
		{/if}
	</div>
	<ul class="-mx-2 mt-1" {@attach watchOverflow}>
		{@render children()}
	</ul>
{/snippet}

{#snippet footer()}
	{#if foot && overflows}
		<div
			class="pointer-events-none absolute inset-x-0 bottom-full h-10 bg-linear-to-t from-background md:from-surface"
			aria-hidden="true"
		></div>
	{/if}
	{@render foot?.()}
	{#if !narrow.current}
		<Button variant="cancel" onclick={() => (open = false)}>{m.common_close()}</Button>
	{/if}
{/snippet}

<ResponsiveDialog
	bind:open
	bodyClass="pb-6"
	footerClass="relative flex px-3 pt-2"
	actions={narrow.current ? undefined : 'mt-4'}
	{body}
	footer={foot || !narrow.current ? footer : undefined}
/>
