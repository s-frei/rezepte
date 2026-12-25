<script lang="ts">
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Lock from '@lucide/svelte/icons/lock';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { DropdownMenu } from 'bits-ui';
	import { resolve } from '$app/paths';
	import type { Collection } from '#lib/api/collections.js';
	import { session } from '#lib/auth.svelte.js';
	import { collectionFull } from '#lib/collections/counts.js';
	import CollectionCover from '#lib/components/collections/CollectionCover.svelte';
	import DeleteCollection from '#lib/components/collections/DeleteCollection.svelte';
	import Byline from '#lib/components/recipe/Byline.svelte';
	import CutText from '#lib/components/recipe/CutText.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import FoldedText from '#lib/components/ui/FoldedText.svelte';
	import { iconCircle } from '#lib/components/ui/IconButton.svelte';
	import MenuContent from '#lib/components/ui/MenuContent.svelte';
	import MenuItem from '#lib/components/ui/MenuItem.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { collectionPolicyCopy, lockNotice } from '#lib/recipe/access.js';
	import { narrow } from '#lib/ui/narrow.js';
	import { plateSurface } from '#lib/ui/plate.js';

	let {
		collection,
		full,
		onadd
	}: {
		collection: Collection;
		/** It holds as many recipes as it may: nothing more can be added. */
		full: boolean;
		/** "Add recipes", for who may edit it. */
		onadd: () => void;
	} = $props();

	const lockLine = $derived(lockNotice(collection, session.user?.id, collectionPolicyCopy()));
	let deleteOpen = $state(false);
	// Beside the picture on a tablet a long title ran to seven lines and left
	// a void under it: it keeps the phone's banner until `lg`, a size smaller there.
	const long = $derived(collection.title.length > 60);

	let authorOpen = $state(false);
</script>

<!-- A phone, and a tablet with a long title, gets a 2:1 banner above the
     title, wider screens 3:2 beside the text: the one picture on its focus point, or the collections' shelf. On a
     tablet the text's column keeps room for its row of buttons, and the
     narrower picture grows as tall as the text, so none is left under it. -->
<header
	class="{plateSurface} grid grid-cols-1 p-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] {long
		? ''
		: 'md:max-lg:grid-cols-[minmax(0,5fr)_minmax(28.5rem,7fr)]'}"
>
	<CollectionCover
		collectionId={collection.id}
		picture={collection.picture}
		banner
		class="aspect-2/1 w-full self-stretch rounded-2xl {long ? 'lg:aspect-3/2' : 'md:aspect-3/2'}"
	/>
	<div class="flex min-w-0 flex-col justify-center px-3 pt-4 pb-3 md:p-6 lg:px-8">
		<!-- Shown in full, however long. Like the recipe's, only a long word
		     is hyphenated, and set smaller where it would not fit. -->
		<div
			class="grid grid-cols-1 text-display-sm md:text-display-md {long
				? 'xl:text-display-lg'
				: 'lg:text-display-lg'}"
		>
			<CutText
				as="h1"
				text={collection.title}
				type="[grid-area:1/1] font-display font-medium wrap-break-word hyphens-auto [hyphenate-limit-chars:12_4_4]"
				fit="var(--text-heading-lg)"
			/>
		</div>
		{#if collection.description}
			<FoldedText
				text={collection.description}
				of={collection.id}
				lines={narrow.current ? 2 : 4}
				clamp="line-clamp-2 md:line-clamp-4"
				type="text-body md:text-body-lg"
			/>
		{/if}
		<!-- Who made it, as the recipe page says who wrote a recipe. -->
		<div class="mt-3 flex w-full md:mt-4">
			<Byline person={collection.createdBy} bind:authorOpen />
		</div>
		{#if lockLine}
			<p class="mt-2 flex items-start gap-1.5 text-caption text-pretty text-text-muted">
				<Lock class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
				{lockLine}
			</p>
		{/if}
		{#if collection.canEdit}
			<!-- On a phone the first button takes a line of its own: the three do
			     not fit on one in every language. With larger text on a tablet,
			     Edit and its menu wrap together. -->
			<div class="mt-4 flex flex-wrap items-center gap-2 md:mt-5">
				<Button data-add-recipes class="tap-44 max-md:w-full" disabled={full} onclick={onadd}>
					<Plus class="size-4" aria-hidden="true" />
					{m.collection_add_recipes()}
				</Button>
				<div class="flex items-center gap-2 max-md:w-full">
					<Button
						variant="quiet"
						class="tap-44 max-md:flex-1"
						href={resolve('/collections/[slug]/edit', { slug: collection.slug })}
					>
						<Pencil class="size-4" aria-hidden="true" />
						{m.detail_edit()}
					</Button>
					{#if collection.canDelete}
						<DropdownMenu.Root>
							<DropdownMenu.Trigger
								aria-label={m.detail_menu()}
								class="{iconCircle} tap-44 border-handle bg-background text-text"
							>
								<Ellipsis class="size-5" aria-hidden="true" />
							</DropdownMenu.Trigger>
							<MenuContent sideOffset={8} align="start" collisionPadding={16} class="w-52">
								<MenuItem variant="destructive" onSelect={() => (deleteOpen = true)}>
									<Trash2 class="size-4" aria-hidden="true" />
									{m.common_delete()}
								</MenuItem>
							</MenuContent>
						</DropdownMenu.Root>
					{/if}
				</div>
			</div>
			{#if full}
				<p class="mt-2 text-caption text-text-muted">{collectionFull()}</p>
			{/if}
		{/if}
	</div>
</header>

{#if collection.canDelete}
	<DeleteCollection bind:open={deleteOpen} {collection} />
{/if}
