#!/usr/bin/env bun
//MISE description="Preview a feature issue's mockups with live reload: mise run mockups:dev <issue>"
// docs/memory/content/howtos/make-mockups.mdx
import path from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { Glob } from 'bun';
import { mockupsDir, sourceFile } from '../../lib/mockups/manifest';
import { assemble } from '../../lib/mockups/assemble';
import { fontsCss, tokensCss } from '../../lib/mockups/tokens';

const port = Number(process.env.RZP_MOCKUPS_PORT);
if (!port) {
	console.error('mockups:dev: run this through mise: mise run mockups:dev <issue>');
	process.exit(1);
}
const root = process.cwd();
let dir: string;
try {
	dir = mockupsDir(root, process.argv[2]);
} catch (e) {
	console.error(`mockups:dev: ${(e as Error).message}`);
	process.exit(1);
}

// Dev only, never in the artifact: reload when the folder changes, keep what
// was selected, and scale each live HTML mockup from its real width down to
// its frame. The version the page was drawn from is written into it, so a
// change made right after a reload is not taken for the starting point.
const client = () => `<script>
addEventListener('DOMContentLoaded', () => {
	const key = 'mockups:' + location.pathname;
	for (const id of JSON.parse(sessionStorage.getItem(key) || '[]')) { const el = document.getElementById(id); if (el) el.checked = true; }
	addEventListener('change', () => sessionStorage.setItem(key, JSON.stringify([...document.querySelectorAll('input:checked')].map((i) => i.id))));
	const fit = new ResizeObserver((entries) => { for (const e of entries) if (e.contentRect.width) e.target.firstElementChild.style.transform = 'scale(' + e.contentRect.width / e.target.dataset.w + ')'; });
	document.querySelectorAll('.slot.live').forEach((s) => fit.observe(s));
});
const seen = ${JSON.stringify(version())};
setInterval(async () => {
	if ((await fetch('/version').then((r) => r.text(), () => seen)) !== seen) location.reload();
}, 700);
</script>`;

// What the page polls: the newest change in the folder, the built artifact
// left out. Read on every poll, so there is no watcher to lose, and a folder
// created after the start is picked up.
function version(): string {
	if (!existsSync(dir)) return 'none';
	let newest = 0;
	for (const name of new Glob('**/*').scanSync({ cwd: dir })) {
		if (/^mockups-\d+\.html$/.test(name)) continue;
		newest = Math.max(newest, statSync(path.join(dir, name)).mtimeMs);
	}
	return String(newest);
}

// The stylesheet an HTML mockup sees: the built app's CSS, so the classes of
// the Svelte components work, or the tokens alone while nothing is built. It
// is served from the assets folder's own address, so the font files it names
// beside itself resolve.
const ASSETS = '/_app/immutable/assets/';
const dist = path.join(root, 'service/internal/web/dist', ASSETS) + path.sep;
async function appCss(): Promise<string> {
	const files = existsSync(dist) ? [...new Glob('*.css').scanSync({ cwd: dist, absolute: true })].sort() : [];
	if (files.length) return (await Promise.all(files.map((f) => Bun.file(f).text()))).join('\n');
	const src = await Bun.file(path.join(root, 'frontend/src/app.css')).text();
	return `${await fontsCss(root)}\n${tokensCss(src, ":root[data-theme='dark']")}\nbody{margin:0;background:var(--color-background);color:var(--color-text);font-family:var(--font-sans)}`;
}

const address = (name: string) => name.split('/').map(encodeURIComponent).join('/');
const fresh = { 'cache-control': 'no-store' };
const page = (body: string, status = 200) => new Response(body, { status, headers: { ...fresh, 'content-type': 'text/html; charset=utf-8' } });
const failed = (e: unknown) =>
	page(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Mockups: fix needed</title>${client()}</head><body style="font:16px/1.5 ui-monospace,monospace;padding:2rem;white-space:pre-wrap">${String((e as Error).message).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</body></html>`, 500);
const missing = () => new Response('not found', { status: 404 });

let server;
try {
	server = Bun.serve({
		port,
		hostname: 'localhost',
		async fetch(req) {
			const url = new URL(req.url);
			try {
				if (url.pathname === '/version') return new Response(version(), { headers: fresh });
				if (url.pathname === '/') {
					const { html } = await assemble(root, dir, {
						picture: (_file, name) => `/files/${address(name)}`,
						frame: (name, theme) => `/html/${address(name)}?theme=${theme}`,
						head: client()
					});
					return page(html);
				}
				if (url.pathname === ASSETS + 'mockups.css') return new Response(await appCss(), { headers: { ...fresh, 'content-type': 'text/css' } });
				if (url.pathname.startsWith(ASSETS)) {
					const asset = path.resolve(dist, decodeURIComponent(url.pathname.slice(ASSETS.length)));
					return asset.startsWith(dist) && existsSync(asset) ? new Response(Bun.file(asset)) : missing();
				}
				const [, kind, ...rest] = url.pathname.split('/').map(decodeURIComponent);
				const file = sourceFile(dir, rest.join('/'));
				if (!file) return missing();
				if (kind === 'files') return new Response(Bun.file(file), { headers: fresh });
				if (kind === 'html') {
					const theme = url.searchParams.get('theme') === 'dark' ? 'dark' : 'light';
					return page(
						`<!DOCTYPE html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${ASSETS}mockups.css"></head><body>${await Bun.file(file).text()}</body></html>`
					);
				}
				return missing();
			} catch (e) {
				return failed(e);
			}
		}
	});
} catch {
	console.error(`mockups:dev: :${port} is already in use - another mockups:dev of this worktree? find it with: lsof -nP -iTCP:${port} -sTCP:LISTEN`);
	process.exit(1);
}
console.log(`mockups:dev: http://localhost:${server.port}  (sources: ${dir})`);
