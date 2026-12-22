<script lang="ts">
	import type { ResolvedPathname } from '$app/types';
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import BookMarked from '@lucide/svelte/icons/book-marked';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import IconLead, { tailOf } from './IconLead.svelte';

	// A name that is a recipe of its own: the open book in front of it. With
	// `href` it leads there; without, the line around it is what unfolds.
	// `closed` shuts the book: a recipe that opens nowhere from here.
	// `after` keeps the book off an amount before it, as far as off the name.
	// `struck` strikes the name, never the icon. `hung` takes the book away, with
	// the unfolding, once it hangs in the thread's ring below. The name
	// moves into its room, and a float at the line's end takes as much as it
	// gains: no word ever wraps anew.
	let {
		caption,
		href,
		closed = false,
		after = false,
		struck = false,
		hung = false
	}: {
		caption: string;
		href?: ResolvedPathname;
		closed?: boolean;
		after?: boolean;
		struck?: boolean;
		hung?: boolean;
	} = $props();

	/** The name's last letter, which the arrow behind it never leaves. */
	const last = $derived([...tailOf(caption)].at(-1) ?? '');

	const Book = $derived(closed ? BookMarked : BookOpen);

	const mark = 'inline size-[0.95em] -translate-y-[0.06em] align-middle text-text-muted';
	const moves = 'duration-(--duration-glide) ease-glide motion-reduce:transition-none';
</script>

{#snippet name(rest: string)}<IconLead text={caption} class="strike" {struck}
		>{#snippet icon()}<span
				class="float-right h-px transition-[width] {moves} {hung
					? after
						? 'w-[1.4em]'
						: 'w-[1.25em]'
					: 'w-0'}"
			></span><Book
				class="{mark} transition-[margin,opacity] {moves} {hung
					? '-mr-[0.95em] opacity-0'
					: `mr-[0.3em] ${after ? 'ml-[0.15em]' : ''}`}"
				aria-hidden="true"
			/>{/snippet}</IconLead
	><span class="strike" data-struck={struck || undefined}>{rest}</span>{/snippet}

{#if href}
	<!-- The caller resolved the address. -->
	<!-- eslint-disable svelte/no-navigation-without-resolve -->
	<a
		{href}
		class="font-medium underline decoration-handle decoration-1 underline-offset-4 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
		>{@render name(tailOf(caption).slice(0, -last.length || undefined))}<span
			class="whitespace-nowrap"
			><span class="strike" data-struck={struck || undefined}>{last}</span><ArrowUpRight
				class="ml-0.5 {mark}"
				aria-hidden="true"
			/></span
		></a
	>
	<!-- eslint-enable svelte/no-navigation-without-resolve -->
{:else}
	<span
		class="font-medium decoration-handle decoration-1 underline-offset-4 group-hover/link:underline"
		>{@render name(tailOf(caption))}</span
	>
{/if}
