// Tests eslint/e2e-gate.js, and guards the two ways around it: a disable
// comment and a list of tolerated hits.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Glob } from 'bun';
import { Linter } from 'eslint';
import ts from 'typescript-eslint';
import gate from '../eslint/e2e-gate.js';

const root = `${import.meta.dir}/..`;
const read = (file: string) => readFileSync(`${root}/${file}`, 'utf8');

// One for all tests: a linter and its config are set up once, not per snippet.
const linter = new Linter();
const config = {
	files: ['**/*.ts'],
	plugins: { e2e: gate },
	languageOptions: { parser: ts.parser as Linter.Parser },
	rules: Object.fromEntries(Object.keys(gate.rules).map((id) => [`e2e/${id}`, 'error']))
} as Linter.Config;

const lint = (code: string, filename = 'e2e/a.test.ts') =>
	linter.verify(code, config, { filename }).map((m) => m.ruleId ?? m.message);

const refused: Record<string, string[]> = {
	'no-sleep': [
		'await page.waitForTimeout(100)',
		'await new Promise((done) => setTimeout(done, 100))',
		'await page.evaluate(() => new Promise((r) => window.setTimeout(r)))',
		'setTimeout(next, 60)',
		'setInterval(look, 60)',
		'const later = setTimeout',
		'promisify(setTimeout)',
		"import { setTimeout as pause } from 'node:timers/promises'",
		'await Bun.sleep(5)'
	],
	'no-frames': [
		'await new Promise(requestAnimationFrame)',
		'await new Promise((done) => requestAnimationFrame(done))',
		'const look = () => { window.requestAnimationFrame(look) }',
		'const frame = requestAnimationFrame',
		'const frame = window.requestAnimationFrame'
	],
	'no-stopwatch': [
		'while (Date.now() < end) await look()',
		'if (Date.now() - 500 > start) stop()',
		'const start = Date.now(); act(); const took = Date.now() - start',
		'const a = await page.evaluate(() => Date.now()); const b = Date.now(); check(b - a)',
		'const start = new Date(); check(new Date() - start)',
		'const at = performance.now()'
	],
	budgets: [
		'await expect(row).toBeVisible({ timeout: 20_000 })',
		'const LONG = 60_000; await expect(row).toBeVisible({ timeout: LONG })',
		'await expect(row).toBeVisible({ timeout: 2 * 60_000 })',
		'test.setTimeout(60_000)',
		'testInfo.setTimeout(3 * OCR)',
		'page.setDefaultTimeout(OCR)',
		'test.slow()'
	],
	'no-skip': [
		"test.skip('a', async () => {})",
		'test.skip()',
		"test.skip(true, 'flaky')",
		"test.fixme('a', async () => {})",
		"test.fail(slow, 'why')",
		"test.describe.skip('a', () => {})",
		"test.describe.only('a', () => {})",
		'test.describe.configure({ retries: 2 })'
	],
	'to-pass': ['await expect(look).toPass()'],
	'own-test': [
		"import { expect, test, type Page } from '@playwright/test'",
		"import { test as base } from '@playwright/test'"
	],
	'own-account': [
		"await signInAs(page, 'admin')",
		"await page.getByLabel('Password').fill('demo1234')",
		"await page.request.post('/api/v1/auth/login', { data: { username: 'admin', password } })"
	],
	'exact-name': [
		// Another test's recipe "Undone ..." answered to this one.
		"page.getByRole('button', { name: 'Done' })",
		"page.getByRole('main').getByRole('button', { name: 'Done' })",
		"other.page.getByRole('link', { name: 'Done' })",
		"page.getByRole('button', { name: /Done/ })",
		"page.getByRole('button', { name: /^(Save|Done)$|Close/ })",
		"page.getByRole('button', { name: `Done` })",
		"page.getByRole('button', { name: phone ? 'Done' : title })",
		"page.getByText('Done')",
		"page.getByLabel('Done', { exact: false })"
	],
	'whole-name': [
		// The app says "No recipes or collections found".
		"await expect(page.getByText('No recipes or', { exact: true })).toHaveCount(0)",
		"await expect(page.getByText('No recipes or', { exact: true })).toBeHidden()",
		"await expect(page.getByText('No recipes or', { exact: true }).first()).not.toBeVisible()",
		"await expect(page.getByRole('button', { name: 'No recipes or', exact: true })).toHaveCount(0)",
		"const none = page.getByText('No recipes or', { exact: true }); await expect(none).toHaveCount(0)",
		"const none = (p) => p.getByText('No recipes or', { exact: true }); await expect(none(page)).toHaveCount(0)",
		"await expect(page.getByRole('list', { name: 'No recipes or', exact: true }).getByText(title)).toHaveCount(0)"
	]
};

