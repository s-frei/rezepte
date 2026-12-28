import type { Locator } from '@playwright/test';
import { expect, SIGNED_OUT, stubOidc, test, visit } from './helpers';

// CI's Dex adds a button to the login page; the measures below are of the page without it.
test.beforeEach(({ page }) => stubOidc(page));

// A broken image still has a box, so each check also asks whether it decoded.
async function loaded(img: Locator): Promise<boolean> {
	return img.evaluate(
		(el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0
	);
}

// The mascot in the kitchen painting: from the ribbon to the waving hand, as
// fractions of the painting's width and height.
const FIGURE = { left: 0.218, right: 0.538, top: 0.112, bottom: 0.845 };

test.describe('signed out', () => {
	test.use({ storageState: SIGNED_OUT });

	test(
		'the login page shows the wordmark, named Rezepte, over the kitchen scene',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			await page.goto('/login');
			await expect(page.getByRole('img', { name: 'Rezepte', exact: true })).toBeVisible();
			const scene = page.locator('[data-auth-plate] img');
			await expect(scene).toBeVisible();
			await expect(scene).toHaveAttribute('src', /rezepte-kitchen/);
			await expect.poll(() => loaded(scene)).toBe(true);
		}
	);

	test(
		'the plate shows the mascot whole, 8px clear of every edge',
		{ tag: '@mobile-only' },
		async ({ page }) => {
			await page.goto('/login');
			const scene = page.locator('[data-auth-plate] img');
			for (const size of [
				{ width: 360, height: 780 },
				{ width: 320, height: 568 },
				{ width: 1000, height: 800 },
				{ width: 1023, height: 800 }
			]) {
				await page.setViewportSize(size);
				await expect(scene).toBeVisible();
				await expect.poll(() => loaded(scene)).toBe(true);
				// Around the figure: how far the plate reaches past it on each side.
				const clear = async () => {
					const img = (await scene.boundingBox())!;
					const view = (await page.locator('[data-auth-view]').boundingBox())!;
					return Math.min(
						img.x + img.width * FIGURE.left - view.x,
						view.x + view.width - (img.x + img.width * FIGURE.right),
						img.y + img.height * FIGURE.top - view.y,
						view.y + view.height - (img.y + img.height * FIGURE.bottom)
					);
				};
				await expect.poll(clear, `at ${size.width}x${size.height}`).toBeGreaterThanOrEqual(8);
			}
		}
	);

	// Under the sheet the painting goes on to the plate's foot, so the sheet lies
	// over it, and the mascot stands 8px clear of the plate and of the sheet's top.
	test(
		'the sheet lies over the painting, the mascot clear of it',
		{ tag: '@mobile-only' },
		async ({ page }) => {
			await page.goto('/login');
			await page.locator('[data-auth-cover]').getByRole('button', { name: 'Sign in' }).click();
			const sheet = page.getByRole('dialog', { name: 'Sign in' });
			await expect(sheet).toBeVisible();
			const scene = page.locator('[data-auth-plate] img');
			for (const size of [
				{ width: 360, height: 780 },
				{ width: 390, height: 844 },
				{ width: 412, height: 915 },
				{ width: 1000, height: 800 }
			]) {
				await page.setViewportSize(size);
				await expect(scene).toBeVisible();
				await expect.poll(() => loaded(scene)).toBe(true);
				const measure = async () => {
					const img = (await scene.boundingBox())!;
					const plate = (await page.locator('[data-auth-plate]').boundingBox())!;
					const top = (await sheet.boundingBox())!.y;
					const foot = plate.y + plate.height;
					return {
						sheetOver: top < foot,
						toTheFoot: Math.abs(img.y + img.height - foot) < 0.5,
						clear:
							Math.min(
								img.x + img.width * FIGURE.left - plate.x,
								plate.x + plate.width - (img.x + img.width * FIGURE.right),
								img.y + img.height * FIGURE.top - plate.y,
								top - (img.y + img.height * FIGURE.bottom)
							) >= 8
					};
				};
				await expect
					.poll(measure, `at ${size.width}x${size.height}`)
					.toEqual({ sheetOver: true, toTheFoot: true, clear: true });
			}
		}
	);
});

test(
	'the top bar links home with the mascot and the wordmark',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await visit(page, '/');
		const home = page.getByRole('banner').getByRole('link', { name: 'Rezepte', exact: true });
		await expect(home).toBeVisible();
		const logo = home.locator('img');
		await expect(logo).toHaveAttribute('src', /rezepte-mascot/);
		// The link names the logo, so the picture itself stays silent.
		await expect(logo).toHaveAttribute('alt', '');
		await expect.poll(() => loaded(logo)).toBe(true);
		await expect(home.locator('span[aria-hidden="true"]')).toHaveCSS('mask-image', /url\(/);
	}
);
