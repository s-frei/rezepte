/**
 * `next`, an answer of the server, with each entry of its lists that reads
 * exactly as in `old` replaced by the old object. Svelte tells objects apart
 * by identity, so what is drawn from an unchanged entry then stays as it is.
 * The whole content counts, never the id or a revision alone: a field left
 * out here would show its old value. Both sides are JSON; fields in another
 * order only cost a redraw.
 */
export function keep<T extends object>(old: T, next: T): T {
	const kept = { ...next };
	for (const field of Object.keys(next) as (keyof T)[]) {
		const [was, now] = [old[field], next[field]];
		if (!Array.isArray(was) || !Array.isArray(now)) continue;
		const byId = new Map(was.map((entry) => [entry.id, entry]));
		kept[field] = now.map((entry) => {
			const before = byId.get(entry.id);
			return JSON.stringify(before) === JSON.stringify(entry) ? before : entry;
		}) as T[keyof T];
	}
	return kept;
}
