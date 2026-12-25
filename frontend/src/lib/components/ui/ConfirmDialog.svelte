<script lang="ts">
	import { Dialog } from 'bits-ui';
	import type { Snippet } from 'svelte';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import { m } from '#lib/paraglide/messages.js';
	import type { Failure } from '#lib/recipe/access.js';
	import Button from './Button.svelte';
	import Notice from './Notice.svelte';
	import ResponsiveDialog from './ResponsiveDialog.svelte';

	let {
		open = $bindable(false),
		title,
		text,
		confirmLabel,
		cancelLabel = m.common_cancel(),
		destructive = false,
		returnFocus = true,
		onconfirm,
		attempt,
		children
	}: {
		open?: boolean;
		title: string;
		text: string;
		confirmLabel: string;
		cancelLabel?: string;
		destructive?: boolean;
		/** False: a confirm hands no focus back, as it takes its trigger away; the caller places it. */
		returnFocus?: boolean;
		onconfirm?: () => void;
		/**
		 * Instead of `onconfirm`: the dialog waits for it and closes once it
		 * answers null. A failure stands in the dialog, for another try.
		 */
		attempt?: () => Promise<Failure | null>;
		/** Shown under the text: what the confirmation is about, in detail. */
		children?: Snippet;
	} = $props();

	let confirmed = false;
	let busy = $state(false);
	let failure = $state.raw<Failure | null>(null);

	async function confirm() {
		if (busy) return;
		if (attempt) {
			failure = null;
			busy = true;
			failure = await attempt();
			busy = false;
			if (failure) return;
		}
		confirmed = true;
		open = false;
		onconfirm?.();
	}

	function closeFocus(event: Event) {
		if (confirmed && !returnFocus) event.preventDefault();
		confirmed = false;
		failure = null;
	}
</script>

{#snippet body()}
	<Dialog.Title class="font-display text-heading font-medium">{title}</Dialog.Title>
	<Dialog.Description class="mt-2 text-body text-pretty text-text-muted">{text}</Dialog.Description>
	{@render children?.()}
	{#if failure}
		<Notice icon={CircleAlert} alert role="alert" class="mt-4" {...failure} />
	{/if}
{/snippet}

{#snippet footer()}
	<Button variant="cancel" disabled={busy} onclick={() => (open = false)}>{cancelLabel}</Button>
	<Button variant={destructive ? 'destructive' : 'primary'} {busy} onclick={confirm}>
		{confirmLabel}
	</Button>
{/snippet}

<!-- A sheet on the phone, the small centered dialog from `md`. While the
     attempt runs nothing closes it: a failure must find it open. -->
<ResponsiveDialog
	bind:open={
		() => open,
		(next) => {
			if (next || !busy) open = next;
		}
	}
	actions="mt-6"
	onCloseAutoFocus={closeFocus}
	{body}
	{footer}
/>
