/**
 * Which items a row folded to two lines leaves out, by index. The items it
 * shows flow as a wrapping row does, in order: the first line takes each
 * that fits; one that does not opens the second line if it fits there
 * beside a toggle of `toggle` px at its end, or is left out, so a narrower
 * one after it may still stand on the first line. The second line then
 * takes those that fit beside the toggle, skipping any that do not.
 * Nothing is left out when every item fits in two lines without the
 * toggle. `gap` stands between neighbors.
 */
export function foldRows(widths: number[], width: number, toggle: number, gap: number): number[] {
	const add = (used: number, w: number) => (used === 0 ? w : used + gap + w);
	let second = false;
	let used = 0;
	const all = widths.every((w) => {
		if (used === 0 || add(used, w) <= width) used = add(used, w);
		else if (!second) [second, used] = [true, w];
		else return false;
		return true;
	});
	if (all) return [];
	const room = width - toggle - gap;
	const left: number[] = [];
	second = false;
	used = 0;
	widths.forEach((w, i) => {
		if (!second && (used === 0 || add(used, w) <= width)) used = add(used, w);
		else if (!second && w <= room) [second, used] = [true, w];
		else if (second && add(used, w) <= room) used = add(used, w);
		else left.push(i);
	});
	return left;
}
