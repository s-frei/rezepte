/**
 * The cards shown after a page arrived. Pages are cut by offset: a recipe
 * saved (or moved) since an earlier page shifts one onto the next, which
 * would show it twice, so a card already shown, or repeated in `fetched`,
 * is dropped. The list then runs a card short of the total, so
 * `isLastPage`, not the count, ends "Load more".
 */
export function appendPage<T extends { id: string }>(shown: T[], fetched: T[]): T[] {
	const seen = new Set(shown.map((card) => card.id));
	const fresh = fetched.filter((card) => !seen.has(card.id) && (seen.add(card.id), true));
	return [...shown, ...fresh];
}

/** Whether a page's reply is the list's last page, by its own total. */
export function isLastPage(reply: { page: number; limit: number; total: number }): boolean {
	return reply.page * reply.limit >= reply.total;
}

/** Every page of a list, one after the other. */
export async function allPages<T extends { id: string }>(
	fetchPage: (page: number) => Promise<{ items: T[]; page: number; limit: number; total: number }>
): Promise<T[]> {
	let items: T[] = [];
	for (let page = 1; ; page++) {
		const reply = await fetchPage(page);
		items = appendPage(items, reply.items);
		if (isLastPage(reply)) return items;
	}
}
