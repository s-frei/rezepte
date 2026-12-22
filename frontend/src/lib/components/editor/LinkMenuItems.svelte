<script lang="ts">
	import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right';
	import Unlink from '@lucide/svelte/icons/unlink';
	import MenuItem from '#lib/components/ui/MenuItem.svelte';
	import MenuSeparator from '#lib/components/ui/MenuSeparator.svelte';
	import { m } from '#lib/paraglide/messages.js';

	/** What becomes of a row's link, whether its recipe is there or was deleted. */
	let { onother, onunlink }: { onother: () => void; onunlink: () => void } = $props();
</script>

<MenuItem onSelect={onother}>
	<ArrowLeftRight class="size-4 text-text-muted" aria-hidden="true" />
	{m.editor_link_other_menu()}
</MenuItem>
<MenuSeparator />
<MenuItem onSelect={onunlink} variant="destructive">
	<Unlink class="size-4" aria-hidden="true" />
	{m.editor_link_unlink()}
</MenuItem>
