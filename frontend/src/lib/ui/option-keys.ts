/**
 * The keys of a search field over a list of options: up and down walk them
 * from `current`, around the ends, and Enter is `take`'s. `ids` are the
 * options' element ids.
 */
export function optionKeys(
	event: KeyboardEvent,
	ids: string[],
	current: number,
	walk: (index: number) => void,
	take: () => void
) {
	if (event.key === 'Enter') {
		event.preventDefault();
		take();
	} else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
		event.preventDefault();
		if (ids.length === 0) return;
		const next = (current + (event.key === 'ArrowDown' ? 1 : ids.length - 1)) % ids.length;
		walk(next);
		document.getElementById(ids[next])?.scrollIntoView({ block: 'nearest' });
	}
}
