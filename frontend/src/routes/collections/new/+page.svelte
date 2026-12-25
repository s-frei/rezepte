<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { collectionsHref } from '#lib/collections/links.js';
	import CollectionForm from '#lib/components/collections/CollectionForm.svelte';

	// A new collection saved without its picture took its edit address by a
	// shallow `replaceState` (`CollectionForm`). Back or forward onto that entry
	// mounts this page under it: the collection exists, so its editor opens.
	const moved = page.shallow?.url.href;
	onMount(() => {
		if (moved) void goto(moved, { replace: true });
	});
</script>

{#if !moved}
	<CollectionForm initial={null} cancelHref={collectionsHref()} />
{/if}
