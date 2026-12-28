/** How far, in pixels, a press must travel to be a drag; a clicking hand trembles over a few. */
const DRAG = 10;

type Point = Pick<PointerEvent, 'clientX' | 'clientY'>;

/** Whether the pointer came up about where it went down. */
export const isClick = (down: Point, up: Point) =>
	Math.hypot(up.clientX - down.clientX, up.clientY - down.clientY) < DRAG;

let lastPress: PointerEvent | undefined;
if (typeof window !== 'undefined') {
	window.addEventListener('pointerdown', (event) => (lastPress = event), true);
}

/**
 * Keeps the press that opens a menu from picking an item. A mouse opens the
 * menu as it goes down, and Bits UI picks the item it comes up over. A menu
 * that does not fit takes the focus and scrolls the page to be seen, on a
 * short window to under the pointer, so a plain click on ⋯ picked whatever
 * lay there. Pressing, moving to an item and letting go still picks it, and
 * so does every press made once the menu is open. A select needs none of
 * this: its list never takes the focus, so it stays beside its trigger.
 */
export function ignoreOpeningPress(menu: HTMLElement) {
	const opening = lastPress;
	menu.addEventListener(
		'pointerup',
		(event) => {
			if (opening && opening === lastPress && isClick(opening, event)) event.preventDefault();
		},
		true
	);
}
