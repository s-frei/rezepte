<script lang="ts" module>
	/**
	 * A timer up to this long sweeps without a pause; a longer one moves with
	 * the clock, in steps of at most a device pixel on the largest ring.
	 */
	const SWEEP_MAX_SECONDS = 300;
	/** How far the sweep may stray from the clock before it is set right, in ms. */
	const DRIFT_MS = 250;

	const turn = (share: number) => `rotate(${share}turn)`;
	// One pass over the timer's whole time, for the three moving parts in
	// their order in the markup. Only `transform` and `opacity`, which the
	// browser animates without style, layout or paint.
	const FRAMES: Keyframe[][] = [
		// The first half comes in from the left. Unseen until its far end has
		// left the window's edge, which a part of a pixel of it may cross.
		[
			{ transform: turn(0), opacity: 0 },
			{ transform: turn(0.012), opacity: 0, offset: 0.012 },
			{ transform: turn(0.02), opacity: 1, offset: 0.02 },
			{ transform: turn(0.5), opacity: 1, offset: 0.5 },
			{ transform: turn(0.5), opacity: 1 }
		],
		// The second half appears on the first, which is full by then, and goes on.
		[
			{ transform: turn(0), opacity: 0 },
			{ transform: turn(0), opacity: 0, offset: 0.5 },
			{ transform: turn(0.001), opacity: 1, offset: 0.501 },
			{ transform: turn(0.5), opacity: 1 }
		],
		// The round end.
		[{ transform: turn(0) }, { transform: turn(1) }]
	];
</script>

<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import { fraction, type Timer } from '#lib/recipe/timers.js';

	let {
		timer,
		now,
		glyph,
		class: className = ''
	}: {
		/** The ring fills clockwise from the top with the share of its time that is over. */
		timer: Timer;
		/** The store's clock: the ring is set by it, and checked against it each tick. */
		now: number;
		/** What a tap on the ring does: ⏸ while running, ▶ while paused. */
		glyph?: 'pause' | 'play';
		/** Size and color (`currentColor`, opaque); the track is the same color, faint. */
		class?: string;
	} = $props();

	let root = $state<HTMLElement>();
	const total = $derived(timer.seconds * 1000);
	const sweeps = $derived(
		timer.state === 'running' && timer.seconds <= SWEEP_MAX_SECONDS && !prefersReducedMotion.current
	);

	// The ring is two half rings and a dot, each turned by an animation as
	// long as the timer: started once, it runs in the compositor, where a
	// `stroke-dashoffset` cost a style pass and a paint for every frame.
	// Only a ring that is shown: under `display: none` the browser runs the
	// sweep on the main thread, so a folded list does not render its rows.
	let parts: Animation[] = [];
	$effect(() => {
		const duration = Math.max(total, 1);
		const made = [...root!.querySelectorAll('[data-part]')].map((part, i) => {
			const animation = part.animate(FRAMES[i], { duration, fill: 'both' });
			animation.pause();
			return animation;
		});
		parts = made;
		return () => made.forEach((animation) => animation.cancel());
	});
	// Each tick, and each start, pause and return to the tab: a sweep is left
	// alone while it agrees with the clock, so a tick writes nothing. Paused,
	// too long or under reduced motion, the ring is set to the clock instead.
	$effect(() => {
		const at = total * fraction(timer, now);
		for (const part of parts) {
			if (sweeps && at < total) {
				const off = Math.abs(Number(part.currentTime) - at) > DRIFT_MS;
				if (off || part.playState !== 'running') {
					part.currentTime = at;
					part.play();
				}
			} else {
				part.pause();
				if (part.currentTime !== at) part.currentTime = at;
			}
		}
	});

	const arc = { fill: 'none', stroke: 'currentColor', 'stroke-width': 5 };
</script>

<span
	bind:this={root}
	class="relative inline-block shrink-0 [&_svg]:absolute [&_svg]:top-0 [&_svg]:h-full {className}"
	aria-hidden="true"
>
	<svg viewBox="0 0 36 36" class="left-0 w-full">
		<circle cx="18" cy="18" r="15" {...arc} opacity="0.2" />
		<circle cx="18" cy="3" r="2.5" fill="currentColor" />
		{#if glyph === 'pause'}
			<rect x="13.5" y="12.5" width="3" height="11" rx="1" fill="currentColor" />
			<rect x="19.5" y="12.5" width="3" height="11" rx="1" fill="currentColor" />
		{:else if glyph === 'play'}
			<path
				d="M15 12.5v11l9-5.5z"
				fill="currentColor"
				stroke="currentColor"
				stroke-linejoin="round"
			/>
		{/if}
	</svg>
	<!-- A window on the right half: the left half ring turns into it. -->
	<span class="absolute inset-y-0 right-0 w-1/2 overflow-hidden">
		<svg data-part viewBox="0 0 36 36" class="right-0 w-[200%]">
			<path d="M18 33A15 15 0 0 1 18 3" {...arc} />
		</svg>
	</span>
	<svg data-part viewBox="0 0 36 36" class="left-0 w-full">
		<path d="M18 3A15 15 0 0 1 18 33" {...arc} stroke-linecap="round" />
	</svg>
	<svg data-part viewBox="0 0 36 36" class="left-0 w-full">
		<circle cx="18" cy="3" r="2.5" fill="currentColor" />
	</svg>
</span>
