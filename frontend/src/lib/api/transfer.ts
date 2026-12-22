// Export and import talk zip, not JSON, so they bypass api(). The export and
// the PDF endpoint stream a download with progress through postForFile; the
// import needs XMLHttpRequest because fetch cannot report upload progress.
import { ApiError, BASE, redirectSignedOut, type Problem } from './client';
import { forgetMostUsed } from './ingredients';
import type { ErrorCode } from './limits.gen';
import { uploadWithProgress } from './upload';

/** One collection of an import: created, extended or failed on its own. */
export type ImportCollection = {
	slug: string;
	title: string;
	outcome: 'created' | 'extended' | 'failed';
	/** How many recipes went into it. */
	added: number;
	/** The collection written; absent when it failed. */
	collection?: { id: string; slug: string; title: string };
	/** Why it failed: `location` is `collections.json: collections[i]`. */
	error?: { location: string; code: ErrorCode; message: string };
};

/** A line that linked `folder` in the archive and arrived without the link. */
export type Unlinked = {
	location: string;
	name: string;
	folder: string;
	reason: 'missing' | 'gone';
};

export type ImportResult = {
	created: { id: string; slug: string; title: string; unlinked: Unlinked[] }[];
	/** Empty for an archive without collections.json. */
	collections: ImportCollection[];
};

/**
 * POSTs body as JSON to `path` under the API base and reads the file it
 * answers with: a problem becomes an ApiError (a 401 also signs out, as in
 * `api()`), progress counts against Content-Length, and the name comes from
 * `filename*` (RFC 6266) before `filename`.
 */
export async function postForFile(
	path: string,
	body: unknown,
	accept: string,
	fallbackName: string,
	onProgress?: (loaded: number, total: number | null) => void,
	signal?: AbortSignal
): Promise<{ blob: Blob; filename: string }> {
	const res = await fetch(BASE + path, {
		method: 'POST',
		signal,
		credentials: 'same-origin',
		headers: { 'Content-Type': 'application/json', Accept: `${accept}, application/problem+json` },
		body: JSON.stringify(body)
	});
	if (!res.ok) {
		const problem = (await res.json().catch(() => ({}))) as Problem;
		if (res.status === 401) void redirectSignedOut();
		throw new ApiError(res.status, problem);
	}
	const total = Number(res.headers.get('Content-Length')) || null;
	const disposition = res.headers.get('Content-Disposition') ?? '';
	const star = /filename\*\s*=\s*utf-8''([^;]+)/i.exec(disposition)?.[1];
	let filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackName;
	if (star) {
		try {
			filename = decodeURIComponent(star.trim());
		} catch {
			// Malformed escape: keep the plain filename.
		}
	}
	const type = res.headers.get('Content-Type') ?? accept.split(',')[0];
	if (!res.body) return { blob: await res.blob(), filename };
	const reader = res.body.getReader();
	const chunks: Uint8Array<ArrayBuffer>[] = [];
	let loaded = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		loaded += value.length;
		onProgress?.(loaded, total);
	}
	return { blob: new Blob(chunks, { type }), filename };
}

/**
 * Exports the recipes `ids` with the collections `collectionIds`; `[]`
 * carries none.
 */
export function exportRecipes(
	ids: string[],
	onProgress: (loaded: number, total: number | null) => void,
	collectionIds: string[]
): Promise<{ blob: Blob; filename: string }> {
	return postForFile(
		'/export',
		{ recipeIds: ids, collectionIds },
		'application/zip',
		'rezepte.zip',
		onProgress
	);
}

/** `linked` is the recipe here, by id, for each folder `zip` links and does not hold. */
export function importZip(
	zip: Uint8Array,
	onUpload: (fraction: number) => void,
	{ linked = {}, signal }: { linked?: Record<string, string>; signal?: AbortSignal } = {}
): Promise<ImportResult> {
	const query = new URLSearchParams();
	for (const [folder, id] of Object.entries(linked)) query.append('linked', `${folder}:${id}`);
	const search = query.size > 0 ? `?${query}` : '';
	return uploadWithProgress<ImportResult>(`/import${search}`, zip, {
		contentType: 'application/zip',
		onProgress: onUpload,
		signal
	}).finally(forgetMostUsed);
}

export function saveBlob(blob: Blob, filename: string) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	// Firefox only follows an anchor that is in the document, and revoking the
	// URL right after the click can cancel the download before it starts.
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
