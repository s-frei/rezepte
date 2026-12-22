<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { prefersReducedMotion } from 'svelte/motion';

	// On a phone, one line of text that ends in an ellipsis and, only when
	// that cuts it, slides to its end and back again and again while it is in
	// view, with a long rest at either end. A few pixels too many it takes
	// from the padding of the control around it instead (`--marquee-room`),
	// under reduced motion too, where a longer text wraps. It slides rather
	// than runs round, so the text is in the page once and is read out once. A
	// pointer or the focus on the control holds it still.
	let { children }: { children: Snippet } = $props();

	/** Pixels per second, slow enough to read along, and in ms the wait before the first run and the rest at either end. */
	const SPEED = 28;
	const WAIT = 1800;
	const REST = 5000;
	/** An overflow in pixels that both sides of the control give together. */
	const ROOM = 12;
	/** How far in an edge that has more text beyond it fades. */
	const FADE = 16;

	let moving = $state(false);

	const slide: Attachment<HTMLElement> = (box) => {
		const text = box.firstElementChild;
		if (!text) return;
		const control = box.closest<HTMLElement>('a, button') ?? box;
		let running: Animation[] = [];
		let wait: ReturnType<typeof setTimeout> | undefined;

		function rest() {
			clearTimeout(wait);
			for (const animation of running) animation.cancel();
			running = [];
			moving = false;
		}

		/** Whether the control's padding took the overflow in. */
		function giveRoom(): boolean {
			control.style.removeProperty('--marquee-room');
			// Where the text wraps, its one line is measured without that.
			box.style.whiteSpace = 'nowrap';
			const over = box.scrollWidth - box.clientWidth;
			box.style.whiteSpace = '';
			if (over < 1 || over > ROOM || matchMedia('(width >= 40rem)').matches) return false;
			// The widths are whole pixels, the text may need a fraction more.
			control.style.setProperty('--marquee-room', `${(over + 1) / 2}px`);
			return true;
		}
		giveRoom();
		// The text's own font is wider or narrower than the one it waits in.
		void document.fonts.ready.then(() => moving || giveRoom());

		function start() {
			const over = Math.ceil(box.scrollWidth - box.clientWidth);
			if (over <= 1 || giveRoom() || prefersReducedMotion.current) return;
			const run = (over / SPEED) * 1000;
			const duration = 2 * run + REST;
			const [there, back] = [run / duration, (run + REST) / duration];
			const end = `translateX(${-over}px)`;
			// An edge is sharp only where the text ends there, so its first and
			// last letters are whole at rest.
			const near = Math.min(0.5, FADE / over) * there;
			const edges = (left: number, right: number, offset: number) => ({
				'--marquee-left': `${left}px`,
				'--marquee-right': `${right}px`,
				offset
			});
			moving = true;
			running = [
				text!.animate(
					[
						{ transform: 'none' },
						{ transform: end, offset: there },
						{ transform: end, offset: back },
						{ transform: 'none' }
					],
					duration
				),
				box.animate(
					[
						edges(0, FADE, 0),
						edges(FADE, FADE, near),
						edges(FADE, FADE, there - near),
						edges(FADE, 0, there),
						edges(FADE, 0, back),
						edges(FADE, FADE, back + near),
						edges(FADE, FADE, 1 - near),
						edges(0, FADE, 1)
					],
					duration
				)
			];
			running[0].onfinish = () => {
				rest();
				wait = setTimeout(start, REST);
			};
			if (control.matches(':hover') || control.contains(document.activeElement)) hold();
		}

		const hold = () => running.forEach((animation) => animation.pause());
		const go = () => {
			if (control.matches(':hover') || control.contains(document.activeElement)) return;
			running.forEach((animation) => animation.play());
		};
		control.addEventListener('pointerenter', hold);
		control.addEventListener('focusin', hold);
		control.addEventListener('pointerleave', go);
		control.addEventListener('focusout', go);

		const view = new IntersectionObserver(
			([entry]) => {
				rest();
				if (entry.isIntersecting) wait = setTimeout(start, WAIT);
			},
			{ threshold: 1 }
		);
		view.observe(box);
		// Another width (a turned phone) measures differently: the text rests.
		const width = window.innerWidth;
		const resized = () => {
			if (window.innerWidth === width) return;
			rest();
			giveRoom();
		};
		window.addEventListener('resize', resized);

		return () => {
			rest();
			view.disconnect();
			window.removeEventListener('resize', resized);
			control.removeEventListener('pointerenter', hold);
			control.removeEventListener('focusin', hold);
			control.removeEventListener('pointerleave', go);
			control.removeEventListener('focusout', go);
		};
	};
</script>

<span
	data-marquee={moving ? 'moving' : 'rest'}
	{@attach slide}
	class="block min-w-0 motion-reduce:break-words max-sm:motion-safe:overflow-hidden max-sm:motion-safe:whitespace-nowrap sm:break-words {moving
		? 'mask-r-from-[calc(100%-var(--marquee-right))] mask-l-from-[calc(100%-var(--marquee-left))]'
		: 'text-ellipsis'}"><span class={moving ? 'inline-block' : ''}>{@render children()}</span></span
>

<style>
	/* Registered, so the fades' widths animate instead of jumping. */
	@property --marquee-left {
		syntax: '<length>';
		inherits: false;
		initial-value: 0px;
	}
	@property --marquee-right {
		syntax: '<length>';
		inherits: false;
		initial-value: 0px;
	}
</style>
