// The app's look for the shell: custom properties read from frontend/src/app.css
// and the two font families as data: URLs, so the shell follows the app without a
// second copy of its values.
import path from 'node:path';

const KEEP = /^--(color|radius|shadow|font|text)-/;

// The body of the first block opened by `opener`, comments removed.
function block(css: string, opener: string): string {
	const start = css.indexOf(opener);
	if (start < 0) throw new Error(`app.css: no "${opener}" block; the mockup shell reads its tokens from it`);
	let depth = 0;
	for (let i = css.indexOf('{', start); i < css.length; i++) {
		if (css[i] === '{') depth++;
		else if (css[i] === '}' && --depth === 0) return css.slice(css.indexOf('{', start) + 1, i);
	}
	throw new Error(`app.css: "${opener}" block never closes`);
}

function declarations(body: string): string {
	return [...body.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)]
		.filter(([, name]) => KEEP.test(name))
		.map(([, name, value]) => `${name}:${value.trim().replace(/\s+/g, ' ')}`)
		.join(';');
}

// Light values on :root, dark ones under `darkSelector` (the shell's theme switch).
export function tokensCss(appCss: string, darkSelector: string): string {
	const css = appCss.replace(/\/\*[\s\S]*?\*\//g, '');
	return `:root{${declarations(block(css, '@theme {'))}}\n${darkSelector}{${declarations(block(css, ":root[data-theme='dark'] {"))}}`;
}

const FONTS: [family: string, weight: string, file: string, format: string][] = [
	['Literata Variable', '200 900', '@fontsource-variable/literata/files/literata-latin-wght-normal.woff2', 'woff2-variations'],
	['Karla', '400', '@fontsource/karla/files/karla-latin-400-normal.woff2', 'woff2'],
	['Karla', '500', '@fontsource/karla/files/karla-latin-500-normal.woff2', 'woff2'],
	['Karla', '600', '@fontsource/karla/files/karla-latin-600-normal.woff2', 'woff2'],
	['Karla', '700', '@fontsource/karla/files/karla-latin-700-normal.woff2', 'woff2']
];

export async function fontsCss(root: string): Promise<string> {
	const faces = FONTS.map(async ([family, weight, file, format]) => {
		const f = Bun.file(path.join(root, 'frontend/node_modules', file));
		if (!(await f.exists())) throw new Error(`${file} is missing; run: mise run setup`);
		const data = Buffer.from(await f.arrayBuffer()).toString('base64');
		return `@font-face{font-family:'${family}';font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${data}) format('${format}')}`;
	});
	return (await Promise.all(faces)).join('\n');
}

export async function look(root: string, darkSelector: string): Promise<string> {
	const appCss = await Bun.file(path.join(root, 'frontend/src/app.css')).text();
	return `${await fontsCss(root)}\n${tokensCss(appCss, darkSelector)}`;
}
