<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ResolvedPathname } from '$app/types';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';

	/**
	 * One row of a `LinkListDialog`: a picture, a title, an optional line under
	 * it. With `href` the row is a way there and ends in a chevron; without
	 * it only shows. `muted` grays a row that does not count. The title wraps to
	 * `lines` lines, two unless set, and ends on an ellipsis past them; with
	 * `all` it stays whole.
	 */
	let {
		href,
		onclick,
		media,
		title,
		titleEnd,
		sub,
		muted = false,
		lines = 2
	}: {
		href?: ResolvedPathname;
		/** Beside following `href`, such as closing the list. */
		onclick?: () => void;
		media: Snippet;
		title: string;
		/** Small marks right after the title, such as a lock. */
		titleEnd?: Snippet;
		sub?: string;
		muted?: boolean;
		lines?: 1 | 2 | 'all';
	} = $props();

	const row =
		'flex min-h-12 w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-body-sm text-text';
	const active = `${row} transition hover:bg-background focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary max-md:hover:bg-surface`;
</script>

{#snippet content()}
	<span class={['flex shrink-0', muted && 'opacity-50 grayscale']}>{@render media()}</span>
	<span class="flex min-w-0 flex-col">
		<span class="flex min-w-0 items-center gap-1.5">
			<span
				class={[
					'font-semibold',
					lines === 1
						? 'min-w-0 truncate'
						: lines === 2
							? 'line-clamp-2 [hyphens:auto]'
							: 'min-w-0 break-words hyphens-auto [hyphenate-limit-chars:16_6_6]',
					muted && 'text-text-muted'
				]}>{title}</span
			>
			{@render titleEnd?.()}
		</span>
		{#if sub}<span class="text-caption text-text-muted">{sub}</span>{/if}
	</span>
	{#if href}
		<ChevronRight class="ml-auto size-4 shrink-0 text-text-muted" aria-hidden="true" />
	{/if}
{/snippet}

<li>
	{#if href}
		<a {href} {onclick} class={active}>{@render content()}</a>
	{:else}
		<div class={row}>{@render content()}</div>
	{/if}
</li>
