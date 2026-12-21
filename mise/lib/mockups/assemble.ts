// What dev and build share: the manifest, the look and where each slot's
// content comes from. `picture` turns a source file into what the page loads.
import path from 'node:path';
import { statSync } from 'node:fs';
import { load, sourceFile, type Manifest } from './manifest';
import { DARK, render, type Options, type Resolve } from './shell';
import { look } from './tokens';
import { git } from '../release/git';

export type Mode = { picture: (file: string, name: string) => string; frame?: (name: string, theme: string) => string; head?: string };

export async function assemble(root: string, dir: string, mode: Mode): Promise<{ html: string; manifest: Manifest; owed: number; oldest?: string }> {
	const manifest = await load(dir);
	let owed = 0;
	let oldest: string | undefined; // the day the oldest picture was taken
	const resolve: Resolve = (screen, device, theme) => {
		if (screen.html) {
			if (!sourceFile(dir, screen.html)) return owed++, { kind: 'missing', note: `${screen.html} is missing` };
			if (mode.frame) return { kind: 'frame', src: mode.frame(screen.html, theme) };
			// ponytail: the artifact shows pictures only; rendering an HTML mockup to
			// its four pictures comes with mockups:check.
			return owed++, { kind: 'missing', note: 'HTML mockup, not rendered yet' };
		}
		const name = screen[device]?.[theme];
		const file = sourceFile(dir, name);
		if (!file) return owed++, { kind: 'missing', note: name ? `${name} is missing` : undefined };
		const taken = statSync(file).mtime.toISOString().slice(0, 10);
		if (!oldest || taken < oldest) oldest = taken;
		return { kind: 'image', src: mode.picture(file, name!), taken };
	};
	const built = `${git(['rev-parse', '--abbrev-ref', 'HEAD'], root)} ${git(['rev-parse', '--short', 'HEAD'], root)} · ${new Date().toISOString().slice(0, 10)}`;
	const options: Options = { look: await look(root, DARK), resolve, built, head: mode.head };
	return { html: render(manifest, options), manifest, owed, oldest };
}

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
export const mime = (file: string) => MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
