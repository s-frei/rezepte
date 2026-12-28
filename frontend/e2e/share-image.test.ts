import { readFile } from 'node:fs/promises';
import type { Download, Locator, Page, TestInfo } from '@playwright/test';
import {
	addDiaryEntry,
	createRecipe,
	DRAW,
	expect,
	focusInside,
	frames,
	isPhone,
	loadFixture,
	noShareSheet,
	openLinkTab,
	openRecipeMenu,
	test,
	tinyPng,
	uniqueToken,
	uploadImage
} from './helpers';
import { create, createDough, createTart, line } from './linked-helpers';
import { MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE } from '../src/lib/recipe/share-image';

// The browsers under test may or may not offer a share sheet for files, and
// a headless one cannot show it. Each test pins the behavior it needs:
// `noShareSheet` takes the share sheet away, so the phone's primary turns into
// what the browser can do instead (Copy image, Copy link) and Save is the download.

/**
 * Hands the page a blank picture in place of the card's drawing, for every test
 * that is not about the pixels: the app runs its whole path to a PNG, only the
 * browser paints one pixel instead of the card. A Linux WebKit paints on the CPU, and
 * a card took it up to ten seconds in which the page answered nothing.
 */
async function blankDrawing(page: Page) {
	await page.addInitScript(() => {
		const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
		Object.defineProperty(HTMLImageElement.prototype, 'src', {
			...src,
			set(value: string) {
				// The library hands its copy of the card to an <img> as an SVG.
				const drawing = value.startsWith('data:image/svg+xml');
				if (drawing) (window as unknown as { drawing: string }).drawing = decodeURIComponent(value);
				src.set!.call(
					this,
					drawing
						? 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'
						: value
				);
			}
		});
	});
}

/** A recipe of one line and one step: enough for every test not about a long one. */
const small = {
	...loadFixture(0),
	ingredientGroups: [{ name: null, ingredients: [line('Salt', 1)] }],
	steps: [{ text: 'Stir it.', references: [], times: [] }]
};

/** Opens the pass-on sheet the way each viewport offers it first. */
async function openSheet(page: Page, testInfo: TestInfo): Promise<Locator> {
	await page
		.getByRole('button', { name: isPhone(testInfo) ? 'Share' : 'Pass on', exact: true })
		.click();
	const sheet = page.getByRole('dialog', { name: 'Pass on recipe' });
	await expect(sheet).toBeVisible();
	return sheet;
}

/** Opens the sheet on its Image tab, the first one, once the image is drawn. */
async function openPassOn(page: Page, testInfo: TestInfo): Promise<Locator> {
	const sheet = await openSheet(page, testInfo);
	await expect(sheet.getByRole('img', { name: /^Recipe image:/ })).toBeVisible({ timeout: DRAW });
	return sheet;
}

