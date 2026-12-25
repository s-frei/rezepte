<script lang="ts">
	import Lock from '@lucide/svelte/icons/lock';
	import { m } from '#lib/paraglide/messages.js';

	/** The mark of a locked collection beside its title or count, in the line's color. */
	let { class: className = '' }: { class?: string } = $props();
</script>

<Lock class="size-3.5 shrink-0 {className}" role="img" aria-label={m.recipe_collections_locked()} />
