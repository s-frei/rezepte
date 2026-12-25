<script lang="ts">
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import { m } from '#lib/paraglide/messages.js';
	import { failureHint } from '#lib/recipe/access.js';
	import Button from './Button.svelte';
	import Notice from './Notice.svelte';

	/**
	 * A picker's list that did not load: what failed, why, and "Try again".
	 * The live region around it is the caller's, and so is the focus, as the
	 * button goes with the press.
	 */
	let { title, error, onretry }: { title: string; error: unknown; onretry: () => void } = $props();
</script>

<Notice icon={CircleAlert} alert {title} text={failureHint(error)}>
	{#snippet actions()}
		<Button variant="secondary" size="sm" onclick={onretry}>{m.common_retry()}</Button>
	{/snippet}
</Notice>
