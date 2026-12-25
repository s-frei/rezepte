<script lang="ts">
	import { collectionPictureUrl, type CollectionPicture } from '#lib/api/collections.js';
	import { objectFocus } from '#lib/images/focus.js';
	import CoverArt from '#lib/components/recipe/CoverArt.svelte';
	import { tintFor } from '#lib/recipe/placeholder.js';

	/**
	 * A collection's picture, cropped on its focus point, or the
	 * placeholder of one without: the same shelf on the same dotted cloth,
	 * tinted by the id as a recipe's is. Size and radius come from `class` alone, so a row's
	 * thumbnail and a header's banner are the same piece.
	 */
	let {
		collectionId,
		picture,
		banner = false,
		class: className = ''
	}: {
		collectionId: string;
		picture: CollectionPicture | null;
		/**
		 * A page's header: the large file, loaded at once, and air around the
		 * shelf, which stands in the middle of a tall frame; a thumbnail's fills its own.
		 */
		banner?: boolean;
		class?: string;
	} = $props();
</script>

{#if picture}
	<img
		src={collectionPictureUrl(collectionId, picture.id, banner ? 'detail' : 'thumb')}
		alt=""
		loading={banner ? 'eager' : 'lazy'}
		width={picture.width}
		height={picture.height}
		{@attach objectFocus(() => picture)}
		class="shrink-0 bg-skeleton object-cover {className}"
	/>
{:else}
	<span
		class="cloth cloth-3 flex shrink-0 justify-center overflow-hidden text-primary {tintFor(
			collectionId
		)} {banner ? 'items-center px-10 py-4.5 md:py-7.5' : 'items-end px-0.5 pb-0.5'} {className}"
	>
		<CoverArt motif="shelf" class="w-full {banner ? 'max-h-full' : 'h-[78%]'}" />
	</span>
{/if}
