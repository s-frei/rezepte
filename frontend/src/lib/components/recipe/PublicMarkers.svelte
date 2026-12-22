<script lang="ts">
	import Globe from '@lucide/svelte/icons/globe';
	import type { PublicShare } from '#lib/api/shares.js';
	import Marquee from '#lib/components/ui/Marquee.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { HIT44 } from './TastyButton.svelte';

	// What the tag row says about a recipe strangers can read, in outlined
	// chips that never pass for a tag. The reader's own link is a button to
	// manage it; everyone else reads the bare fact, never whose link it is.
	let {
		share,
		isPublic,
		onmanage
	}: {
		/** The reader's own link to the recipe. */
		share: PublicShare | null;
		/** Some link serves the recipe right now. */
		isPublic: boolean;
		onmanage: () => void;
	} = $props();

	const chip =
		'inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-pill border px-3 py-0.5 text-caption';
	const live = `${HIT44} ${chip} transition hover:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary`;
</script>

{#if share}
	<!-- eslint-disable-next-line design/raw-button-look -- a share-state chip that sits in the tag row at tag size, with its own status border -->
	<button
		type="button"
		onclick={onmanage}
		class="{live} font-semibold {share.status === 'active'
			? 'border-primary text-accent-foreground dark:text-primary'
			: 'border-border text-text-muted'}"
	>
		<Globe class="size-3.5 shrink-0" aria-hidden="true" />
		<Marquee>{m.public_share_marker()}</Marquee>
	</button>
{:else if isPublic}
	<span data-public class="{chip} border-border text-text-muted">
		<Globe class="size-3.5 shrink-0" aria-hidden="true" />
		<Marquee>{m.public_share_marker()}</Marquee>
	</span>
{/if}
