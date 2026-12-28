import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = new URL('..', import.meta.url).pathname;

/** Every module `entries` import statically, however deep: what a page downloads before it runs. */
function loaded(...entries: string[]): Set<string> {
	const seen = new Set<string>();
	const walk = (file: string) => {
		if (seen.has(file)) return;
		seen.add(file);
		if (!existsSync(src + file)) return;
		const code = readFileSync(src + file, 'utf8').replace(/import type [^;]*;/g, '');
		for (const [, name] of code.matchAll(
			/^\s*(?:import|export)\s+(?:[^'";]*?from\s+)?['"]([^'"]+)['"]/gm
		)) {
			if (!/^(#lib\/|\.)/.test(name)) {
				seen.add(name);
				continue;
			}
			const path = name.startsWith('#lib/')
				? `lib/${name.slice(5)}`
				: normalize(join(dirname(file), name));
			const ts = path.replace(/\.js$/, '.ts');
			walk(existsSync(src + ts) ? ts : existsSync(`${src}${path}.ts`) ? `${path}.ts` : path);
		}
	};
	entries.forEach(walk);
	return seen;
}

const layout = ['routes/+layout.svelte', 'routes/+layout.ts'];
const shell = [
	'lib/components/shell/AppShell.svelte',
	'lib/components/ui/CommandPalette.svelte',
	'lib/components/import/ImportDialog.svelte',
	'lib/components/shopping/ListImportDialog.svelte'
];
const editor = ['lib/recipe/form.ts', 'lib/recipe/refine-review.ts', 'svelte-dnd-action'];

describe('what a first visit downloads', () => {
	it('follows the imports', () => {
		expect([...loaded(...layout)]).toEqual(
			expect.arrayContaining(['lib/auth.svelte.ts', 'lib/recipe/timers.svelte.ts', 'svelte-sonner'])
		);
	});

	it('keeps the shell and the editor form out of the root layout', () => {
		const got = loaded(...layout);
		expect([...shell, ...editor, 'lib/recipe/links.ts'].filter((file) => got.has(file))).toEqual(
			[]
		);
	});

	it('keeps them out of the login', () => {
		const got = loaded(...layout, 'routes/login/+page.svelte', 'routes/login/+page.ts');
		expect([...shell, ...editor, 'lib/recipe/links.ts'].filter((file) => got.has(file))).toEqual(
			[]
		);
	});

	it('keeps them and the member dialogs out of a public share', () => {
		const got = loaded(...layout, 'routes/s/[token]/+page.svelte', 'routes/s/[token]/+page.ts');
		expect(got.has('lib/components/recipe/IngredientList.svelte')).toBe(true);
		expect(
			[
				...shell,
				...editor,
				'lib/components/shopping/AddToListDialog.svelte',
				'lib/components/mealplan/AddToPlanDialog.svelte'
			].filter((file) => got.has(file))
		).toEqual([]);
	});
});
