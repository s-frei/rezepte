<script lang="ts">
	import type { Snippet } from 'svelte';
	import TagIcon from '@lucide/svelte/icons/tag';
	import X from '@lucide/svelte/icons/x';
	import { m } from '#lib/paraglide/messages.js';

	let {
		label,
		active = false,
		count,
		onclick,
		removable = false,
		onremove,
		removeLabel,
		leading,
		trailing,
		ariaLabel,
		chosen = false
	}: {
		label: string;
		active?: boolean;
		count?: number;
		onclick?: (event: MouseEvent) => void;
		removable?: boolean;
		onremove?: () => void;
		/** Names the × by what it removes; "Remove" alone when not given. */
		removeLabel?: string;
		/** Rendered before the label on a filter chip - the author filter
		 * puts a dot in the same color its recipes carry on their cards,
		 * so the two read as one thing. */
		leading?: Snippet;
		/** Rendered after the label on a filter chip, in place of the count -
		 * the phone overview marks a chosen tag with the × that removes it. */
		trailing?: Snippet;
		/** Names a filter chip by what a tap does. Given, the chip is a plain
		 * button rather than a pressed toggle: the phone overview's chosen
		 * tags only ever go away when tapped. */
		ariaLabel?: string;
		/** The overview's search plate: chosen (`active`), a chip carries the
		 * tag glyph the suggestions name a tag with, and an × for its count,
		 * since a tap takes it away. */
		chosen?: boolean;
	} = $props();

	const marked = $derived(chosen && active);

	// A chip with a click handler is a filter chip (overview tag list); one
	// without is a plain display chip (recipe tags, editor tag list).
	const interactive = $derived(onclick !== undefined);
	// On a phone or any touch screen a 36px chip is 44px to hit: an `::after`
	// 44px tall around its middle, whatever its border, so wrapped rows 8px
	// apart never overlap.
	const HIT =
		'relative after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 md:not-pointer-coarse:after:hidden';
</script>

{#if interactive}
	<button
		type="button"
		{onclick}
		aria-pressed={ariaLabel ? undefined : active}
		aria-label={ariaLabel}
		class="inline-flex h-9 max-w-full items-center gap-1.5 rounded-pill px-3.5 text-body-sm font-medium transition {HIT} {active
			? 'bg-inverse text-inverse-foreground'
			: 'border border-border bg-surface text-text'}"
	>
		{#if leading}
			{@render leading()}
		{:else if marked}
			<TagIcon class="-ml-0.5 size-3.5 shrink-0 opacity-70" aria-hidden="true" />
		{/if}
		<!-- A long tag name gives way to an ellipsis rather than pushing the
		     chip past its row. -->
		<span class="min-w-0 truncate">{label}</span>
		{#if trailing}
			{@render trailing()}
		{:else if marked}
			<X class="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
		{:else if count !== undefined}
			<span class={active ? 'text-inverse-muted' : 'text-text-muted'}>{count}</span>
		{/if}
	</button>
{:else}
	<span
		class="inline-flex max-w-full items-center gap-1.5 rounded-pill bg-accent px-3 py-1 text-caption font-semibold text-accent-foreground"
	>
		<span class="min-w-0 truncate">{label}</span>
		{#if count !== undefined}
			<span class="opacity-70">{count}</span>
		{/if}
		{#if removable}
			<!-- On a phone or any touch screen the button's hit area is the
			     `::after`, reaching past the chip, which stays small: 46px wide and 38px high,
			     which is the pitch of `TagInput`'s wrapped rows - any higher and
			     it would reach over the × of the chip above or below. At 70%
			     the × is 3.4:1 on the chip in light (60% was 2.8:1). -->
			<button
				type="button"
				onclick={onremove}
				aria-label={removeLabel ?? m.common_remove()}
				class="relative opacity-70 transition after:absolute after:-inset-x-4 after:-inset-y-3 hover:opacity-100 md:not-pointer-coarse:after:hidden"
			>
				<X class="size-3.5" />
			</button>
		{/if}
	</span>
{/if}
