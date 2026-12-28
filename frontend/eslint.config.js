import prettier from 'eslint-config-prettier';
import path from 'node:path';
import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import ts from 'typescript-eslint';
import designGate from './eslint/design-gate.js';
import e2eGate from './eslint/e2e-gate.js';

const gitignorePath = path.resolve(import.meta.dirname, '.gitignore');

export default defineConfig(
	includeIgnoreFile(gitignorePath),
	js.configs.recommended,
	ts.configs.recommended,
	svelte.configs.recommended,
	prettier,
	svelte.configs.prettier,
	{
		rules: {
			// typescript-eslint strongly recommend that you do not use the no-undef lint rule on TypeScript projects.
			// see: https://typescript-eslint.io/troubleshooting/faqs/eslint/#i-get-errors-from-the-no-undef-rule-about-global-variables-not-being-defined-even-though-there-are-no-typescript-errors
			'no-undef': 'off'
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: {
				projectService: true,
				extraFileExtensions: ['.svelte'],
				parser: ts.parser
			}
		}
	},
	{
		// An e2e test waits on a signal, never on the clock, and awaits every
		// promise (Playwright's own advice). A no-restricted-syntax hit that is
		// right carries a disable comment with its reason, as does to-pass; the
		// other e2e rules take none (scripts/e2e-gate.test.ts).
		files: ['e2e/**/*.ts'],
		plugins: { e2e: e2eGate },
		languageOptions: { parserOptions: { projectService: true } },
		rules: {
			'e2e/no-sleep': 'error',
			'e2e/no-frames': 'error',
			'e2e/no-stopwatch': 'error',
			'e2e/budgets': 'error',
			'e2e/no-skip': 'error',
			'e2e/to-pass': 'error',
			'@typescript-eslint/no-floating-promises': 'error',
			'no-restricted-syntax': [
				'error',
				{
					selector: "Literal[value='networkidle']",
					message: 'Wait for the response or the state, not for silence.'
				},
				{
					selector:
						'CallExpression[callee.property.name=/^is(Visible|Hidden|Checked|Enabled|Disabled|Editable)$/]',
					message:
						'Assert the state web-first, then branch on what the test knows (viewport, project).'
				},
				{
					selector:
						"CallExpression[callee.name='expect'] > AwaitExpression > CallExpression[callee.property.name=/^(evaluate|evaluateAll|boundingBox|textContent|innerText|innerHTML|getAttribute|inputValue|count|content)$/]",
					message: 'A value read once: expect.poll or toPass toward it.'
				},
				{
					selector: "Property[key.name='force'][value.value=true]",
					message: 'Say why the actionability check is skipped.'
				}
			]
		}
	},
	{
		// Every test owns its data.
		files: ['e2e/**/*.ts'],
		ignores: ['e2e/field-gallery.ts'],
		plugins: { e2e: e2eGate },
		rules: {
			'e2e/own-test': 'error',
			'e2e/own-account': 'error',
			'e2e/exact-name': 'error',
			'e2e/whole-name': 'error'
		}
	},
	{
		// Where that `test` and the owner's session are made.
		files: ['e2e/helpers.ts'],
		rules: { 'e2e/own-test': 'off', 'e2e/own-account': 'off' }
	},
	{
		// A photo tool, not a test: one area walks every field for minutes.
		files: ['e2e/field-gallery.ts'],
		rules: { 'e2e/budgets': 'off' }
	},
	{
		// No retry for the whole suite either.
		files: ['playwright.config.ts'],
		plugins: { e2e: e2eGate },
		rules: { 'e2e/no-skip': 'error' }
	},
	{
		// The design language's mechanical rules; ui/ is where the language is defined.
		files: ['src/**/*.svelte'],
		plugins: { design: designGate },
		rules: {
			'design/banned-utilities': 'error',
			'design/button-geometry': 'error',
			'design/dialog-root': 'error',
			'design/outline-trap': 'error',
			'design/no-media-query': 'error',
			'design/native-field-limits': 'error',
			'design/raw-button-look': 'error'
		}
	},
	{
		files: ['src/lib/components/ui/**'],
		rules: {
			'design/dialog-root': 'off',
			'design/raw-button-look': 'off',
			'design/no-media-query': 'off'
		}
	}
);
