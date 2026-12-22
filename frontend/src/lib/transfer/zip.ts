// Reads and repacks the zip format of service/internal/transfer in the
// browser, so the import list needs no upload and only the chosen recipes
// are sent.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';

export const FORMAT = 'rezepte.recipe';
export const VERSION = 1;

export type ImportRow = {
	folder: string;
	title: string;
	tags: string[];
	imageCount: number;
	cover: Uint8Array | null;
	/** The folders its ingredient lines link, each once. */
	links: string[];
	error: 'unknown-format' | 'unsupported-version' | 'newer-version' | 'unreadable' | null;
};

const RECIPE_JSON = /^([^/]+)\/recipe\.json$/;

/**
 * Lists the recipes of an export. Only each folder's recipe.json and its
 * cover photo are inflated; the other photos stay unread until import.
 */
export function readExport(bytes: Uint8Array): ImportRow[] {
	// macOS Finder adds __MACOSX/ when it zips a folder.
	const jsons = unzipSync(bytes, {
		filter: (f) => !f.name.startsWith('__MACOSX/') && RECIPE_JSON.test(f.name)
	});
	const rows: ImportRow[] = [];
	const coverOf: Record<string, string> = {};
	for (const [name, json] of Object.entries(jsons)) {
		const folder = RECIPE_JSON.exec(name)![1];
		const { row, cover } = toRow(folder, json);
		rows.push(row);
		if (cover) coverOf[folder] = `${folder}/${cover}`;
	}
	const wanted = new Set(Object.values(coverOf));
	if (wanted.size === 0) return rows;
	const covers = unzipSync(bytes, { filter: (f) => wanted.has(f.name) });
	for (const row of rows) row.cover = covers[coverOf[row.folder]] ?? null;
	return rows;
}

function toRow(folder: string, json: Uint8Array): { row: ImportRow; cover: string | null } {
	const row: ImportRow = {
		folder,
		title: folder,
		tags: [],
		imageCount: 0,
		cover: null,
		links: [],
		error: null
	};
	let data: Record<string, unknown>;
	try {
		data = JSON.parse(strFromU8(json));
	} catch {
		return { row: { ...row, error: 'unreadable' }, cover: null };
	}
	// Valid JSON is not yet an object: null, 3 or [] would throw below.
	if (typeof data !== 'object' || data === null || Array.isArray(data))
		return { row: { ...row, error: 'unreadable' }, cover: null };
	if (typeof data.title === 'string') row.title = data.title;
	if (Array.isArray(data.tags)) row.tags = data.tags.filter((t) => typeof t === 'string');
	if (Array.isArray(data.images)) row.imageCount = data.images.length;
	row.links = linkedFolders(data.ingredientGroups);
	const cover = typeof data.cover === 'string' ? data.cover : null;
	row.error = headError(data, FORMAT, VERSION);
	return { row, cover };
}

/** What a file's `format` and `version` say against it, or null. */
function headError(
	data: Record<string, unknown>,
	format: string,
	version: number
): ImportRow['error'] {
	if (data.format !== format) return 'unknown-format';
	if (typeof data.version !== 'number' || data.version < 1) return 'unsupported-version';
	return data.version > version ? 'newer-version' : null;
}

/** The file is unchecked here, so a part of the wrong shape links nothing. */
function linkedFolders(groups: unknown): string[] {
	const list = (v: unknown) => (Array.isArray(v) ? v : []);
	const folders = list(groups)
		.flatMap((g) => list(g?.ingredients))
		.map((line) => line?.linkedRecipeId);
	return [...new Set(folders.filter((f) => typeof f === 'string'))];
}

/**
 * The rows with every recipe behind the ones it links, else in their order:
 * an import of one recipe per request can only link what is already there.
 */
export function linkedFirst<T extends Pick<ImportRow, 'folder' | 'links'>>(rows: T[]): T[] {
	const byFolder = new Map(rows.map((r) => [r.folder, r]));
	const seen = new Set<string>();
	const out: T[] = [];
	const visit = (folder: string) => {
		const row = byFolder.get(folder);
		if (!row || seen.has(folder)) return;
		seen.add(folder);
		row.links.forEach(visit);
		out.push(row);
	};
	rows.forEach((r) => visit(r.folder));
	return out;
}

/**
 * A zip holding one folder of the export, stored rather than deflated: the
 * photos are JPEGs already. Only that folder is inflated.
 */
export function packFolder(bytes: Uint8Array, folder: string): Uint8Array {
	const files = unzipSync(bytes, { filter: (f) => f.name.startsWith(`${folder}/`) });
	const pick: Zippable = {};
	for (const [name, data] of Object.entries(files)) pick[name] = [data, { level: 0 }];
	return zipSync(pick);
}

/** A collection an archive brings: its title and its folders, in its order. */
export type ImportCollection = { slug: string; title: string; folders: string[] };