async function pngSize(download: Download): Promise<{ width: number; height: number }> {
	const bytes = await readFile(await download.path());
	expect(bytes.subarray(1, 4).toString('ascii')).toBe('PNG');
	return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

async function saveCard(page: Page, sheet: Locator): Promise<Download> {
	const downloading = page.waitForEvent('download');
	await sheet.getByRole('button', { name: 'Save image', exact: true }).click();
	return downloading;
}

test('passes a recipe on as a card PNG', { tag: '@webkit-phone' }, async ({ page }, testInfo) => {
	await noShareSheet(page);
	const recipe = await createRecipe(page, { ...small, title: `Card ${uniqueToken()}` });
	await uploadImage(page, recipe.id, tinyPng([60, 140, 70], 320, 240));
	await page.goto(`/recipes/${recipe.slug}`);

	const sheet = await openPassOn(page, testInfo);
	const download = await saveCard(page, sheet);
	expect(download.suggestedFilename()).toBe(`${recipe.slug}.png`);
	const { width, height } = await pngSize(download);
	expect(width).toBeGreaterThanOrEqual(420);
	expect(width).toBeLessThanOrEqual(1260);
	expect(height).toBeGreaterThan(width);
	expect(width * height).toBeLessThanOrEqual(16_000_000);
});

test(
	'renders a card without a photo, at the chosen servings',
	{ tag: '@webkit-phone' },
	async ({ page }, testInfo) => {
		await noShareSheet(page);
		await blankDrawing(page);
		const recipe = await createRecipe(page, { ...small, title: `Plain ${uniqueToken()}` });
		await addDiaryEntry(page, recipe.id, 'Only for the members.');
		const chosen = recipe.servings + 1;
		// The stepper persists its choice per recipe; the card reads it on opening.
		await page.addInitScript(
			([id, servings]) => localStorage.setItem(`rezepte-servings:${id}`, String(servings)),
			[recipe.id, chosen] as const
		);
		await page.goto(`/recipes/${recipe.slug}`);

		await openPassOn(page, testInfo);
		const card = page.locator('[data-testid="share-card"]');
		await expect(card.getByText(`${chosen} servings`)).toHaveCount(1);
		await expect(card.locator('img[src*="/images/"]')).toHaveCount(0);
		// The comments stay among the members.
		await expect(card.getByText('Only for the members.')).toHaveCount(0);
	}
);

test(
	'the image of the tart holds the dough’s ingredients and steps',
	{ tag: '@webkit-phone' },
	async ({ page }, testInfo) => {
		await noShareSheet(page);
		await blankDrawing(page);
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);
		await page.goto(`/recipes/${tart.slug}`);
		const sheet = await openPassOn(page, testInfo);
		// The phone sheet shows the card, not the facts: the dough's count too.
		if (!isPhone(testInfo)) await expect(sheet).toContainText(/Ingredients\s*3\s*Steps\s*4/);

		const card = page.locator('[data-testid="share-card"]');
		const doughLine = card.locator('li', { hasText: dough.title }).first();
		// 500 g of flour for 3 servings: a third of it.
		await expect(doughLine.locator('li', { hasText: 'Flour' })).toContainText('167 g');
		await expect(doughLine).toContainText('1 of 3 servings');
		const step = card.locator('ol > li', { hasText: 'Roll out the Dough' });
		await expect(step.locator('ol > li')).toHaveCount(2);
		await expect(step.locator('ol > li').first()).toContainText(/Knead the Flour\s*\(167 g\)/);
		// A picture has nothing to press.
		await expect(card.locator('a, button')).toHaveCount(0);
	}
);

