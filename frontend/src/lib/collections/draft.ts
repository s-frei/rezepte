import {
	collectionPictureUrl,
	type Collection,
	type CollectionInput,
	type CollectionRecipe
} from '#lib/api/collections.js';
import type { EditPolicy } from '#lib/api/recipes.js';
import type { LeftOut } from '#lib/recipe/recipe-search.svelte.js';
import { isCentered, sameFocus, type ImageFocus } from '#lib/images/focus.js';

/**
 * The picture as the editor holds it: the stored one (its id as `key`), or a
 * picked file (`file`, shown from an object URL) that Save uploads.
 */
export type PictureDraft = {
	key: string;
	src: string;
	width: number;
	height: number;
	focus: ImageFocus;
	file?: File;
};

/** The whole collection as the editor holds it until Save. */
export type Draft = {
	title: string;
	description: string;
	editPolicy: EditPolicy;
	recipes: CollectionRecipe[];
	picture: PictureDraft | null;
};

/** The draft a stored collection starts from; `null` is a new one. */
export function draftOf(collection: Collection | null): Draft {
	if (!collection) {
		return { title: '', description: '', editPolicy: 'default', recipes: [], picture: null };
	}
	const p = collection.picture;
	return {
		title: collection.title,
		description: collection.description,
		editPolicy: collection.editPolicy,
		recipes: [...collection.recipes],
		picture: p
			? {
					key: p.id,
					src: collectionPictureUrl(collection.id, p.id, 'detail'),
					width: p.width,
					height: p.height,
					focus: p.focus
				}
			: null
	};
}

/** Whether `b` differs from `a` in anything Save would write. */
export function isDirty(a: Draft, b: Draft): boolean {
	const pictureMoved =
		(a.picture?.key ?? null) !== (b.picture?.key ?? null) ||
		(a.picture !== null && b.picture !== null && !sameFocus(a.picture.focus, b.picture.focus));
	return (
		a.title !== b.title ||
		a.description !== b.description ||
		a.editPolicy !== b.editPolicy ||
		a.recipes.length !== b.recipes.length ||
		a.recipes.some((r, i) => r.id !== b.recipes[i].id) ||
		pictureMoved
	);
}

/** The document Save sends; the picture goes its own way (`pictureSteps`). */
export function toInput(d: Draft): CollectionInput {
	return {
		title: d.title.trim(),
		description: d.description,
		editPolicy: d.editPolicy,
		recipeIds: d.recipes.map((r) => r.id)
	};
}

/**
 * What Save does with the picture after the document, from the stored
 * draft `before` to the edited `after`: a new file is uploaded, and its
 * focus set when it is not the center (an upload starts centered); a
 * removed picture is deleted; a stored one whose point moved gets it.
 */
export function pictureSteps(before: Draft, after: Draft): ('upload' | 'focus' | 'remove')[] {
	const was = before.picture;
	const now = after.picture;
	if (!now) return was ? ['remove'] : [];
	if (now.file) return isCentered(now.focus) ? ['upload'] : ['upload', 'focus'];
	return was && !sameFocus(was.focus, now.focus) ? ['focus'] : [];
}

/**
 * `current` with every id of `order` that it lacks put back in: where a row
 * taken out stood, for its Undo, however the others moved or went since. An
 * absent id goes behind the one it followed.
 */
export function withTakenOut(order: string[], current: string[]): string[] {
	const all = [...current];
	const there = new Set(current);
	order.forEach((id, i) => {
		if (there.has(id)) return;
		all.splice(all.indexOf(order[i - 1]) + 1, 0, id);
		there.add(id);
	});
	return all;
}

/**
 * What a list of recipes to add leaves out: those in `have`. The members of
 * `stored` go by its id while the draft still holds them all, so the
 * address stays short; one taken out is offered again.
 * ponytail: 150 ids fit a proxy's 8 KB address; past them, in a draft of a
 * long collection with one taken out, rows show as "Already in". A search
 * that takes the ids in a body lifts it.
 */
export function leftOut(
	stored: Pick<Collection, 'id' | 'recipes'> | null,
	have: Set<string>
): LeftOut {
	const members = new Set(stored?.recipes.map((r) => r.id));
	const whole = members.size > 0 && [...members].every((id) => have.has(id));
	return {
		notInCollection: whole ? stored?.id : undefined,
		exclude: [...have].filter((id) => !whole || !members.has(id)).slice(0, 150)
	};
}

/** `all` with the ticked ones in front, for a picker's list as it opens; a tick then moves no row. */
export function tickedFirst<T extends { id: string }>(ticked: T[], all: T[]): T[] {
	const front = new Set(ticked.map((t) => t.id));
	return [...ticked, ...all.filter((a) => !front.has(a.id))];
}

/**
 * Whether `now` still is what `made` was created as, so nobody's work goes
 * with it; a recipe taken out meanwhile is none. By content: `updatedAt`
 * counts whole seconds, and the creator's own ticks move it too.
 */
export const untouched = (made: Collection, now: Collection): boolean =>
	now.title === made.title &&
	now.description === made.description &&
	now.editPolicy === made.editPolicy &&
	now.picture === null &&
	now.recipes.every((r) => made.recipes.some((m) => m.id === r.id));
