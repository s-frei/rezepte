import type { Page } from '@playwright/test';
import { createRecipe, expect, loadFixture, test, uniqueToken } from './helpers';

// A recipe with nothing in the section the link points at.
async function openSparse(page: Page, section: string) {
	const recipe = await createRecipe(page, {
		...loadFixture(0),
		title: `Sparse ${uniqueToken()}`,
		ingredientGroups: [{ name: null, ingredients: [] }],
		steps: []
	});
	await page.goto(`/recipes/${recipe.slug}/edit#editor-section-${section}`);
}

// The section settles at its scroll offset (under `EditorBar` on a phone),
// or lower when the page is too short to scroll it that far.
async function expectAtTop(page: Page, section: string) {
	const at = page.locator(`#editor-section-${section}`);
	// The page's `scroll-padding-top` (the bar) plus the section's own margin.
	const margin = await at.evaluate(
		(el) =>
			parseFloat(getComputedStyle(el).scrollMarginTop) +
			(parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0)
	);
	await expect
		.poll(() =>
			at.evaluate((el, margin) => {
				const { top } = el.getBoundingClientRect();
				const left = document.documentElement.scrollHeight - innerHeight - scrollY;
				if (top < margin - 4) return `${margin - top}px too high`;
				// Lower than its offset only with the page scrolled as far as it goes.
				return top > margin + 4 && left > 2 ? `${top - margin}px too low` : 'at the top';
			}, margin)
		)
		.toBe('at the top');
}

test(
	'opens at the ingredients section with its first field focused',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await openSparse(page, 'ingredients');
		await expect(page.getByRole('textbox', { name: 'Amount' }).first()).toBeFocused();
		await expectAtTop(page, 'ingredients');
	}
);

test(
	'opens at the steps section with its first field focused',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await openSparse(page, 'steps');
		await expect(page.getByRole('textbox', { name: 'Step 1' })).toBeFocused();
		await expectAtTop(page, 'steps');
	}
);

// The Default tile's hint is longest here: were it to grow after the jump,
// the page would end lower than it was scrolled.
test(
	'opens at the steps section while only authors edit',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.route('**/api/v1/settings', async (route) => {
			const response = await route.fetch();
			const settings = await response.json();
			await route.fulfill({ response, json: { ...settings, recipesLockedByDefault: true } });
		});
		await openSparse(page, 'steps');
		await expect(page.getByRole('textbox', { name: 'Step 1' })).toBeFocused();
		await expect(
			page.getByText('Follows the general setting: right now only you and admins may edit.', {
				exact: true
			})
		).toBeVisible();
		await expectAtTop(page, 'steps');
	}
);

test('opens at the images section with its dropzone focused', async ({ page }) => {
	await openSparse(page, 'images');
	await expect(page.getByLabel('Choose photos', { exact: true })).toBeFocused();
	await expectAtTop(page, 'images');
});