const COLLECTIONS_JSON = 'collections.json';
const COLLECTIONS_FORMAT = 'rezepte.collections';
const COLLECTIONS_VERSION = 1;
/** A collection's picture, which the format names after its slug. */
const pictureName = (slug: string) => `collection-${slug}.jpg`;

/** The service's cap on collections.json (`maxCollectionsBytes` in format.go). */
const MAX_COLLECTIONS_JSON = 8 << 20;

/**
 * The collections of an export's root collections.json, for the Import
 * card's rows: titles and folder lists only. The service validates the file;
 * an entry that cannot be read here just shows no row, and `error` says when
 * the whole file cannot, down to a damaged zip entry.
 * Slugs and folders come back once each, since the rows are keyed by them.
 */
export function readCollections(bytes: Uint8Array): {
	collections: ImportCollection[];
	error: ImportRow['error'];
} {
	const found = new Map<string, ImportCollection>();
	const refused = (error: ImportRow['error']) => ({ collections: [], error });
	try {
		let there = false;
		const raw = unzipSync(bytes, {
			filter: (f) => {
				if (f.name !== COLLECTIONS_JSON) return false;
				there = true;
				return f.originalSize <= MAX_COLLECTIONS_JSON;
			}
		})[COLLECTIONS_JSON];
		if (!raw) return refused(there ? 'unreadable' : null);
		const data = JSON.parse(strFromU8(raw)) as Record<string, unknown> | null;
		if (typeof data !== 'object' || data === null) return refused('unreadable');
		const error = headError(data, COLLECTIONS_FORMAT, COLLECTIONS_VERSION);
		if (error) return refused(error);
		if (!Array.isArray(data.collections)) return refused('unreadable');
		for (const c of data.collections) {
			if (typeof c?.slug !== 'string' || !c.slug || found.has(c.slug)) continue;
			if (typeof c.title !== 'string' || !Array.isArray(c.recipes)) continue;
			const folders = c.recipes.filter((f: unknown) => typeof f === 'string') as string[];
			found.set(c.slug, { slug: c.slug, title: c.title, folders: [...new Set(folders)] });
		}
	} catch {
		return refused('unreadable');
	}
	return { collections: [...found.values()], error: null };
}

/** The service's cap on one picture (`maxPhotoBytes` in check.go). */
const MAX_PICTURE = 10 << 20;

/** The picture of the collection `slug`, null without one that can be read. */
export function readPicture(bytes: Uint8Array, slug: string): Uint8Array | null {
	const name = pictureName(slug);
	try {
		return (
			unzipSync(bytes, { filter: (f) => f.name === name && f.originalSize <= MAX_PICTURE })[name] ??
			null
		);
	} catch {
		return null;
	}
}

/**
 * The closing request for the collection `slug`: the archive's
 * collections.json as it is, the collection's picture, and created.json
 * naming the recipe each folder stands for and the collection to write. No
 * recipe folder. Throws when the picture cannot be read.
 */
export function packClosing(
	bytes: Uint8Array,
	recipes: ReadonlyMap<string, string>,
	slug: string
): Uint8Array {
	const wanted = [COLLECTIONS_JSON, pictureName(slug)];
	const files = unzipSync(bytes, { filter: (f) => wanted.includes(f.name) });
	const pick: Zippable = {};
	for (const [name, data] of Object.entries(files)) pick[name] = [data, { level: 0 }];
	pick['created.json'] = strToU8(
		JSON.stringify({ recipes: Object.fromEntries(recipes), selected: [slug] })
	);
	return zipSync(pick);
}

/**
 * The recipe here with the title of each row, by folder; titles compare
 * trimmed and case-insensitive. A recipe stands for one folder only: of two
 * rows with one title, a single recipe here leaves the second without a
 * twin. `taken` holds the ids that stand for no other row. Of several recipes
 * with a row's title, one that `prefer` picks for its folder goes first.
 */
export function twinsOf<T extends { id: string; title: string }>(
	rows: { folder: string; title: string }[],
	here: T[],
	taken: Iterable<string>,
	prefer: (folder: string, id: string) => boolean = () => false
): Map<string, T> {
	const normalize = (title: string) => title.trim().toLocaleLowerCase();
	const byTitle = new Map<string, T[]>();
	for (const recipe of here) {
		const key = normalize(recipe.title);
		const same = byTitle.get(key);
		if (same) same.push(recipe);
		else byTitle.set(key, [recipe]);
	}
	const used = new Set(taken);
	const found = new Map<string, T>();
	const match = (fits: typeof prefer) => {
		for (const { folder, title } of rows) {
			if (found.has(folder)) continue;
			const same = byTitle.get(normalize(title));
			const twin = same?.find((r) => !used.has(r.id) && fits(folder, r.id));
			if (!twin) continue;
			used.add(twin.id);
			found.set(folder, twin);
		}
	};
	match(prefer);
	match(() => true);
	return found;
}
