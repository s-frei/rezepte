#!/usr/bin/env bun
//MISE description="Write the mockup artifact for a feature issue: mise run mockups:build <issue>"
// docs/memory/content/howtos/make-mockups.mdx
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { mockupsDir } from '../../lib/mockups/manifest';
import { assemble, mime } from '../../lib/mockups/assemble';

try {
	const root = process.cwd();
	const dir = mockupsDir(root, process.argv[2]);
	const { html, manifest, owed, oldest } = await assemble(root, dir, {
		picture: (file) => `data:${mime(file)};base64,${readFileSync(file).toString('base64')}`
	});
	const out = path.join(dir, `mockups-${manifest.issue}.html`);
	await Bun.write(out, html);
	console.log(`mockups:build: ${out} (${(html.length / 1024 / 1024).toFixed(1)} MB)`);
	if (oldest) console.log(`mockups:build: the oldest picture is from ${oldest}; retake what the app has changed since`);
	if (owed) console.log(`mockups:build: ${owed} picture(s) still owed; they show as gray placeholders`);
} catch (e) {
	console.error(`mockups:build: ${(e as Error).message}`);
	process.exit(1);
}