// What a drawing costs, by count. Copied with the page's custom properties
// and a style attribute on every node, a recipe that links twenty froze
// Safari for half a minute.
test(
	'the drawing holds each style once and none of the page’s custom properties',
	{ tag: '@webkit-phone' },
	async ({ page }, testInfo) => {
		await noShareSheet(page);
		await blankDrawing(page);
		const token = uniqueToken();
		const tart = await createTart(page, token, await createDough(page, token));
		await page.goto(`/recipes/${tart.slug}`);
		await openPassOn(page, testInfo);

		const drawing = await page.evaluate(() => (window as unknown as { drawing: string }).drawing);
		expect(drawing.match(/ style="/g) ?? []).toHaveLength(0);
		expect(drawing).not.toMatch(/[{;]\s*--[\w-]+\s*:/);
		const styles = Array.from(drawing.matchAll(/\.s\d+\{([^}]*)\}/g), ([, css]) => css);
		expect(styles.length).toBeGreaterThan(0);
		expect(new Set(styles).size).toBe(styles.length);
	}
);

// Not in WebKit: on a CI core its Linux build draws a card this tall for longer than a test may take.
test('a card with three linked recipes stays under the canvas limits', async ({
	page
}, testInfo) => {
	await noShareSheet(page);
	const token = uniqueToken();
	const parts = [];
	for (const name of ['Dough', 'Sauce', 'Spice']) {
		parts.push(
			await create(page, {
				title: `${name} ${token}`,
				ingredientGroups: [
					{
						name: null,
						ingredients: Array.from({ length: 12 }, (_, i) => line(`Item ${i}`, i + 1))
					}
				],
				steps: Array.from({ length: 12 }, (_, i) => ({
					text: `Step ${i + 1}. ${'Stir it well and wait until it thickens. '.repeat(4)}`,
					references: [],
					times: []
				}))
			})
		);
	}
	const host = await create(page, {
		title: `Feast ${token}`,
		ingredientGroups: [
			{
				name: null,
				ingredients: parts.map((r) =>
					line(r.title, 1, { linkedRecipeId: r.id, linkedAs: 'recipes' })
				)
			}
		]
	});
	await page.goto(`/recipes/${host.slug}`);
	const sheet = await openPassOn(page, testInfo);
	// The feast has no steps of its own; what it links is drawn all the same.
	await expect(page.locator('[data-testid="share-card"] ol > li')).toHaveCount(36);
	const { width, height } = await pngSize(await saveCard(page, sheet));
	expect(width).toBeGreaterThanOrEqual(420);
	expect(height).toBeGreaterThan(5000);
	expect(height).toBeLessThanOrEqual(MAX_CANVAS_SIDE);
	expect(width * height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
});

/** What a sparse recipe's card leaves out. It is `aria-hidden` (an offscreen drawing), so not by role. */
const cardParts = (page: Page) => {
	const card = page.locator('[data-testid="share-card"]');
	return {
		card,
		pills: card.locator('[data-facts]'),
		sections: card.locator('h2', { hasText: /^\s*(Ingredients|Method)\s*$/ }),
		servings: card.getByText(/\d\sservings/)
	};
};

test(
	'a full recipe’s card has its sections and servings',
	{ tag: '@webkit-phone' },
	async ({ page }, testInfo) => {
		await noShareSheet(page);
		await blankDrawing(page);
		const full = await createRecipe(page, {
			...small,
			title: `Full ${uniqueToken()}`
		});
		await page.goto(`/recipes/${full.slug}`);
		await openSheet(page, testInfo);
		const { sections, servings, pills } = cardParts(page);
		await expect(sections).toHaveCount(2);
		await expect(servings).toHaveCount(1);
		await expect(pills.first()).toContainText(/\d\sservings/);
	}
);

// The card leaves out what the page leaves out: no empty sections, no servings.
test(
	'a sparse recipe’s card has no empty sections',
	{ tag: '@webkit-phone' },
	async ({ page }, testInfo) => {
		await noShareSheet(page);
		await blankDrawing(page);
		const sparse = await createRecipe(page, {
			...small,
			title: `Sparse ${uniqueToken()}`,
			prepMinutes: null,
			cookMinutes: null,
			ingredientGroups: [{ name: null, ingredients: [] }],
			steps: []
		});
		await page.goto(`/recipes/${sparse.slug}`);
		const sheet = await openSheet(page, testInfo);
		const { card, sections, servings, pills } = cardParts(page);
		await expect(card.locator('h1')).toHaveText(sparse.title);
		await expect(sections).toHaveCount(0);
		await expect(servings).toHaveCount(0);
		// No servings and no times: no row at all, not an empty one keeping its margin.
		await expect(pills).toHaveCount(0);

		// The phone sheet shows the card, not the facts.
		if (!isPhone(testInfo)) {
			await test.step("a sparse recipe's facts leave out zero counts", async () => {
				await expect(sheet).toContainText(/Servings\s*\d/);
				await expect(sheet).not.toContainText(/Ingredients\s*0|Steps\s*0/);
			});
		}
	}
);

// The phone sheet is where "Share image" opens the share sheet.
test(
	'canceling the share sheet keeps it open',
	{ tag: ['@mobile-only', '@webkit-phone'] },
	async ({ page }, testInfo) => {
		await page.addInitScript(() => {
			Object.defineProperty(Navigator.prototype, 'canShare', { value: () => true });
			const w = window as unknown as { shares: number };
			w.shares = 0;
			Object.defineProperty(Navigator.prototype, 'share', {
				value: () => {
					w.shares++;
					return Promise.reject(new DOMException('canceled', 'AbortError'));
				}
			});
		});
		await blankDrawing(page);
		const recipe = await createRecipe(page, { ...small, title: `Abort ${uniqueToken()}` });
		await page.goto(`/recipes/${recipe.slug}`);

		const sheet = await openPassOn(page, testInfo);
		await expect(sheet.getByText('Press and hold the image to share it.')).toHaveCount(0);
		let downloaded = false;
		page.on('download', () => (downloaded = true));
		const share = sheet.getByRole('button', { name: 'Share image', exact: true });
		await share.click();
		// The share sheet was asked and canceled: the button is free again once
		// the cancel is handled, and with motion reduced a send closes the sheet
		// at once.
		await expect
			.poll(() => page.evaluate(() => (window as unknown as { shares: number }).shares))
			.toBe(1);
		await expect(share).toBeEnabled();
		await frames(page);
		await expect(sheet).toBeVisible();
		await expect(page.getByText('Image saved', { exact: true })).toHaveCount(0);
		expect(downloaded).toBe(false);
	}
);

test(
	'a refused share sheet saves the image instead',
	{ tag: ['@mobile-only', '@webkit-phone'] },
	async ({ page }, testInfo) => {
		await page.addInitScript(() => {
			Object.defineProperty(Navigator.prototype, 'canShare', { value: () => true });
			Object.defineProperty(Navigator.prototype, 'share', {
				value: () => Promise.reject(new DOMException('refused', 'NotAllowedError'))
			});
		});
		await blankDrawing(page);
		const recipe = await createRecipe(page, {
			...small,
			title: `Refused ${uniqueToken()}`
		});
		await page.goto(`/recipes/${recipe.slug}`);

		const sheet = await openPassOn(page, testInfo);
		const downloading = page.waitForEvent('download');
		await sheet.getByRole('button', { name: 'Share image', exact: true }).click();
		expect((await downloading).suggestedFilename()).toBe(`${recipe.slug}.png`);
		await expect(sheet).toBeHidden();
	}
);

test(
	'a second tap while the share sheet is up sends nothing more',
	{
		tag: ['@mobile-only', '@webkit-phone']
	},
	async ({ page }, testInfo) => {
		// The first share stays open, as the system sheet does; a second call
		// meanwhile is refused the way browsers refuse it.
		await page.addInitScript(() => {
			let pending = false;
			const w = window as unknown as { shares: number };
			w.shares = 0;
			Object.defineProperty(Navigator.prototype, 'canShare', { value: () => true });
			Object.defineProperty(Navigator.prototype, 'share', {
				value: () => {
					w.shares++;
					if (pending) return Promise.reject(new DOMException('busy', 'InvalidStateError'));
					pending = true;
					return new Promise(() => {});
				}
			});
		});
		await blankDrawing(page);
		const recipe = await createRecipe(page, { ...small, title: `Twice ${uniqueToken()}` });
		await page.goto(`/recipes/${recipe.slug}`);

		const sheet = await openPassOn(page, testInfo);
		let downloaded = false;
		page.on('download', () => (downloaded = true));
		const card = sheet.getByRole('button', { name: 'Share image', exact: true });
		await card.click();
		// The share sheet is up: the button holds still until it goes.
		await expect
			.poll(() => page.evaluate(() => (window as unknown as { shares: number }).shares))
			.toBe(1);
		await expect(card).toBeDisabled();
		// eslint-disable-next-line no-restricted-syntax -- a second tap while the first share is still pending
		await card.click({ force: true });
		await frames(page);
		// The one read of a negative check, after the handled signal.
		const shares = await page.evaluate(() => (window as unknown as { shares: number }).shares);
		expect(shares).toBe(1);
		expect(downloaded).toBe(false);
		await expect(sheet).toBeVisible();
	}
);

test('the menu offers passing on too', { tag: '@webkit-phone' }, async ({ page }) => {
	await noShareSheet(page);
	await blankDrawing(page);
	const recipe = await createRecipe(page, { ...small, title: `Menu ${uniqueToken()}` });
	await page.goto(`/recipes/${recipe.slug}`);
	await openRecipeMenu(page);
	await page.getByRole('menuitem', { name: 'Pass on' }).click();
	await expect(page.getByRole('dialog', { name: 'Pass on recipe' })).toBeVisible();
});

test(
	'falls back to the placeholder when the cover does not load',
	{ tag: '@webkit-phone' },
	async ({ page }, testInfo) => {
		await noShareSheet(page);
		await blankDrawing(page);
		const recipe = await createRecipe(page, { ...small, title: `Gone ${uniqueToken()}` });
		await uploadImage(page, recipe.id, tinyPng([140, 60, 70], 320, 240));
		await page.route('**/images/**/detail.jpg', (route) => route.fulfill({ status: 404 }));
		await page.goto(`/recipes/${recipe.slug}`);

		const refused = page.waitForResponse(
			(r) => r.status() === 404 && r.url().endsWith('/detail.jpg')
		);
		await openPassOn(page, testInfo);
		await refused;
		// The cover's place holds the placeholder tile, at the cover's height.
		const top = page.locator('[data-testid="share-card"] > div > :first-child');
		await expect.poll(() => top.evaluate((el) => el.tagName)).toBe('DIV');
		await expect(top).toHaveCSS('height', '290px');
		await expect(page.locator('[data-testid="share-card"] img[src*="/images/"]')).toHaveCount(0);
	}
);

// Plain http on a home network is not a secure context: browsers then offer
// neither the share sheet nor the clipboard API. `insecure` takes both away
// and records what the fallback copy put on the clipboard.
async function insecure(page: Page, { copyWorks = true } = {}) {
	await page.addInitScript((works) => {
		Object.defineProperty(Navigator.prototype, 'canShare', { value: undefined });
		Object.defineProperty(Navigator.prototype, 'share', { value: undefined });
		Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined });
		Document.prototype.execCommand = function (command: string) {
			if (command !== 'copy' || !works) return false;
			const field = document.activeElement as HTMLTextAreaElement | null;
			(window as unknown as { copied?: string }).copied = field?.value;
			return true;
		};
	}, copyWorks);
}

// The phone sheet turns Share link into Copy link.
test(
	'without https, Link still copies the link',
	{ tag: ['@mobile-only', '@webkit-phone'] },
	async ({ page }) => {
		await insecure(page);
		await blankDrawing(page);
		const recipe = await createRecipe(page, { ...small, title: `Http ${uniqueToken()}` });
		await page.goto(`/recipes/${recipe.slug}`);

		const sheet = await openLinkTab(page);
		await sheet.getByRole('button', { name: 'Copy link', exact: true }).click();
		await expect(page.getByText('Link copied', { exact: true })).toBeVisible();
		await expect
			.poll(() => page.evaluate(() => (window as unknown as { copied?: string }).copied))
			.toContain(`/recipes/${recipe.slug}`);
	}
);

// The hint is for phones.
test(
	'without https, the sheet says how to share the image',
	{
		tag: ['@mobile-only', '@webkit-phone']
	},
	async ({ page }, testInfo) => {
		await insecure(page);
		await blankDrawing(page);
		const recipe = await createRecipe(page, { ...small, title: `Hint ${uniqueToken()}` });
		await page.goto(`/recipes/${recipe.slug}`);

		const sheet = await openPassOn(page, testInfo);
		await expect(sheet.getByText('Press and hold the image to share it.')).toBeVisible();
	}
);

// A mouse, not a finger.
test(
	'a narrow desktop window gets no press-and-hold hint',
	{
		tag: '@desktop-only'
	},
	async ({ page }) => {
		await insecure(page);
		await page.setViewportSize({ width: 360, height: 780 });
		await blankDrawing(page);
		const recipe = await createRecipe(page, { ...small, title: `Mouse ${uniqueToken()}` });
		await page.goto(`/recipes/${recipe.slug}`);

		// The narrow window gets the phone's sheet.
		const sheet = await openPassOn(page, { project: { use: { isMobile: true } } } as TestInfo);
		await expect(sheet.getByText('Press and hold the image to share it.')).toHaveCount(0);
		await expect(sheet.getByRole('button', { name: 'Save image', exact: true })).toBeVisible();
	}
);

// The phone sheet turns Share link into Copy link.
test(
	'when nothing can copy, the text is shown instead',
	{ tag: ['@mobile-only', '@webkit-phone'] },
	async ({ page }) => {
		await insecure(page, { copyWorks: false });
		await blankDrawing(page);
		const recipe = await createRecipe(page, { ...small, title: `Show ${uniqueToken()}` });
		await page.goto(`/recipes/${recipe.slug}`);

		const sheet = await openLinkTab(page);
		await sheet.getByRole('button', { name: 'Copy link', exact: true }).click();
		const toast = page.locator('[data-sonner-toast]');
		await expect(toast.getByText('Copying is not available here')).toBeVisible();
		await expect(toast.getByText(new RegExp(`/recipes/${recipe.slug}`))).toBeVisible();
	}
);

// Copy image is on the desktop dialog.
test(
	'says so when the image cannot be copied',
	{ tag: '@desktop-only' },
	async ({ page }, testInfo) => {
		await noShareSheet(page);
		await page.addInitScript(() => {
			Object.defineProperty(Navigator.prototype, 'clipboard', {
				get: () => ({
					write: () => Promise.reject(new DOMException('denied', 'NotAllowedError')),
					writeText: () => Promise.resolve()
				})
			});
		});
		await blankDrawing(page);
		const recipe = await createRecipe(page, { ...small, title: `Copy ${uniqueToken()}` });
		await page.goto(`/recipes/${recipe.slug}`);

		const sheet = await openPassOn(page, testInfo);
		await sheet.getByRole('button', { name: 'Copy image' }).click();
		await expect(page.getByText('The image could not be copied.', { exact: true })).toBeVisible();
	}
);

// One switch stands over every tab's stage: an arrow key that switches the
// tab keeps the focus on it, not on Close, where Enter would close the
// dialog, and its pill glides.
test(
	'the tab switch keeps focus across tabs',
	{ tag: '@desktop-only' },
	async ({ page }, testInfo) => {
		await blankDrawing(page);
		const recipe = await createRecipe(page, { ...small, title: `Keys ${uniqueToken()}` });
		await page.goto(`/recipes/${recipe.slug}`);

		const sheet = await openSheet(page, testInfo);
		await focusInside(sheet);
		await sheet.getByRole('radio', { name: 'Image', exact: true }).focus();
		const switcher = await sheet.getByRole('radiogroup').elementHandle();
		await page.keyboard.press('ArrowRight');
		await expect(sheet.getByRole('radio', { name: 'Link', exact: true })).toBeFocused();
		await expect.poll(() => switcher!.evaluate((el) => el.isConnected)).toBe(true);
		await page.keyboard.press('ArrowLeft');
		await expect(sheet.getByRole('radio', { name: 'Image', exact: true })).toBeFocused();
	}
);

// Two page loads, and nothing in it is the browser's own: no WebKit run.
test('the sheet remembers the last tab', async ({ page }, testInfo) => {
	await noShareSheet(page);
	await blankDrawing(page);
	const recipe = await createRecipe(page, { ...small, title: `Tab ${uniqueToken()}` });
	await page.goto(`/recipes/${recipe.slug}`);

	let sheet = await openSheet(page, testInfo);
	await expect(sheet.getByRole('radio', { name: 'Image', exact: true })).toBeChecked();
	await sheet.getByRole('radio', { name: 'Link', exact: true }).click();
	await page.keyboard.press('Escape');
	await expect(sheet).toBeHidden();
	// A fresh page: what remembers the tab is the device, not the open page.
	await page.reload();

	sheet = await openSheet(page, testInfo);
	await expect(sheet.getByRole('radio', { name: 'Link', exact: true })).toBeChecked();
	// The ticket, not its chip: with public sharing on (instance-wide, other
	// files flip it) a phone's fit drops the chip first.
	await expect(sheet.locator('[data-ticket]')).toBeVisible();
});

test(
	'the Link tab without public sharing shows the just-for-us ticket',
	{ tag: '@webkit-phone' },
	async ({ page }) => {
		// Answered, not set: public sharing is instance-wide and public-shares.test.ts flips it.
		await page.route('**/api/v1/settings', async (route) => {
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...(await response.json()), publicShares: false } });
		});
		await noShareSheet(page);
		await blankDrawing(page);
		const recipe = await createRecipe(page, { ...small, title: `House ${uniqueToken()}` });
		await page.goto(`/recipes/${recipe.slug}`);

		const sheet = await openLinkTab(page);
		// No choice to make, so no chip either: the just-for-us facts as one card.
		await expect(
			sheet.getByText('Opens for anyone with an account here. Never expires.')
		).toBeVisible();
		// The ticket shows host and path: no scheme, no share link query.
		const address = `[^/:\\s]+(:\\d+)?/recipes/${recipe.slug}`;
		await expect(sheet.getByText(new RegExp(`^${address}$`))).toBeVisible();
		// It is hidden from screen readers, so a line of its own reads both out.
		await expect(sheet.getByText(new RegExp(`^${recipe.title}, ${address}$`))).toBeAttached();
		await expect(sheet.getByRole('radio', { name: /For everyone/ })).toHaveCount(0);
		await expect(sheet.getByRole('button', { name: 'Copy link', exact: true })).toBeVisible();
		await expect(sheet.getByRole('button', { name: 'Share link', exact: true })).toHaveCount(0);
	}
);

// A button says what it does: where the browser has no share sheet, the
// phone's primary copies instead of promising to share and then downloading.
// The desktop dialog never promised to share.
test(
	'without a share sheet the phone offers copying, not sharing',
	{
		tag: ['@mobile-only', '@webkit-phone']
	},
	async ({ page }, testInfo) => {
		await noShareSheet(page);
		await blankDrawing(page);
		const recipe = await createRecipe(page, {
			...small,
			title: `Honest ${uniqueToken()}`
		});
		await page.goto(`/recipes/${recipe.slug}`);

		const sheet = await openPassOn(page, testInfo);
		await expect(sheet.getByRole('button', { name: 'Share image', exact: true })).toHaveCount(0);
		await expect(sheet.getByRole('button', { name: 'Copy image', exact: true })).toBeVisible();
		await expect(sheet.getByRole('button', { name: 'Save image', exact: true })).toBeVisible();
		await sheet.getByRole('radio', { name: 'Link', exact: true }).click();
		await expect(sheet.getByRole('button', { name: 'Share link', exact: true })).toHaveCount(0);
		await expect(sheet.getByRole('button', { name: 'Copy link', exact: true })).toHaveCount(1);
	}
);
