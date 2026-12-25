import type { ImageFocus } from '#lib/images/focus.js';
import { api } from './client';
import { uploadWithProgress } from './upload';
import type { EditPolicy, FindPart, ImageVariant, Person } from './recipes';

/** What a collection writes: the whole document, recipes in their order. */
export type CollectionInput = {
	title: string;
	description: string;
	/** Repeated ids and ids no recipe has are dropped; the answer shows what was kept. */
	recipeIds: string[];
	/** Left out on an update, the stored policy stays. */
	editPolicy?: EditPolicy;
};

/** A collection's one picture. */
export type CollectionPicture = {
	id: string;
	width: number;
	height: number;
	focus: ImageFocus;
};

/** A recipe as a collection shows it: what a card needs. */
export type CollectionRecipe = {
	id: string;
	slug: string;
	title: string;
	coverImageId: string | null;
	coverWidth: number | null;
	coverHeight: number | null;
	coverFocus: ImageFocus | null;
};

/** A stored collection with its recipes in order and what the caller may do. */
export type Collection = {
	id: string;
	slug: string;
	title: string;
	description: string;
	editPolicy: EditPolicy;
	/** The policy resolved against the instance switch for collections. */
	locked: boolean;
	canEdit: boolean;
	canDelete: boolean;
	canChangePolicy: boolean;
	picture: CollectionPicture | null;
	recipeCount: number;
	recipes: CollectionRecipe[];
	createdAt: string;
	createdBy: Person;
	updatedAt: string;
	updatedBy: Person;
};

/** A collection as the list shows it. */
export type CollectionCard = {
	id: string;
	slug: string;
	title: string;
	description: string;
	recipeCount: number;
	picture: CollectionPicture | null;
	/** The collection's own lock; an admin may still edit a locked one. */
	locked: boolean;
	/** Whether the caller may change it. */
	canEdit: boolean;
	createdBy: Person;
	/** The first recipes by position. */
	preview: CollectionRecipe[];
	/** Every recipe id in order; only with `members`. */
	recipeIds?: string[];
	/** The title in parts, a search's words in it marked; absent when it holds none. */
	titleMatch?: FindPart[];
};

export type CollectionPage = {
	items: CollectionCard[];
	page: number;
	limit: number;
	total: number;
};

/** One page of collections, newest created first; `q` must match title or description word by word. */
export function listCollections(
	params: { q?: string; members?: boolean; page?: number; limit?: number } = {},
	init: RequestInit = {}
): Promise<CollectionPage> {
	const query = new URLSearchParams();
	if (params.q) query.set('q', params.q);
	if (params.members) query.set('members', 'true');
	if (params.page !== undefined) query.set('page', String(params.page));
	if (params.limit !== undefined) query.set('limit', String(params.limit));
	const qs = query.toString();
	return api<CollectionPage>(`/collections${qs ? `?${qs}` : ''}`, init);
}

export function getCollection(id: string): Promise<Collection> {
	return api<Collection>(`/collections/${encodeURIComponent(id)}`);
}

export function getCollectionBySlug(slug: string): Promise<Collection> {
	return api<Collection>(`/collections/by-slug/${encodeURIComponent(slug)}`);
}

export function createCollection(input: CollectionInput): Promise<Collection> {
	return api<Collection>('/collections', { method: 'POST', body: JSON.stringify(input) });
}

export function updateCollection(id: string, input: CollectionInput): Promise<Collection> {
	return api<Collection>(`/collections/${encodeURIComponent(id)}`, {
		method: 'PUT',
		body: JSON.stringify(input)
	});
}

/** Deletes the collection; its recipes stay. */
export function deleteCollection(id: string): Promise<void> {
	return api<void>(`/collections/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/**
 * Puts a recipe in at `position`, counted from 0, or at the end without one
 * or past it; one already in the collection keeps its place.
 */
export function addCollectionRecipe(
	id: string,
	recipeId: string,
	position?: number
): Promise<void> {
	const query = position === undefined ? '' : `?position=${position}`;
	return api<void>(
		`/collections/${encodeURIComponent(id)}/recipes/${encodeURIComponent(recipeId)}${query}`,
		{ method: 'PUT' }
	);
}

/** Takes a recipe out; one not in the collection is not an error. */
export function removeCollectionRecipe(id: string, recipeId: string): Promise<void> {
	return api<void>(
		`/collections/${encodeURIComponent(id)}/recipes/${encodeURIComponent(recipeId)}`,
		{ method: 'DELETE' }
	);
}

/** Replaces the picture; the focus point starts on the center. */
export function setCollectionPicture(id: string, file: File): Promise<Collection> {
	const body = new FormData();
	body.append('file', file, file.name);
	return uploadWithProgress<Collection>(`/collections/${encodeURIComponent(id)}/picture`, body, {
		method: 'PUT'
	});
}

export function setCollectionPictureFocus(id: string, focus: ImageFocus): Promise<Collection> {
	return api<Collection>(`/collections/${encodeURIComponent(id)}/picture`, {
		method: 'PATCH',
		body: JSON.stringify({ focus })
	});
}

/** Removes the picture; a collection without one is not an error. */
export function deleteCollectionPicture(id: string): Promise<void> {
	return api<void>(`/collections/${encodeURIComponent(id)}/picture`, { method: 'DELETE' });
}

/** URL of one rendition of a collection's picture, for an `<img src>`. */
export function collectionPictureUrl(
	collectionId: string,
	pictureId: string,
	variant: ImageVariant
): string {
	return `/collection-pictures/${encodeURIComponent(collectionId)}/${encodeURIComponent(pictureId)}/${variant}.jpg`;
}
