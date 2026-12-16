#!/usr/bin/env bun
//MISE description="Create the mockup folder for a feature issue: mise run mockups:new <issue>"
// docs/memory/content/howtos/make-mockups.mdx
import path from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { mockupsDir, type Manifest } from '../../lib/mockups/manifest';

const issue = process.argv[2];
let dir: string;
try {
	dir = mockupsDir(process.cwd(), issue);
} catch (e) {
	console.error(`mockups:new: ${(e as Error).message}`);
	process.exit(1);
}
const file = path.join(dir, 'mockups.json');
if (existsSync(file)) {
	console.error(`mockups:new: ${file} exists already`);
	process.exit(1);
}
// The title and address come from GitHub when gh can read them; the issue text
// is free prose, so the mockups themselves are written by hand.
const gh = Bun.spawnSync(['gh', 'issue', 'view', issue, '--json', 'title,url'], { stdout: 'pipe', stderr: 'ignore' });
const seen = gh.exitCode === 0 ? JSON.parse(gh.stdout.toString()) : {};
const manifest: Manifest = {
	issue: Number(issue),
	title: seen.title ?? `Issue ${issue}`,
	url: seen.url,
	rounds: [{ date: new Date().toISOString().slice(0, 10), changes: ['First round'] }],
	mockups: [
		{
			title: 'Name of the first mockup',
			text: 'One sentence: what this screen shows.',
			decide: ['What has to be settled here'],
			variants: [
				{
					letter: 'A',
					name: 'Name of the variant',
					screens: [{ title: 'A state, or leave the title out', phone: { light: '1a-phone-light.png', dark: '1a-phone-dark.png' }, desktop: { light: '1a-desktop-light.png', dark: '1a-desktop-dark.png' } }]
				}
			]
		}
	]
};
mkdirSync(dir, { recursive: true });
await Bun.write(file, JSON.stringify(manifest, null, '\t') + '\n');
console.log(`mockups:new: ${file}\nnext: mise run mockups:dev ${issue}`);
