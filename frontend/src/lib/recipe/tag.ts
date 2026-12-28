// In a module of their own: the overview's query needs them on every page,
// the editor's form only where a recipe is edited.

/** Normalizes a typed tag: trimmed and lower-cased, so `Dessert` and
 * ` dessert ` are the same tag. */
export function normalizeTag(tag: string): string {
	return tag.trim().toLowerCase();
}

/** Whether two tags are one, as the tag filter matches them. */
export const sameTag = (a: string, b: string) => normalizeTag(a) === normalizeTag(b);
