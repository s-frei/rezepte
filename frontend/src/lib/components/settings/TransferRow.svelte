<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ResolvedPathname } from '$app/types';
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import Checkbox from '#lib/components/ui/Checkbox.svelte';
	import type { ImageFocus } from '#lib/images/focus.js';
	import RecipeThumb from '#lib/components/recipe/RecipeThumb.svelte';
	import { unfold } from '#lib/ui/unfold.svelte.js';
	import TransferThumb from './TransferThumb.svelte';

	const tile = 'size-9 rounded-sm md:size-11';

	let {
		checked = $bindable(false),
		disabled = false,
		title,
		recipeId = '',
		tags = [],
		thumb = null,
		crop = {},
		href,
		hrefLabel,
		note = null,
		media,
		detail,
		plan,
		muted = false,
		place,
		caption,
		trailing
	}: {
		checked?: boolean;
		disabled?: boolean;
		title: string;
		tags?: string[];
		/** What tints the recipe card's drawing in place of a missing cover. */
		recipeId?: string;
		/** The cover; ignored when `media` draws the tile. */
		thumb?: string | null;
		/** The thumb's focus and pixel size; centered without them. */
		crop?: { focus?: ImageFocus | null; width?: number | null; height?: number | null };
		/** Opens a recipe in a new tab; null leaves the row without the button. */
		href: ResolvedPathname | null;
		hrefLabel: string;
		/** Shown in place of the tags when set: a message that must be read whole. */
		note?: string | null;
		/** Drawn in the tile's place, e.g. a collection's tile. */
		media?: Snippet;
		/** The line under the title in place of the tags, e.g. a collection's count. */
		detail?: Snippet;
		/** The detail's second line while it does not show: the row keeps its height. */
		plan?: string;
		/** Dims the tile, title and detail: a row that cannot come along. */
		muted?: boolean;
		/** Its number and the list's length, where only the first rows are mounted
		    (`firstRows`): a screen reader then counts the list, not what is mounted. */
		place?: [number, number];
		/** A line under the row, read whole: why it is ticked, what an import left out. */
		caption?: Snippet;
		/** What the dotted leader points at: a photo count, a state, a pill.
		    Without it the row has no leader. */
		trailing?: Snippet;
	} = $props();

	/** A failure without tags: the reason stands in their place. */
	const noteInLine = $derived(!!note && tags.length === 0);
</script>

