import type { Page, TestInfo } from '@playwright/test';
import {
	type Caller,
	createRecipe,
	createUser,
	expect,
	isPhone,
	loadFixture,
	signInAs,
	test,
	uniqueToken
} from './helpers';

// A recipe with only a title, seen by each viewer: who gets the way into the
// editor, who gets a neutral line, who gets the star and the Tasty button.
// The signed-out public link lives in public-shares.test.ts: it flips an
// instance-wide switch.

const sparse = (title: string, editPolicy?: 'open' | 'locked') => ({
	...loadFixture(0),
	title,
	ingredientGroups: [{ name: null, ingredients: [] }],
	steps: [],
	...(editPolicy && { editPolicy })
});

const basket = (page: Page) => page.locator('main [data-empty-list="basket"]');
const note = (page: Page) => page.locator('main [data-empty-list="note"]');
const cover = (page: Page) => page.locator('[data-cover]:visible');
const addPhoto = (page: Page) =>
	page.getByRole('link', { name: 'Add a photo', exact: true }).locator('visible=true');
const tasty = (page: Page) => page.locator('main [data-byline] [data-byline-tasty]');
const copy = (page: Page) => page.getByRole('button', { name: 'Copy', exact: true });
const cook = (page: Page) => page.getByRole('link', { name: /^(Start cook|Cook) mode$/ });
const shop = (page: Page) =>
	page.getByRole('button', { name: 'Add to shopping list', exact: true });
const servings = (page: Page) => page.locator('[aria-label="Servings"]');

/** The star: in the cover's bar on a phone, at the title's end on a desktop. */
function star(page: Page, testInfo: TestInfo) {
	const scope = isPhone(testInfo) ? page.locator('[data-covers-top]') : page.locator('main');
	return scope.getByRole('button', { name: 'Favorite', exact: true }).first();
}

/** Hands the page to another member, who did not write the recipe. */
const anotherMember = async (page: Page, owner: Caller) =>
	signInAs(page, (await createUser(owner)).username);

/** Both cards with their drawings, titles, hints and the way into the editor. */
async function expectEditorView(page: Page, slug: string) {
	await expect(basket(page).getByRole('heading', { name: 'No ingredients yet' })).toBeVisible();
	await expect(basket(page).getByText('List what goes into it.')).toBeVisible();
	await expect(basket(page).getByRole('link', { name: 'Add ingredients' })).toHaveAttribute(
		'href',
		`/recipes/${slug}/edit#editor-section-ingredients`
	);
	await expect(note(page).getByRole('heading', { name: 'No method yet' })).toBeVisible();
	await expect(note(page).getByRole('link', { name: 'Add steps' })).toHaveAttribute(
		'href',
		`/recipes/${slug}/edit#editor-section-steps`
	);
	await expect(cover(page)).toBeVisible();
	await expect(addPhoto(page)).toHaveAttribute(
		'href',
		`/recipes/${slug}/edit#editor-section-images`
	);
}

async function expectBare(page: Page) {
	await expect(servings(page)).toHaveCount(0);
	await expect(copy(page)).toHaveCount(0);
	await expect(shop(page)).toHaveCount(0);
	await expect(cook(page)).toHaveCount(0);
}

test.describe('own recipe', () => {
	test('both cards, the photo link, no kitchen controls, a lone byline', async ({
		page,
		me
	}, testInfo) => {
		const recipe = await createRecipe(page, sparse('Own'));
		await page.goto(`/recipes/${recipe.slug}`);
		await expectEditorView(page, recipe.slug);
		await expectBare(page);
		await expect(page.locator('main [data-byline] [data-name]')).toHaveText(`by ${me.username}`);
		await expect(tasty(page)).toHaveCount(0);
		await expect(star(page, testInfo)).toBeVisible();
	});

	test(
		'"Add steps" opens the editor on the first step',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			const recipe = await createRecipe(page, sparse('Steps'));
			await page.goto(`/recipes/${recipe.slug}`);
			await note(page).getByRole('link', { name: 'Add steps' }).click();
			await expect(page).toHaveURL(/\/edit#editor-section-steps$/);
			await expect(page.getByRole('textbox', { name: 'Step 1' })).toBeFocused();
		}
	);

	test('saves a recipe with only a title', { tag: '@desktop-only' }, async ({ page }) => {
		await page.goto('/recipes/new');
		const title = `Bare ${uniqueToken()}`;
		await page.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page).toHaveURL(/\/recipes\/(?!new)[^/]+$/);
		await expect(
			page.getByRole('heading', { name: 'No ingredients yet', exact: true })
		).toBeVisible();
		await expect(page.getByRole('link', { name: 'Add ingredients', exact: true })).toBeVisible();
	});
});

test.describe('another editor', () => {
	test('the same ways in, and the Tasty button', async ({ page, owner }, testInfo) => {
		const recipe = await createRecipe(page, sparse('Open', 'open'));
		await anotherMember(page, owner);
		await page.goto(`/recipes/${recipe.slug}`);
		await expectEditorView(page, recipe.slug);
		await expectBare(page);
		await expect(tasty(page)).toBeVisible();
		await expect(star(page, testInfo)).toBeVisible();
	});
});

test.describe('a reader', () => {
	test('a drawing and a line per card, nothing to click', async ({ page, owner }, testInfo) => {
		const recipe = await createRecipe(page, sparse('Locked', 'locked'));
		await anotherMember(page, owner);
		await page.goto(`/recipes/${recipe.slug}`);
		await expect(basket(page).getByText('The ingredients haven’t been added yet.')).toBeVisible();
		await expect(note(page).getByText('The method hasn’t been written down yet.')).toBeVisible();
		await expect(basket(page).locator('svg')).toBeVisible();
		await expect(note(page).locator('svg')).toBeVisible();
		await expect(page.locator('main [data-empty-list] a')).toHaveCount(0);
		await expect(
			page.getByRole('heading', { name: 'No ingredients yet', exact: true })
		).toHaveCount(0);
		await expect(cover(page)).toBeVisible();
		await expect(page.getByRole('link', { name: 'Add a photo', exact: true })).toHaveCount(0);
		await expectBare(page);
		await expect(tasty(page)).toBeVisible();
		await expect(star(page, testInfo)).toBeVisible();
	});
});
