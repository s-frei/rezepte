// Which recipes the last imported file brought to this device, so that the same
// file chosen again, after an import was stopped, links them instead of
// bringing second copies. One file is enough: it is the stopped one.
// A small entry per recipe beside the file's mark: the whole list written
// anew after each recipe grew with the square of the import.
import { load, save } from '#lib/storage.js';

const KEY = 'rezepte-import';

/** The file the entries belong to and how many there are; none for anything else stored. */
function head(): { mark?: string; count: number } {
	try {
		const last = JSON.parse(load(KEY) ?? 'null');
		if (typeof last?.mark === 'string' && Number.isInteger(last.count)) return last;
	} catch {
		// Not what `remember` wrote: nothing is known.
	}
	return { count: 0 };
}

/** A file by its size and its end, where a zip lists every entry with a checksum. */
export function fileMark(bytes: Uint8Array): string {
	let hash = 0x811c9dc5;
	for (const b of bytes.subarray(-(1 << 20))) hash = Math.imul(hash ^ b, 0x01000193);
	return `${bytes.length}-${hash >>> 0}`;
}

/** What the file `mark` brought: recipe id by folder. */
export function broughtBy(mark: string): Map<string, string> {
	const recipes = new Map<string, string>();
	const last = head();
	if (last.mark !== mark) return recipes;
	for (let i = 0; i < last.count; i++) {
		try {
			const [folder, id] = JSON.parse(load(`${KEY}-${i}`) ?? '[]');
			if (typeof folder === 'string' && typeof id === 'string') recipes.set(folder, id);
		} catch {
			// An entry that is gone or damaged: that recipe is not known.
		}
	}
	return recipes;
}

/** Notes that the file `mark` brought the recipe `id` for `folder`; another file's notes go. */
export function remember(mark: string, folder: string, id: string): void {
	const last = head();
	const count = last.mark === mark ? last.count : 0;
	if (last.mark !== mark) for (let i = 0; i < last.count; i++) save(`${KEY}-${i}`, null);
	save(`${KEY}-${count}`, JSON.stringify([folder, id]));
	save(KEY, JSON.stringify({ mark, count: count + 1 }));
}
