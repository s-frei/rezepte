// Fails the build when an address someone links to is gone from the export,
// including the docs' own links between pages and to headings. They are linked from places a docs change never touches:
// every release's page and its Markdown view, named in the GitHub release
// notes (mise/lib/release/changelog.ts); the docs pages the app links to
// (frontend/src/lib/docs.ts); and every docs link in README.md and
// CONTRIBUTING.md, anchors included, since GitHub shows those to everyone who
// finds the project. Moving content around is free as long as these stay put;
// see docs/memory/content/architecture/docs.mdx. It also fails on a
// root-relative link in llms.txt or llms-full.txt, which an assistant reading
// them as text cannot resolve.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const SITE = 'https://getrezepte.app/';
const CHANGELOG = 'content/(releases)/changelog';

if (!existsSync('out')) throw new Error('out/ does not exist - run `mise run //docs/user:build` first');

// Paths below the site root, as the export lays them out (trailingSlash: true).
const required = new Map<string, string>();
for (const file of readdirSync(CHANGELOG).filter((f) => /^v.+\.mdx$/.test(f))) {
	const version = file.slice(0, -'.mdx'.length);
	required.set(`changelog/${version}/index.html`, `release ${version}`);
	required.set(`llms.mdx/changelog/${version}/content.md`, `release ${version}, Markdown view`);
}
// A link's anchor, if it has one, must be a heading id on that page.
const anchors = new Map<string, string>();
const site = SITE.replaceAll('.', '\\.');
const appLinks = readFileSync(path.join('..', '..', 'frontend', 'src', 'lib', 'docs.ts'), 'utf8');
for (const [, rest] of appLinks.matchAll(new RegExp(`'${site}([^'#]*)'`, 'g'))) {
	required.set(`${rest}index.html`, 'linked from frontend/src/lib/docs.ts');
}
for (const doc of ['README.md', 'CONTRIBUTING.md']) {
	const text = readFileSync(path.join('..', '..', doc), 'utf8');
	for (const [, rest, anchor] of text.matchAll(new RegExp(`${site}([^\\s)#\\]"<]*)(?:#([\\w-]+))?`, 'g'))) {
		// A file such as llms.txt is linked as itself; a page by its folder.
		const file = /\.\w+$/.test(rest) ? rest : `${rest}index.html`;
		required.set(file, `linked from ${doc}`);
		if (anchor) anchors.set(`${file}#${anchor}`, `linked from ${doc}`);
	}
}

// The docs' own links, page to page and to a heading on the same page: a
// rewrite that renames a heading breaks them without any other error.
const walk = (dir: string): string[] =>
	readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.mdx')).map((f) => path.join(dir, f));
for (const mdx of walk('content')) {
	// content/(guide)/guide/index.mdx is served at guide/index.html.
	const own = mdx.slice('content/'.length).replace(/\([^)]*\)\//g, '').replace(/(^|\/)index\.mdx$/, '$1').replace(/\.mdx$/, '/');
	for (const [, rest, anchor] of readFileSync(mdx, 'utf8').matchAll(/\]\((?:\/([^)\s#]*))?(?:#([\w-]+))?\)/g)) {
		if (rest === undefined && anchor === undefined) continue;
		const file = rest === undefined ? `${own}index.html` : `${rest.replace(/\/?$/, '/')}index.html`.replace(/^\//, '');
		required.set(file, `linked from ${mdx}`);
		if (anchor) anchors.set(`${file}#${anchor}`, `linked from ${mdx}`);
	}
}

// Every page and heading the last release published stays: someone may have
// bookmarked or linked it from outside, where no grep reaches. A heading
// that is renamed or removed keeps its old id as an empty <span id>
// (docs/memory/content/conventions/user-docs.mdx). The generated API
// reference is left out; it follows the OpenAPI document.
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
// github-slugger, as Fumadocs applies it, for the heading syntax these pages
// use: a link counts as its text, `[#id]` sets the id outright. Anything
// stranger fails closed - the audit then asks for an id that was never there.
const slug = (heading: string) =>
	heading.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]*>/g, '').replace(/`/g, '').trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
let release = '';
try {
	// The newest tag this branch contains; CI's shallow clone has the tags but
	// not the history that connects them to HEAD, so there it is the newest tag.
	const newest = (...merged: string[]) => git('tag', ...merged, '--list', 'v*', '--sort=-creatordate').split('\n')[0];
	release = newest('--merged', 'HEAD') || newest();
} catch {
	// handled below
}
if (!release) {
	console.error('published-urls audit: no release tag - fetch the tags (git fetch --tags)');
	process.exit(1);
}
let published = 0;
for (const mdx of git('ls-tree', '-r', '--name-only', release, 'content').split('\n')) {
	if (!mdx.endsWith('.mdx') || mdx.startsWith('content/api/reference/')) continue;
	const own = mdx.slice('content/'.length).replace(/\([^)]*\)\//g, '').replace(/(^|\/)index\.mdx$/, '$1').replace(/\.mdx$/, '/');
	const file = `${own}index.html`;
	required.set(file, `published in ${release}`);
	const src = git('show', `${release}:docs/user/${mdx}`).replace(/^```[\s\S]*?^```/gm, '');
	const seen = new Map<string, number>();
	for (const [, id] of src.matchAll(/<span id="([^"]+)" \/>/g)) {
		anchors.set(`${file}#${id}`, `kept in ${release}`);
		published++;
	}
	for (const [, heading] of src.matchAll(/^#{2,6} (.+)$/gm)) {
		const custom = /\[#([\w-]+)\]\s*$/.exec(heading);
		if (custom) {
			anchors.set(`${file}#${custom[1]}`, `published in ${release}`);
			published++;
			continue;
		}
		const base = slug(heading);
		const n = seen.get(base) ?? 0;
		seen.set(base, n + 1);
		anchors.set(`${file}#${n ? `${base}-${n}` : base}`, `published in ${release}`);
		published++;
	}
}

let failed = false;
for (const [file, why] of required) {
	if (existsSync(path.join('out', file))) continue;
	console.error(`${SITE}${file.replace(/index\.html$/, '')} (${why}) is missing from the export`);
	failed = true;
}
for (const [link, why] of anchors) {
	const [file, anchor] = link.split('#');
	const html = path.join('out', file);
	if (!existsSync(html) || readFileSync(html, 'utf8').includes(`id="${anchor}"`)) continue;
	console.error(`${SITE}${file.replace(/index\.html$/, '')}#${anchor} (${why}): the page has no such heading`);
	failed = true;
}
// lib/source.ts absoluteLinks should have made every one of these absolute.
for (const file of ['llms.txt', 'llms-full.txt']) {
	for (const [, link] of readFileSync(path.join('out', file), 'utf8').matchAll(/\]\((\/[^)]*)\)/g)) {
		console.error(`out/${file}: root-relative link "${link}"; lib/source.ts absoluteLinks should have made it absolute`);
		failed = true;
	}
}
if (failed) process.exit(1);
console.log(`published-urls audit: ${required.size} addresses and ${anchors.size} anchors all exported, ${published} anchors of ${release} among them`);
