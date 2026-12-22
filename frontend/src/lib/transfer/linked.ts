/**
 * What `picked` leaves out: every recipe a picked one links, and what that
 * links in turn, that is not picked itself. Each once, nearest first.
 */
export function leftOut(picked: string[], linksOf: (id: string) => string[]): string[] {
	const reached = new Set(picked);
	// A set iterates over what is added to it on the way.
	for (const id of reached) for (const linked of linksOf(id)) reached.add(linked);
	return [...reached].slice(new Set(picked).size);
}

/**
 * The ticks of a list that starts with `ids` ticked: `tick` turning each on
 * in turn, in one pass and one map.
 */
export function tickEach(ids: string[], linksOf: (id: string) => string[] | null): Ticks {
	const next = new Map<string, 'own' | 'link'>(ids.map((id) => [id, 'own']));
	for (const linked of leftOut(ids, (i) => linksOf(i) ?? []))
		if (linksOf(linked)) next.set(linked, 'link');
	return next;
}

/**
 * The titles of the rows that link each folder, in the rows' order; a row
 * linking itself is not named. One pass over the links, where asking row by
 * row compared every row with every other.
 */
export function linkedBy(
	rows: { folder: string; title: string; links: string[] }[]
): Map<string, string[]> {
	const titles = new Map<string, string[]>();
	for (const row of rows)
		for (const folder of row.links) {
			if (folder === row.folder) continue;
			const named = titles.get(folder);
			if (named) named.push(row.title);
			else titles.set(folder, [row.title]);
		}
	return titles;
}

/** Why a row is ticked: by the user (or the list's default), or by a link. */
export type Ticks = ReadonlyMap<string, 'own' | 'link'>;

/**
 * The ticks after the user turns `id` on or off. On brings along everything it
 * links; off takes back what only a link had ticked and no ticked row needs
 * any more. `linksOf` is null for a row that cannot be imported now: it is
 * neither ticked nor walked through, and one that is ticked stays.
 */
export function tick(
	ticks: Ticks,
	id: string,
	on: boolean,
	linksOf: (id: string) => string[] | null
): Ticks {
	const next = new Map(ticks);
	if (on) {
		next.set(id, 'own');
		for (const linked of leftOut([id], (i) => linksOf(i) ?? []))
			if (linksOf(linked) && !next.has(linked)) next.set(linked, 'link');
		return next;
	}
	next.delete(id);
	const own = [...next.keys()].filter((i) => next.get(i) === 'own');
	const needed = new Set(leftOut(own, (i) => (next.has(i) && linksOf(i)) || []));
	for (const [i, by] of [...next])
		if (by === 'link' && linksOf(i) && !needed.has(i)) next.delete(i);
	return next;
}
