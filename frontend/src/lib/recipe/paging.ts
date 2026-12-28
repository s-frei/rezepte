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

/**
 * Page N to append, or a fresh list for page N - a reload or a shared link
 * after "Load more" - as pages 1 to N, as the list looked when the URL was
 * written. Page 1 first: its total caps N at the last page there is, so
 * `?page=9999` costs one request, not 9999. The others go out together.
 */
export async function fetchPages<P extends { total: number; limit: number }>(
	fetchOne: (n: number) => Promise<P>,
	upTo: number,
	append: boolean
): Promise<P[]> {
	const first = await fetchOne(append ? upTo : 1);
	if (append) return [first];
	const last = Math.min(upTo, Math.ceil(first.total / first.limit));
	return [
		first,
		...(await Promise.all(Array.from({ length: last - 1 }, (_, i) => fetchOne(i + 2))))
	];
}

/** Every page of a list, as many as the first one's total says. */
export async function allPages<T extends { id: string }>(
	fetchPage: (page: number) => Promise<{ items: T[]; limit: number; total: number }>
): Promise<T[]> {
	const pages = await fetchPages(fetchPage, Infinity, false);
	return pages.reduce<T[]>((items, reply) => appendPage(items, reply.items), []);
}
