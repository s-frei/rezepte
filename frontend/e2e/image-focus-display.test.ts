import type { Page } from '@playwright/test';
import {
	createRecipe,
	expect,
	loadFixture,
	personalPlanId,
	search,
	test,
	tinyPng,
	uniqueToken,
	uploadImage
} from './helpers';

/** The visible picture of image `id`, wherever the page shows it. */
const photo = (page: Page, id: string) => page.locator(`img[src*="/${id}/"]:visible`).first();

/** The `object-position` of the visible picture of image `id`. */
const position = (page: Page, id: string) =>
	photo(page, id).evaluate((el) => getComputedStyle(el).objectPosition);

/** The crop is pushed to the photo's bottom edge: the focus at y 0.9 of a tall photo. */
async function expectBottomCrop(page: Page, id: string) {
	const img = photo(page, id);
	await img.waitFor();
	await expect
		.poll(() => img.evaluate((el) => getComputedStyle(el).objectPosition))
		.toMatch(/^50% 100%$/);
}

/**
 * The overview card zooms its photo to lift the dish above the title
 * (`liftPhoto`, 1.5x at most): the focus at `y` lies inside the photo's
 * box rather than at a fixed `object-position`.
 */
async function expectFocusInCard(page: Page, id: string, y: number) {
	const img = photo(page, id);
	await img.waitFor();
	await expect
		.poll(() =>
			img.evaluate((el: HTMLImageElement, fy) => {
				const style = getComputedStyle(el);
				const [w, h] = [parseFloat(style.width), parseFloat(style.height)];
				const ratio = el.naturalWidth / el.naturalHeight;
				const ph = ratio > w / h ? h : w / ratio;
				const top = parseFloat(style.objectPosition.split(' ')[1]);
				const scale = parseFloat(el.style.transform.replace('scale(', '')) || 1;
				const origin = parseFloat(style.transformOrigin.split(' ')[1]);
				const at = origin + scale * (top + fy * ph - origin);
				return at > 0 && at < el.parentElement!.offsetHeight;
			}, y)
		)
		.toBe(true);
}

/** A recipe whose one tall photo has its focus near the bottom. */
async function tallRecipe(page: Page, height = 160) {
	const title = `Tall ${uniqueToken()}`;
	const recipe = await createRecipe(page, { ...loadFixture(0), title });
	const image = await uploadImage(page, recipe.id, tinyPng([90, 140, 60], 90, height));
	const focused = await page.request.patch(`/api/v1/recipes/${recipe.id}/images/${image.id}`, {
		data: { focus: { x: 0.5, y: 0.9 } }
	});
	expect(focused.ok(), await focused.text()).toBe(true);
	return { recipe, image: image.id };
}

// The recipe page: the desktop cover at 1280, the phone carousel at 360.
for (const width of [1280, 360]) {
	test(
		`the overview card keeps the focus in view, ${width} px wide`,
		{ tag: '@desktop-only' },
		async ({ page }) => {
			// So tall that the middle, which a card without a focus shows, ends above it.
			const { recipe, image } = await tallRecipe(page, 480);
			await page.setViewportSize({ width, height: 800 });
			await page.goto('/');
			await search(page, recipe.title);
			await expectFocusInCard(page, image, 0.9);
		}
	);

	test(
		`the recipe page keeps the focus in view, ${width} px wide`,
		{ tag: '@desktop-only' },
		async ({ page }) => {
			const { recipe, image } = await tallRecipe(page);
			await page.setViewportSize({ width, height: 800 });
			await page.goto(`/recipes/${recipe.slug}`);
			await expectBottomCrop(page, image);
		}
	);
}

test('the plan keeps the focus in view', { tag: '@desktop-only' }, async ({ page }) => {
	// The plan's today is the page's: pinned, and the entry's day built from it.
	const now = new Date();
	await page.clock.setFixedTime(now);
	// The own plan: a person of the test's own.
	const { recipe, image } = await tallRecipe(page);
	const planId = await personalPlanId(page);
	// The page runs in UTC (the config's timezoneId).
	const planned = await page.request.post(`/api/v1/meal-plans/${planId}/entries`, {
		data: { day: now.toISOString().slice(0, 10), recipeId: recipe.id }
	});
	expect(planned.ok(), await planned.text()).toBe(true);
	await page.goto(`/plans/${planId}`);
	await expectBottomCrop(page, image);
});

test(
	'the "Add to plan" dialog keeps the focus in view',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const { recipe, image } = await tallRecipe(page);
		await page.goto(`/recipes/${recipe.slug}`);
		await page.getByRole('button', { name: 'Add to plan', exact: true }).first().click();
		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible();
		await expect
			.poll(() =>
				dialog
					.locator(`img[src*="/${image}/detail"]`)
					.first()
					.evaluate((el) => getComputedStyle(el).objectPosition)
			)
			.toMatch(/^50% 100%$/);
	}
);

test('the shopping list keeps the focus in view', { tag: '@desktop-only' }, async ({ page }) => {
	const { recipe, image } = await tallRecipe(page);
	const list = await page.request.post('/api/v1/shopping-lists', { data: { name: recipe.title } });
	expect(list.ok(), await list.text()).toBe(true);
	const listId = ((await list.json()) as { id: string }).id;
	const added = await page.request.post(`/api/v1/shopping-lists/${listId}/recipes`, {
		data: { recipeId: recipe.id, servings: 2, ingredients: [{ group: 0, index: 0 }] }
	});
	expect(added.ok(), await added.text()).toBe(true);
	await page.goto(`/lists/${listId}`);
	await expectBottomCrop(page, image);
});

test(
	'each photo keeps its own focus, not the cover focus',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const recipe = await createRecipe(page, { ...loadFixture(0), title: `Two ${uniqueToken()}` });
		const cover = await uploadImage(page, recipe.id, tinyPng([200, 120, 40], 90, 160));
		const second = await uploadImage(page, recipe.id, tinyPng([40, 120, 200], 90, 160));
		const focused = await page.request.patch(`/api/v1/recipes/${recipe.id}/images/${second.id}`, {
			data: { focus: { x: 0.5, y: 0.9 } }
		});
		expect(focused.ok(), await focused.text()).toBe(true);

		// Desktop: the cover and its thumbnail stay centered, the second thumbnail follows its point.
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.goto(`/recipes/${recipe.slug}`);
		await photo(page, second.id).waitFor();
		await expect.poll(() => position(page, second.id)).toBe('50% 100%');
		await expect.poll(() => position(page, cover.id)).toBe('50% 50%');

		// Phone: the carousel's second photo, off screen until swiped to, has its own point too.
		await page.setViewportSize({ width: 360, height: 800 });
		await page.goto(`/recipes/${recipe.slug}`);
		await photo(page, second.id).waitFor();
		await expect.poll(() => position(page, second.id)).toBe('50% 100%');
		await expect.poll(() => position(page, cover.id)).toBe('50% 50%');
	}
);
