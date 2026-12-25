<script lang="ts">
	import { resolve } from '$app/paths';
	import CollectionForm from '#lib/components/collections/CollectionForm.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const collection = $derived(data.collection);
</script>

<!-- `CollectionForm` reads `initial` once, so another collection needs a fresh one. -->
{#key collection.id}
	<CollectionForm
		initial={collection}
		cancelHref={resolve('/collections/[slug]', { slug: collection.slug })}
	/>
{/key}
