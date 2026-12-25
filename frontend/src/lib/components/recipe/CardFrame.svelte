<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';

	/**
	 * The frame every card of the overview's grid shares: an `<article>`
	 * labeled by its title, a container for its own queries, lifted and
	 * tipped like an index card off a pile on hover, risen into place when
	 * "Load more" brought it. The shape (radius, shadow, overflow, ground)
	 * comes from `class`, so a recipe card and a collection card are one frame
	 * in two shapes.
	 *
	 * Hover and focus live on the article through `has-[a:…]` and the
	 * `card-hover` variant, not on the card's link, so an effect covers the
	 * whole card while still answering to the link alone. Arriving and leaving
	 * are timed apart on purpose: the tip springs in 90ms late, the return is
	 * quick and flat; with both moving at once, running the pointer across a
	 * row read as one seesaw rocking two cards. Reduced motion drops the
	 * movement.
	 *
	 * The focus ring is an outline round the article (`outline`); a shape
	 * that is not a rectangle draws its own and passes `outline={false}`.
	 * `focused` wears the ring for the tick row's card.
	 *
	 * `rise` is the card's place in a batch "Load more" brought: it rises
	 * from a little below, 50ms after the one before, the ninth on together.
	 * The place is `--rise`, so the overview's arrival after a sign-in
	 * (`data-arrival`, app.css) can retime the same rise. Only `transform`
	 * animates: placement is `left`/`top` and the tilt uses `translate` and
	 * `rotate`, which compose with it. `isolate` makes the card its own
	 * stacking context.
	 */
	let {
		id,
		labelledby,
		rise = null,
		focused = false,
		outline = true,
		element = $bindable(null),
		class: className = '',
		children,
		...rest
	}: {
		/** The card's key in the grid and in the overview's glide (`data-card`). */
		id: string;
		labelledby: string;
		rise?: number | null;
		focused?: boolean;
		outline?: boolean;
		element?: HTMLElement | null;
		class?: string;
		children: Snippet;
	} & Omit<HTMLAttributes<HTMLElement>, 'class' | 'children' | 'id'> = $props();
</script>

<article
	{...rest}
	bind:this={element}
	data-card={id}
	aria-labelledby={labelledby}
	class="group @container relative isolate transition-[translate,rotate,box-shadow] duration-160 ease-out motion-reduce:transition-none card-hover:delay-90 card-hover:duration-420 card-hover:ease-spring motion-safe:card-hover:-translate-y-1 motion-safe:card-hover:-rotate-[1.2deg] {outline
		? 'has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-primary'
		: ''} {focused ? 'outline-2 outline-offset-2 outline-primary' : ''} {rise === null
		? ''
		: '[animation-delay:calc(var(--rise)*50ms)] motion-safe:animate-rise'} {className}"
	style:--rise={rise === null ? undefined : Math.min(rise, 8)}
>
	{@render children()}
</article>
