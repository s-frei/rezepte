import type { Locator } from '@playwright/test';
import {
	createCollection,
	createRecipe,
	expect,
	loadFixture,
	setCollectionPicture,
	test,
	uniqueToken
} from './helpers';

/** How far a finger may land from the control's middle and still hit it, both ways. */
async function reach(control: Locator) {
	await expect(control).toBeVisible();
	await control.evaluate((el) => el.scrollIntoView({ block: 'center' }));
	return control.evaluate((el) => {
		const box = el.getBoundingClientRect();
		const hits = (x: number, y: number) => {
			const at = document.elementFromPoint(x, y);
			return at !== null && el.contains(at);
		};
		const span = (dx: number, dy: number) => {
			let [from, to] = [0, 0];
			const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
			while (from < 60 && hits(x - dx * (from + 0.5), y - dy * (from + 0.5))) from += 0.5;
			while (to < 60 && hits(x + dx * (to + 0.5), y + dy * (to + 0.5))) to += 0.5;
			return from + to;
		};
		return Math.min(span(1, 0), span(0, 1));
	});
}

// The export list on Settings → Import & export is an admin's.
test.use({ account: 'admin' });

test('small controls take a finger within 44px', { tag: '@mobile-only' }, async ({ page }) => {
	const token = uniqueToken();
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Tap ${token}` });
	const own = await createCollection(page, { title: `Tap ${token}`, recipeIds: [recipe.id] });
	await setCollectionPicture(page, own.id);

	// Half a pixel at either end is lost to the steps.
	await page.goto(`/recipes/${recipe.slug}`);
	expect(await reach(page.getByRole('link', { name: `In ${own.title}` }))).toBeGreaterThan(42.9);

	await page.goto(`/collections/${own.slug}/edit`);
	const menu = page.locator('#collection-section-picture button[aria-haspopup="menu"]');
	expect(await reach(menu)).toBeGreaterThan(42.9);

	await page.goto('/settings/transfer');
	const tick = page.getByRole('checkbox', { name: `Tap ${token}` }).first();
	await expect(tick).toBeVisible();
	// Its row is a label, which takes the taps this square does not.
	const { width, height } = await tick.evaluate((el) => {
		const { content, width, height } = getComputedStyle(el, '::after');
		return content === 'none'
			? { width: 0, height: 0 }
			: { width: parseFloat(width), height: parseFloat(height) };
	});
	expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
});