{#snippet end()}
	{#if trailing}
		<span
			class={[
				'block max-w-full truncate tabular-nums @lg:max-w-56 @lg:text-right @lg:[grid-area:trail]',
				detail ? 'text-caption' : 'ml-auto text-right @lg:ml-0'
			]}>{@render trailing()}</span
		>
	{/if}
{/snippet}

{#snippet link()}
	{#if href}
		<!-- As low as its line, so it adds no height; the tap area is 44px. -->
		<!-- eslint-disable-next-line design/raw-button-look -- a small icon link at a row end, not a labeled pill -->
		<a
			{href}
			target="_blank"
			rel="noopener"
			aria-label={hrefLabel}
			class={[
				'relative flex h-4.5 w-8 items-center justify-center rounded-full hover-tint text-text-muted transition [grid-area:link] after:absolute after:-inset-x-1.5 after:-inset-y-3.25 hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary @lg:ml-3 @lg:size-8 @lg:after:-inset-1.5',
				detail
					? 'ml-auto @lg:self-center'
					: 'ml-1.5 self-center @lg:mt-0.5 @lg:-mb-11 @lg:self-start md:@lg:mt-1.5'
			]}
		>
			<ArrowUpRight class="size-4" aria-hidden="true" />
		</a>
	{:else if trailing}
		<!-- Its room, so the states of all rows end in one column. -->
		<span class="hidden w-11 [grid-area:link] @lg:block"></span>
	{/if}
{/snippet}

<!--
	One entry of a register, the way a cookbook index reads: title, a dotted
	leader, the number at the end. The label lies under the whole row (its
	`::before`), so a click anywhere ticks it, while the row's own controls
	stand outside the label and above it.
-->
<li
	class="@container py-2 [&+&]:border-t [&+&]:border-dashed [&+&]:border-border"
	aria-posinset={place?.[0]}
	aria-setsize={place?.[1]}
>
	<!-- On a row of 32rem and up, two lines at any title length: title,
	     leader, count, then the tags. A container query, not `md:`: at 768
	     the settings sidebar leaves the card too narrow for a leader.
	     A grid rather than a wrapping flex row, so a long
	     title wraps beside the count instead of pushing it onto a line of its
	     own. The title is whole at any length: one cut short could be another
	     recipe's. Narrower, the tags and the count share the line under it, with
	     the link at its end: beside the title, a link that came with an import's
	     success wrapped the title anew. That line never wraps: where the
	     tags have no room beside a pill or a state (320px) they give way,
	     so a row keeps its height through an import. A note - why it
	     failed - has a line of its own under it and is read whole; on the
	     wide row it replaces the tags, and the caption stands right under
	     either. The box and the link keep to the tile there, whatever is
	     read under the title, and none of the three stretches a line: the
	     tile's height is the row's least one. -->
	<div
		class={[
			'relative grid grid-cols-[auto_auto_minmax(0,1fr)_auto]',
			detail
				? "[grid-template-areas:'box_tile_title_title'_'box_tile_sub_sub'_'box_tile_foot_foot']"
				: "[grid-template-areas:'box_tile_title_title'_'box_tile_sub_link'_'._._caption_caption']",
			'@lg:grid-cols-[auto_auto_minmax(0,max-content)_minmax(1.25rem,1fr)_auto_auto] @lg:items-baseline',
			detail
				? "@lg:[grid-template-areas:'box_tile_title_leader_trail_link'_'box_tile_sub_sub_sub_link']"
				: "@lg:min-h-9 @lg:content-start @lg:[grid-template-areas:'box_tile_title_leader_trail_link'_'box_tile_sub_sub_sub_link'_'box_tile_caption_caption_caption_link'] md:@lg:min-h-11"
		]}
	>
		<label class="contents cursor-pointer before:absolute before:inset-0" {title}>
			<span
				class={[
					'mr-3 flex items-center self-center [grid-area:box]',
					!detail && '@lg:-mb-11 @lg:h-9 @lg:self-start md:@lg:h-11'
				]}
			>
				<Checkbox bind:checked {disabled} label={title} />
			</span>
			<span
				class={[
					'mr-3 flex self-center [grid-area:tile]',
					!detail && '@lg:-mb-11 @lg:self-start',
					muted && 'opacity-40'
				]}
			>
				{#if media}
					{@render media()}
				{:else}
					<TransferThumb src={thumb} {crop} class={tile}>
						{#snippet fallback()}
							<RecipeThumb {recipeId} {title} fallback="drawing" class="shrink-0 {tile}" />
						{/snippet}
					</TransferThumb>
				{/if}
			</span>
			<span
				class={[
					'min-w-0 self-end font-display text-body wrap-break-word hyphens-auto [grid-area:title] [hyphenate-limit-chars:12_4_4] @lg:self-auto',
					muted && 'opacity-40'
				]}>{title}</span
			>
		</label>
		{#if trailing}
			<!-- Beside a title of two lines there is no room for more than a dot or
			     two: none then, the gap alone. -->
			<span class="@container/leader hidden [grid-area:leader] @lg:block" aria-hidden="true">
				<span
					class="mx-2 block -translate-y-1 border-b-[1.5px] border-dotted border-border @max-[2.5rem]/leader:hidden"
				></span>
			</span>
		{/if}
		{#if detail}
			<!-- Not dimmed with the row: on a muted row it says why. A failure
			     reason goes under it, whole. The state and the link have the
			     grid's last row to themselves, so no text ever meets the link. -->
			<span class="flex min-w-0 flex-col items-start [grid-area:sub]">
				{@render detail()}
				{#if note}
					<span class="block text-micro wrap-anywhere hyphens-auto text-destructive">{note}</span>
				{/if}
			</span>
			{#if plan && trailing}
				<!-- Unseen, in the cell of the state or stamp that shows instead. -->
				<span
					aria-hidden="true"
					class="invisible pr-4 text-caption font-semibold [grid-area:foot] @lg:hidden">{plan}</span
				>
			{/if}
			<!-- A state too long to stand beside the link sends it a line down. -->
			<span
				class="flex flex-wrap items-start justify-between gap-x-1.5 [grid-area:foot] @lg:contents"
			>
				{@render end()}
				{@render link()}
			</span>
		{:else}
			<span class="min-w-0 [grid-area:sub] @lg:contents">
				<!-- Laid out from its end: the count is on the first line, and the
				     tags are what wraps, out of sight. -->
				<span
					class={[
						'flex flex-row-reverse flex-wrap items-baseline gap-x-1.5 @lg:contents',
						!noteInLine && 'h-[1lh] overflow-hidden'
					]}
				>
					{#if noteInLine}
						<span
							class="order-1 min-w-[min(100%,10rem)] flex-1 text-micro wrap-anywhere hyphens-auto text-destructive @lg:[grid-area:sub]"
							>{note}</span
						>
					{:else}
						<span
							class={[
								'order-1 min-w-16 flex-1 truncate text-micro text-text-muted @lg:[grid-area:sub]',
								note && '@lg:hidden'
							]}>{tags.join(' · ')}</span
						>
					{/if}
					{@render end()}
				</span>
				{#if note && !noteInLine}
					<span
						class="block text-micro wrap-anywhere hyphens-auto text-destructive @lg:[grid-area:sub]"
						>{note}</span
					>
				{/if}
			</span>
			{@render link()}
		{/if}
		{#if caption}
			<div transition:unfold class="[grid-area:caption]">
				<div class="pt-1 text-micro break-words hyphenate-words text-text-muted @lg:pt-0">
					{@render caption()}
				</div>
			</div>
		{/if}
	</div>
</li>