for (const [rule, samples] of Object.entries(refused))
	for (const code of samples)
		test(`${rule} refuses ${code}`, () => expect(lint(code)).toContain(`e2e/${rule}`));

const allowed = [
	// Dates for fixtures and the page clock.
	'const now = Date.now(); const plan = { at: new Date(now - 86_400_000) }',
	'await page.clock.pauseAt(Date.now() + 1000)',
	'const token = Date.now().toString(36)',
	// A named budget, and a field that only shares the name.
	'await expect(row).toBeVisible({ timeout: OCR })',
	'test.describe.configure({ timeout: 3 * OCR })',
	// A stub in place of the browser's own.
	'() => { const native = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (cb) => native(cb) }',
	'() => { const now = performance.now(); performance.now = () => now }',
	// A task queued, not waited for.
	'observe(() => { setTimeout(() => close()) })',
	"test.skip(!running, 'no service')",
	"import type { Page } from '@playwright/test'",
	"import { devices } from '@playwright/test'",
	// The test's own account, a person it made, and the owner said out loud.
	'await signInAs(page, me.username)',
	"test.use({ account: 'admin' })",
	"test.use({ account: 'owner' })",
	"await createUser(owner, { role: 'admin' })",
	"page.getByRole('button', { name: 'Done', exact: true })",
	'page.getByRole("button", { name: /^(Save|Done)$/ })',
	"page.getByText('Done', { exact: true })",
	// A name from a variable carries the test's token, a dialog holds its own.
	'page.getByRole("link", { name: recipe.title })',
	'page.getByText(`Pie ${token}`)',
	"dialog.getByRole('button', { name: 'Done' })",
	"page.getByRole('dialog', { name: 'Filters' })",
	// A whole message, one with its placeholder filled in, and names shown in the same file.
	"await expect(page.getByText('No recipes or collections found', { exact: true })).toHaveCount(0)",
	"await expect(page.getByText('Selected · 200 recipes', { exact: true })).toHaveCount(0)",
	"const row = page.getByText('My row', { exact: true }); await row.click(); await expect(row).toHaveCount(0)",
	"await expect(page.getByText('My row', { exact: true })).not.toHaveCount(0)",
	"await add('My row'); await expect(page.getByText('My row', { exact: true })).toHaveCount(0)"
];
for (const code of allowed) test(`allows ${code}`, () => expect(lint(code)).toEqual([]));

test('--fix makes a name exact', () => {
	const fixed = (code: string) =>
		linter.verifyAndFix(code, {
			plugins: { e2e: gate },
			rules: { 'e2e/exact-name': 'error' }
		} as Linter.Config).output;
	expect(fixed("page.getByRole('button', { name: 'Done' })")).toBe(
		"page.getByRole('button', { name: 'Done', exact: true })"
	);
	expect(fixed("page.getByText('Done')")).toBe("page.getByText('Done', { exact: true })");
});

test('only the named helpers may wait for frames', () => {
	const helper = (name: string) =>
		`export const ${name} = (page) => page.evaluate(() => new Promise(requestAnimationFrame))`;
	expect(lint(helper('frames'), 'e2e/helpers.ts')).toEqual([]);
	expect(lint(helper('settle'), 'e2e/helpers.ts')).toEqual(['e2e/no-frames']);
	expect(lint(helper('frames'))).toEqual(['e2e/no-frames']);
});

test('no comment in e2e/ switches a rule off without a name and a reason, and none a time rule', () => {
	const found: string[] = [];
	for (const file of new Glob('e2e/**/*.ts').scanSync(root)) {
		const lines = read(file).split('\n');
		lines.forEach((line, i) => {
			const comment = /(?:\/\/|\/\*)\s*eslint\b(.*)/.exec(line)?.[1];
			if (comment === undefined) return;
			const [rules, reason] = comment.split(' -- ');
			const named = /^-disable-(?:next-)?line\s+\S/.test(rules);
			const timeRule = /e2e\/(?!to-pass\b)/.test(rules);
			if (!named || !reason?.trim() || timeRule) found.push(`${file}:${i + 1} ${line.trim()}`);
		});
	}
	expect(found).toEqual([]);
});

test('no hit is tolerated in a list', async () => {
	expect(await Bun.file(`${root}/eslint-suppressions.json`).exists()).toBe(false);
});
