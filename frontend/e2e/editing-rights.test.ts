import type { Page } from '@playwright/test';
import type { Recipe } from '../src/lib/api/recipes';
import {
	type Caller,
	createRecipe,
	createUser,
	expect,
	holdToasts,
	loadFixture,
	openRecipeMenu,
	patchSettings,
	signInAs,
	test,
	uniqueToken
} from './helpers';

// The editing lock is instance-wide and the suite shares one instance, so
// only the desktop project runs this file, one test after the other: were
// both projects to flip it, one project's reset would open the instance in
// the middle of the other's test. The menu checked below is the same
// component on both viewports.
test.describe.configure({ mode: 'serial' });

/** Anna with a recipe of hers, and Ben, who only reads it, on a locked instance. */
async function lockedRecipe(
	page: Page,
	owner: Caller,
	editPolicy: Recipe['editPolicy'] = 'default'
) {
	const token = uniqueToken();
	const anna = `anna${token}`.slice(0, 20);
	const ben = `ben${token}`.slice(0, 20);
	await createUser(owner, { username: anna });
	await createUser(owner, { username: ben });
	await patchSettings(owner, { recipesLockedByDefault: true });
	await signInAs(page, anna);
	const recipe = await createRecipe(page, {
		...loadFixture(0),
		title: `Anna's bread ${token}`,
		editPolicy
	});
	return { anna, ben, recipe };
}

test.describe('the instance-wide lock', { tag: '@desktop-only' }, () => {
	// Each test starts from an open instance and opens it again whatever happened.
	const reset = (owner: Caller) => patchSettings(owner, { recipesLockedByDefault: false });
	test.beforeEach(async ({ page, owner }) => {
		await holdToasts(page);
		await reset(owner);
	});
	test.afterEach(({ owner }) => reset(owner));

	test.describe('the owner', () => {
		test.use({ account: 'owner' });

		test('the owner locks the recipes where the people are managed', async ({ page }) => {
			await page.goto('/settings/users');
			const lock = page.getByRole('switch', { name: 'Only authors and admins edit recipes' });
			await expect(lock).not.toBeChecked();
			await lock.click();
			await expect(
				page.getByText('Recipes are now locked to their authors', { exact: true })
			).toBeVisible();
			await expect(lock).toBeChecked();
		});
	});

	test('it hides editing and deleting from other members', async ({ page, owner }) => {
		const { anna, ben, recipe } = await lockedRecipe(page, owner);
		// Ben reads the recipe but may neither edit nor delete it, and the
		// colophon says who can.
		await signInAs(page, ben);
		await page.goto(`/recipes/${recipe.slug}`);
		await expect(page.getByText(`Only ${anna} and admins can edit this recipe.`)).toBeVisible();
		await openRecipeMenu(page);
		await expect(page.getByRole('menuitem', { name: 'Copy link' })).toBeVisible();
		await expect(page.getByRole('menuitem', { name: 'Edit' })).toHaveCount(0);
		await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);

		// A bookmarked editor sends him back to the recipe.
		await page.goto(`/recipes/${recipe.slug}/edit`);
		await expect(page).toHaveURL(`/recipes/${recipe.slug}`);
	});

	test('the author opens a locked recipe to everyone in the editor', async ({ page, owner }) => {
		const { recipe } = await lockedRecipe(page, owner);
		await page.goto(`/recipes/${recipe.slug}`);
		await expect(
			page.getByText('Only you and admins can edit this recipe.', { exact: true })
		).toBeVisible();
		await page.goto(`/recipes/${recipe.slug}/edit`);
		const everyone = page.getByRole('radio', { name: 'Everyone' });
		await everyone.click();
		await expect(everyone).toHaveAccessibleDescription(
			'Everyone may edit. Only you and admins can delete.'
		);
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page).toHaveURL(`/recipes/${recipe.slug}`);
		await expect(page.getByRole('heading', { level: 1, name: recipe.title })).toBeVisible();
		await expect(page.getByText(/^Only .+ and admins can edit this recipe\.$/)).toHaveCount(0);
		const stored = (await (
			await page.request.get(`/api/v1/recipes/${recipe.id}`)
		).json()) as Recipe;
		expect(stored.editPolicy).toBe('open');
	});

	test('others may edit a recipe opened to everyone, never delete it', async ({ page, owner }) => {
		const { anna, ben, recipe } = await lockedRecipe(page, owner, 'open');
		await signInAs(page, ben);
		await page.goto(`/recipes/${recipe.slug}`);
		await expect(page.getByRole('heading', { level: 1, name: recipe.title })).toBeVisible();
		await expect(page.getByText(/^Only .+ and admins can edit this recipe\.$/)).toHaveCount(0);
		await openRecipeMenu(page);
		await expect(page.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
		await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);
		await page.getByRole('menuitem', { name: 'Edit' }).click();
		await expect(page).toHaveURL(`/recipes/${recipe.slug}/edit`);
		// He is not the author, so he reads who opened it instead of a control.
		await expect(page.getByText(`${anna} has opened this recipe to everyone.`)).toBeVisible();
		await expect(page.getByRole('radio', { name: 'Everyone' })).toHaveCount(0);
	});
});
