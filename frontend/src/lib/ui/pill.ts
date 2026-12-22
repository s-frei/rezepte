import { prefersReducedMotion } from 'svelte/motion';
import { glideTiming } from './ease.js';

type Place = { x: number; y: number; w: number; h: number };

/** Where the pill under the checked segment stands in its track right now, also in mid-glide. */
export function placeIn(track?: HTMLElement | null, pill?: HTMLElement | null): Place | null {
	if (!pill || !track) return null;
	const [at, box] = [pill, track].map((el) => el.getBoundingClientRect());
	return { x: at.x - box.x, y: at.y - box.y, w: at.width, h: at.height };
}

/** Glides the pill, already in the segment picked, there from where it was. */
export function glidePill(
	track: HTMLElement | null | undefined,
	pill: HTMLElement | null | undefined,
	from: Place | null
): void {
	const to = placeIn(track, pill);
	if (!from || !to || !pill || prefersReducedMotion.current) return;
	pill.animate(
		[
			{
				translate: `${from.x - to.x}px ${from.y - to.y}px`,
				width: `${from.w}px`,
				height: `${from.h}px`
			},
			{ translate: '0px 0px', width: `${to.w}px`, height: `${to.h}px` }
		],
		glideTiming(pill)
	);
}
