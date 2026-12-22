<script lang="ts">
	import Unlink from '@lucide/svelte/icons/unlink';
	import { m } from '#lib/paraglide/messages.js';

	// Under the name of an ingredient whose linked recipe was deleted.
</script>

<span class="flex items-center gap-1 text-micro text-text-muted">
	<Unlink class="size-3 shrink-0" aria-hidden="true" />
	{m.link_deleted()}
</span>
