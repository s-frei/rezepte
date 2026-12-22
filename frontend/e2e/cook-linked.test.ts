import type { Locator, Page } from '@playwright/test';
import type { Recipe, Step } from '../src/lib/api/recipes';
import {
	createRecipe,
	expect,
	expectStepWhole,
	loadFixture,
	signOut,
	test,
	uniqueToken
} from './helpers';
import { create, createDough, createTart, line } from './linked-helpers';

// Cook mode of a recipe that links others: "Goes with it" before step 1,
// the way into a linked recipe and back out, the switch control, the amount
// handed over, and timers across recipes.

const step = (text: string, words: string[] = [], minutes?: number): Step => ({
	text,
	references: words.map((word) => ({ word, groupName: null, ingredientName: word })),
	times: minutes ? [{ phrase: `${minutes} minutes`, seconds: minutes * 60 }] : []
});
const link = (recipe: Recipe, name: string, quantity = 1) =>
	line(name, quantity, { linkedRecipeId: recipe.id, linkedAs: 'servings' });
const lines = (...ingredients: ReturnType<typeof line>[]) => [{ name: null, ingredients }];

const cook = (recipe: Recipe, at: number | string) => `/recipes/${recipe.slug}/cook?step=${at}`;
const inside = (recipe: Recipe, holder: Recipe, at = 1, fromStep = 2, amount = 1) =>
	`${cook(recipe, at)}&from=${holder.slug}&fromStep=${fromStep}&amount=${amount}`;

const counter = (page: Page, text: string) =>
	expect(page.locator('header p').filter({ hasText: text })).toBeVisible();
const chip = (page: Page, title: string) => page.getByRole('button', { name: `Cook ${title}` });
const goesWithIt = (page: Page) => page.getByRole('heading', { name: 'Goes with it', exact: true });
const card = (page: Page, title: string) =>
	page.locator('[data-cook-card]').filter({ hasText: title });
const bar = (page: Page) => page.locator('[data-bar]');
const rows = (page: Page) => page.locator('[data-rows] button');
const rail = (page: Page) => page.locator('[data-cook-rail]');
const wholeStep = (page: Page) => page.getByRole('button', { name: 'Whole step', exact: true });
const sheet = (page: Page) => page.getByRole('dialog', { name: /Ingredients/ });
const next = (page: Page) => page.getByRole('button', { name: 'Next', exact: true });

/**
 * A linked recipe opened by its address writes its holder's entry below its
 * own (the cook page's `seedBack`) after it is on screen; Back works from then on.
 */
const holderBelow = (page: Page, holder: Recipe) =>
	expect
		.poll(() =>
			page.evaluate(() => {
				const { navigation } = window as unknown as {
					navigation: { currentEntry: { index: number }; entries(): { url: string }[] };
				};
				return navigation.entries()[navigation.currentEntry.index - 1]?.url;
			})
		)
		.toContain(`/${holder.slug}/cook`);

/** The layer the current history entry holds open (`backEntry`): the sheet, the list or none. */
const layerEntry = (page: Page) =>
	page.evaluate(() => {
		// SvelteKit keeps `page.state` there as devalue writes it: every value
		// by its place in one list.
		const written = history.state?.['sveltekit:metadata']?.state as string | undefined;
		if (!written) throw new Error('the entry holds no page state: has SvelteKit moved it?');
		const values = JSON.parse(written) as [Record<string, number>, ...unknown[]];
		return (values[values[0].over] as string | undefined) ?? null;
	});

/** Counts the Backs the app takes itself, so `settledEntry` can wait for them to land. */
const watchOwnBacks = (page: Page) =>
	page.evaluate(() => {
		const w = window as unknown as { backsPending: number };
		w.backsPending = 0;
		const back = history.back.bind(history);
		history.back = () => {
			w.backsPending++;
			back();
		};
		addEventListener('popstate', () => (w.backsPending = Math.max(0, w.backsPending - 1)));
	});
const settledEntry = async (page: Page) => {
	const pending = await page.evaluate(
		() => (window as unknown as { backsPending: number }).backsPending
	);
	return pending ? 'on its way back' : layerEntry(page);
};

const isPhoneWide = (page: Page) => page.viewportSize()!.width < 768;

/** The other recipe of the control, whichever form it has at this width. */
async function switchTo(page: Page, title: string) {
	if (isPhoneWide(page)) await bar(page).click();
	else await expect(rail(page)).toBeVisible();
	await rows(page).or(rail(page).getByRole('button')).filter({ hasText: title }).first().click();
}

async function tartAndDough(page: Page) {
	const token = uniqueToken();
	const dough = await createDough(page, token);
	return { token, dough, tart: await createTart(page, token, dough) };
}

test.describe('leaving a linked recipe', () => {
	const viaChip = async (page: Page, tart: Recipe, dough: Recipe) => {
		await page.goto(cook(tart, 2));
		await chip(page, dough.title).click();
		await counter(page, 'Step 1 of 2');
	};
	// Where each lands in the tart: the step it was left at.
	const entries: [string, number, (page: Page, tart: Recipe, dough: Recipe) => Promise<void>][] = [
		['the name in step 2', 2, viaChip],
		[
			'"Goes with it"',
			0,
			async (page, tart, dough) => {
				await page.goto(`/recipes/${tart.slug}/cook`);
				await card(page, dough.title).click();
			}
		],
		[
			'the switch control',
			2,
			async (page, tart, dough) => {
				await page.goto(cook(tart, 2));
				await switchTo(page, dough.title);
			}
		],
		[
			'a reload inside the dough',
			2,
			async (page, tart, dough) => {
				await viaChip(page, tart, dough);
				await page.reload();
			}
		],
		[
			'its address on the first page of a tab',
			2,
			async (page, tart, dough) => {
				await page.goto(inside(dough, tart));
			}
		]
	];
	const ways: [string, (page: Page, tart: Recipe) => Promise<unknown>][] = [
		[
			'the arrow',
			(page, tart) => page.getByRole('button', { name: `Back to ${tart.title}` }).click()
		],
		['Escape', (page) => page.keyboard.press('Escape')],
		['Back', (page) => page.goBack()],
		[
			'"Keep cooking"',
			async (page, tart) => {
				await next(page).click();
				await page.getByRole('button', { name: `Keep cooking ${tart.title}` }).click();
			}
		]
	];

	for (const [entry, at, open] of entries) {
		for (const [way, out] of ways) {
			test(`${way} returns from the dough, entered by ${entry}, to the tart`, async ({
				page,
				context
			}) => {
				const { tart, dough } = await tartAndDough(page);
				const tab = await context.newPage();
				await open(tab, tart, dough);
				await counter(tab, 'Step 1 of 2');
				await expect(tab).toHaveURL(new RegExp(`/${dough.slug}/cook\\?step=1&from=${tart.slug}`));
				await holderBelow(tab, tart);

				await out(tab, tart);
				await expect(tab).toHaveURL(cook(tart, at));
				await (at === 0 ? expect(goesWithIt(tab)).toBeVisible() : counter(tab, `Step ${at} of 2`));

				// The dough left no entry behind.
				await tab.goBack();
				await expect(tab).not.toHaveURL(/\/cook/);
			});
		}
	}

	test('Back closes the ingredients first', async ({ page }) => {
		const { tart, dough } = await tartAndDough(page);
		await viaChip(page, tart, dough);
		await page.getByRole('button', { name: /^Ingredients/ }).click();
		await expect(sheet(page)).toBeVisible();
		const url = page.url();
		await page.goBack();
		await expect(sheet(page)).toBeHidden();
		await expect(page).toHaveURL(url);
		await page.goBack();
		await counter(page, 'Step 2 of 2');

		// Also where the page was loaded by its address and nothing is below it.
		await page.goto(cook(tart, 2));
		await page.getByRole('button', { name: /^Ingredients/ }).click();
		await expect(sheet(page)).toBeVisible();
		await page.goBack();
		await expect(sheet(page)).toBeHidden();
		await counter(page, 'Step 2 of 2');
		// Closed by hand, it leaves no entry behind.
		await page.getByRole('button', { name: /^Ingredients/ }).click();
		await sheet(page)
			.getByRole('button', { name: /^Ingredients/ })
			.click();
		await expect(sheet(page)).toBeHidden();
		await page.goBack();
		await expect(page).not.toHaveURL(new RegExp(`${tart.slug}/cook\\?step=2$`));
	});

	test('Back after "Done" does not enter the cooking again', async ({ page }) => {
		const { tart } = await tartAndDough(page);
		await page.goto(`/recipes/${tart.slug}`);
		await page.goto(cook(tart, 1));
		// Loaded by hand, the cooking has an entry that "Done" cannot take back.
		await page.goto(cook(tart, 2));
		await page.getByRole('button', { name: 'Done', exact: true }).click();
		await expect(page).toHaveURL(`/recipes/${tart.slug}`);
		await page.goBack();
		await expect(page).toHaveURL(`/recipes/${tart.slug}`);
		await expect(page.getByRole('heading', { level: 1, name: tart.title })).toBeVisible();
	});

	test('a from that does not resolve leaves to its own page, not home', async ({ page }) => {
		const { tart, dough, token } = await tartAndDough(page);
		const stranger = await create(page, { title: `Stranger ${token}`, steps: [step('Stir.')] });
		for (const from of ['no-such-recipe', stranger.slug, dough.slug]) {
			await page.goto(`${cook(dough, 1)}&from=${from}&fromStep=2&amount=1`);
			await page.getByRole('button', { name: 'Back to the recipe', exact: true }).click();
			await expect(page).toHaveURL(`/recipes/${dough.slug}`);
		}
		expect(tart.linkedRecipes).toHaveLength(1);
	});

	test('from the dough to the custard, one Back returns to the tart', async ({ page }) => {
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const custard = await create(page, { title: `Custard ${token}`, steps: [step('Whisk.')] });
		const tart = await create(page, {
			title: `Tart ${token}`,
			ingredientGroups: lines(link(dough, 'Dough'), link(custard, 'Custard')),
			steps: [step('Roll out the Dough.', ['Dough']), step('Pour the Custard.', ['Custard'])]
		});
		await page.goto(`/recipes/${tart.slug}`);
		await page.goto(cook(tart, 2));
		await switchTo(page, dough.title);
		await counter(page, 'Step 1 of 2');
		await switchTo(page, custard.title);
		await counter(page, 'Step 1 of 1');
		await expect(page).toHaveURL(inside(custard, tart));
		await page.goBack();
		await expect(page).toHaveURL(cook(tart, 2));
		await page.goForward();
		await counter(page, 'Step 1 of 1');
		await expect(page.getByText('Whisk.', { exact: true })).toBeVisible();
		await page.getByRole('button', { name: `Back to ${tart.title}` }).click();
		await expect(page).toHaveURL(cook(tart, 2));
		// The outer recipe leaves cook mode, and leaves nothing of it behind.
		await page.getByRole('button', { name: 'Back to the recipe', exact: true }).click();
		await expect(page).toHaveURL(`/recipes/${tart.slug}`);
	});

	test('each recipe keeps its step', async ({ page }) => {
		const { tart, dough } = await tartAndDough(page);
		await page.goto(cook(tart, 2));
		await chip(page, dough.title).click();
		await next(page).click();
		await counter(page, 'Step 2 of 2');
		await page.keyboard.press('Escape');
		await expect(page).toHaveURL(cook(tart, 2));
		await chip(page, dough.title).click();
		await counter(page, 'Step 2 of 2');
	});

	// Forward shows the recipe its address names, at the step the cook left.
	const forwards: [string, (page: Page, tart: Recipe, dough: Recipe) => Promise<unknown>][] = [
		['the name in step 2', viaChip],
		['its address', (page, tart, dough) => page.goto(inside(dough, tart))]
	];
	for (const [entry, open] of forwards) {
		test(`Forward opens the dough again, entered by ${entry}`, async ({ page, context }) => {
			const { tart, dough } = await tartAndDough(page);
			const tab = await context.newPage();
			await open(tab, tart, dough);
			await counter(tab, 'Step 1 of 2');
			await holderBelow(tab, tart);
			await next(tab).click();
			await counter(tab, 'Step 2 of 2');

			await tab.goBack();
			await expect(tab).toHaveURL(cook(tart, 2));
			await expect(chip(tab, dough.title)).toBeVisible();
			await tab.goForward();
			await expect(tab).toHaveURL(inside(dough, tart, 2));
			await expect(tab.getByText('Let it rise.')).toBeVisible();
			await tab.reload();
			await expect(tab.getByText('Let it rise.')).toBeVisible();

			await tab.getByRole('button', { name: `Keep cooking ${tart.title}` }).click();
			await expect(tab).toHaveURL(cook(tart, 2));
			await expect(chip(tab, dough.title)).toBeVisible();
		});
	}

	test('the arrow lands where Back does once the tart was paged on', async ({ page }) => {
		const { tart, dough } = await tartAndDough(page);
		for (const out of [ways[0][1], ways[2][1]]) {
			await viaChip(page, tart, dough);
			await page.goBack();
			await expect(chip(page, dough.title)).toBeVisible();
			await page.keyboard.press('ArrowLeft');
			await counter(page, 'Step 1 of 2');
			await expect(page).toHaveURL(cook(tart, 1));
			await page.goForward();
			await expect(page.getByText(/^Knead the/)).toBeVisible();
			await out(page, tart);
			await expect(page).toHaveURL(cook(tart, 1));
			await expect(page.getByText('Slice the mushrooms.', { exact: true })).toBeVisible();
		}
	});

	test('a step the tart does not have is its last one', async ({ page, context }) => {
		const { tart, dough } = await tartAndDough(page);
		const tab = await context.newPage();
		await tab.goto(inside(dough, tart, 1, 99));
		await counter(tab, 'Step 1 of 2');
		await holderBelow(tab, tart);
		await tab.goBack();
		await expect(tab).toHaveURL(cook(tart, 2));
	});

	test('a linked recipe without steps leads back to the tart', async ({ page }) => {
		const token = uniqueToken();
		const spice = await create(page, {
			title: `Spice ${token}`,
			ingredientGroups: lines(line('Cumin', 1))
		});
		const stew = await create(page, {
			title: `Stew ${token}`,
			ingredientGroups: lines(link(spice, 'Spice')),
			steps: [step('Stir.'), step('Simmer.')]
		});
		await page.goto(inside(spice, stew));
		await expect(page).toHaveURL(cook(stew, 2));
	});

	test('the focus follows: to the name on the way back, to the control after a switch', async ({
		page
	}) => {
		const { tart, dough } = await tartAndDough(page);
		await viaChip(page, tart, dough);
		await page.keyboard.press('Escape');
		await expect(chip(page, dough.title)).toBeFocused();
		// The name on screen leads: the recipe is called something else there.
		await expect(chip(page, dough.title)).toHaveAccessibleName(`Dough: Cook ${dough.title}`);

		await switchTo(page, dough.title);
		await counter(page, 'Step 1 of 2');
		const current = rail(page).locator('[aria-current]');
		await expect(isPhoneWide(page) ? bar(page) : current).toBeFocused();
	});

	test('"Done" on the tart lets its dough start over', async ({ page }) => {
		const { tart, dough } = await tartAndDough(page);
		await page.goto(inside(dough, tart, 2));
		await page.getByRole('button', { name: `Keep cooking ${tart.title}` }).click();
		await expect(page).toHaveURL(cook(tart, 2));
		if (isPhoneWide(page)) {
			await expect(bar(page)).not.toContainText('done');
			await bar(page).click();
		}
		const inControl = rows(page).or(rail(page).getByRole('button'));
		await expect(inControl.filter({ hasText: dough.title }).first()).toContainText('done');
		if (isPhoneWide(page)) await page.goBack();
		await page.getByRole('button', { name: 'Done', exact: true }).click();
		await expect(page).toHaveURL(`/recipes/${tart.slug}`);

		await page.goto(cook(tart, 0));
		await expect(card(page, dough.title)).not.toContainText('done');
		await card(page, dough.title).click();
		await counter(page, 'Step 1 of 2');
	});

	test('"Start over" takes back steps, amounts and ticks, and Undo brings them again', async ({
		page
	}) => {
		const { tart, dough } = await tartAndDough(page);
		const startOver = page.getByRole('button', { name: 'Start over', exact: true });
		await page.clock.install({ time: '2026-03-02T08:00:00Z' });
		await page.goto(cook(tart, 0));
		await expect(card(page, dough.title)).toBeVisible();
		await expect(startOver).toHaveCount(0);

		await card(page, dough.title).click();
		await next(page).click();
		await page.getByRole('button', { name: /^Ingredients · / }).click();
		await sheet(page).getByRole('button', { name: 'More servings' }).click();
		await sheet(page).getByRole('checkbox').first().click();
		await page.keyboard.press('Escape');
		await expect(sheet(page)).toBeHidden();
		await page.keyboard.press('Escape');
		await expect(page).toHaveURL(cook(tart, 0));
		await expect(card(page, dough.title)).toContainText('Step 2 of 2 · 2 of 3 servings');

		// Undo is there for eight seconds, which the page's clock now holds.
		await page.clock.pauseAt('2026-03-02T09:00:00Z');
		await startOver.click();
		await expect(startOver).toHaveCount(0);
		await expect(card(page, dough.title)).toBeFocused();
		await expect(card(page, dough.title)).not.toContainText('Step 2 of 2');
		await expect(card(page, dough.title)).toContainText('1 of 3 servings');

		await page.getByRole('button', { name: 'Undo', exact: true }).click();
		await page.clock.resume();
		await expect(card(page, dough.title)).toContainText('Step 2 of 2 · 2 of 3 servings');
		await card(page, dough.title).click();
		await counter(page, 'Step 2 of 2');
		await page.getByRole('button', { name: /^Ingredients · / }).click();
		await expect(sheet(page).getByRole('checkbox').first()).toBeChecked();
	});

	test('"Start over" leaves timers running, its toast clear of the big button', async ({
		page
	}) => {
		const token = uniqueToken();
		const dough = await create(page, {
			title: `Slow dough ${token}`,
			steps: [step('Knead it.'), step('Let it rest 20 minutes.', [], 20)]
		});
		const tart = await createTart(page, token, dough);
		await page.clock.install({ time: '2026-03-02T08:00:00Z' });
		await page.goto(cook(tart, 0));
		await card(page, dough.title).click();
		await next(page).click();
		await page.locator('button[data-time]').click();
		await page.keyboard.press('Escape');
		await expect(page).toHaveURL(cook(tart, 0));
		// Undo is there for eight seconds, which the page's clock now holds;
		// of the timer's twenty minutes ten are left.
		await page.clock.pauseAt('2026-03-02T08:10:00Z');
		for (const size of [
			{ width: 390, height: 780 },
			{ width: 844, height: 390 }
		]) {
			await page.setViewportSize(size);
			await page.getByRole('button', { name: 'Start over', exact: true }).click();
			const toast = page.locator('[data-sonner-toast]').first();
			await expect(toast).toBeVisible();
			await expect.poll(async () => (await toast.boundingBox())!.y).toBeLessThan(size.height / 4);
			await expect(card(page, dough.title)).toContainText(/\d+:\d\d/);
			await page.getByRole('button', { name: 'Undo', exact: true }).click();
			await page.clock.runFor(1_000);
			await expect(toast).toHaveCount(0);
		}
		await page.clock.resume();
		// Undone, the dough opens where it was left.
		await card(page, dough.title).click();
		await counter(page, 'Step 2 of 2');
	});
});

test.describe('the amount of a linked recipe', () => {
	test('follows the tart, changes for this visit and resets', async ({ page }) => {
		const { tart, dough } = await tartAndDough(page);
		await page.goto(cook(tart, 2));
		await chip(page, dough.title).click();
		// 500 g for 3 servings, one of them for the tart.
		await expect(page.getByText('(167 g)', { exact: true })).toBeVisible();

		await page.getByRole('button', { name: /^Ingredients · 2 · 1 of 3 servings/ }).click();
		await sheet(page).getByRole('button', { name: 'More servings' }).click();
		await expect(sheet(page).getByText('2 of 3 servings')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByText('(333 g)', { exact: true })).toBeVisible();
		await page.reload();
		await expect(page.getByText('(333 g)', { exact: true })).toBeVisible();

		await page.getByRole('button', { name: /^Ingredients · 2 · 2 of 3 servings/ }).click();
		await sheet(page).getByRole('button', { name: 'Reset' }).click();
		await expect(sheet(page).getByText('1 of 3 servings')).toBeVisible();
		await expect(sheet(page).getByRole('button', { name: 'Reset' })).toBeHidden();

		// On its own the dough still has the servings it was written for.
		await page.goto(cook(dough, 1));
		await expect(page.getByText('(500 g)', { exact: true })).toBeVisible();
	});
});

test('a timer keeps the amount it was started with, and says so everywhere', async ({ page }) => {
	const { tart, dough } = await tartAndDough(page);
	await page.goto(cook(tart, 1));
	await page.evaluate((id) => localStorage.setItem(`rezepte-servings:${id}`, '2'), tart.id);
	// What its timer opens: one serving, though the tart needs two by now.
	await page.goto(inside(dough, tart));
	const said = page.locator('header p').or(bar(page));
	await expect(page.getByText('(167 g)', { exact: true })).toBeVisible();
	await expect(said.filter({ hasText: '1 of 3 servings' })).toBeVisible();
	await page.getByRole('button', { name: /^Ingredients · 2 · 1 of 3 servings/ }).click();
	await sheet(page).getByRole('button', { name: 'Reset' }).click();
	await page.keyboard.press('Escape');
	await expect(page.getByText('(333 g)', { exact: true })).toBeVisible();
	await expect(said.filter({ hasText: '2 of 3 servings' })).toBeVisible();
	await expect(page).toHaveURL(inside(dough, tart, 1, 2, 2));
});

test('signing out forgets the cooking and its ticks', async ({ page }, testInfo) => {
	const { tart, dough } = await tartAndDough(page);
	await page.goto(inside(dough, tart, 2));
	await page.getByRole('button', { name: /^Ingredients · 2/ }).click();
	await sheet(page).getByText('Flour').click();
	const kept = () =>
		page.evaluate(() =>
			Object.entries({ ...sessionStorage })
				.filter(([key, value]) => key.startsWith('rezepte:c') && value !== '[]')
				.map(([key]) => key)
		);
	// The step, the ticks, and that the sheet is open.
	await expect.poll(kept).toHaveLength(3);
	await page.goto('/');
	await signOut(page, testInfo);
	await expect.poll(kept).toEqual([]);
});

test('a changed amount lapses once the tart needs another one', async ({ page }) => {
	const { tart, dough } = await tartAndDough(page);
	await page.goto(cook(tart, 2));
	await chip(page, dough.title).click();
	await page.getByRole('button', { name: /^Ingredients · 2 · 1 of 3 servings/ }).click();
	await sheet(page).getByRole('button', { name: 'More servings' }).click();
	await page.keyboard.press('Escape');
	await expect(page.getByText('(333 g)', { exact: true })).toBeVisible();
	await page.keyboard.press('Escape');

	await page.getByRole('button', { name: /^Ingredients · 3/ }).click();
	for (let i = 0; i < 3; i++)
		await sheet(page).getByRole('button', { name: 'More servings' }).click();
	await page.keyboard.press('Escape');
	await chip(page, dough.title).click();
	await expect(page.getByText('(667 g)', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: /^Ingredients · 2 · 4 servings/ }).click();
	await expect(sheet(page).getByRole('button', { name: 'Reset' })).toBeHidden();
});

test('a dough done for the tart starts fresh in the pizza', async ({ page }) => {
	const token = uniqueToken();
	const dough = await create(page, {
		title: `Focaccia dough ${token}`,
		prepMinutes: 15,
		steps: [step('Knead.'), step('Rest.')]
	});
	const [pie, pizza] = [
		await create(page, {
			title: `Pie ${token}`,
			ingredientGroups: lines(link(dough, 'Dough')),
			steps: [step('Fill the Dough.', ['Dough'])]
		}),
		await create(page, {
			title: `Pizza ${token}`,
			ingredientGroups: lines(link(dough, 'Dough')),
			steps: [step('Top the Dough.', ['Dough'])]
		})
	];
	await page.goto(inside(dough, pie, 2, 1));
	await page.getByRole('button', { name: `Keep cooking ${pie.title}` }).click();
	await expect(page).toHaveURL(cook(pie, 1));

	await page.goto(cook(pizza, 0));
	await expect(card(page, dough.title)).toContainText('15 min');
	await expect(card(page, dough.title)).not.toContainText('done');
	await page.goto(cook(pie, 0));
	await expect(card(page, dough.title)).toContainText('done');
	await page.goto(cook(pizza, 0));
	await card(page, dough.title).click();
	await counter(page, 'Step 1 of 2');
});

/** A bowl that needs three recipes: spice (ingredients only) first, then nut and dip. */
async function createBowl(page: Page) {
	const token = uniqueToken();
	const spice = await create(page, {
		title: `Spice mix ${token}`,
		ingredientGroups: lines(line('Cumin', 1))
	});
	const nut = await create(page, { title: `Nut sauce ${token}`, steps: [step('Stir.')] });
	const dip = await create(page, {
		title: `Mint dip ${token}`,
		prepMinutes: 10,
		cookMinutes: 5,
		steps: [step('Chop.')]
	});
	const bowl = await create(page, {
		title: `Oven bowl ${token}`,
		ingredientGroups: lines(link(nut, 'Sauce'), link(dip, 'Dip'), link(spice, 'Spice')),
		steps: [
			step('Toss with the Spice.', ['Spice']),
			step('Serve with Sauce and Dip.', ['Sauce', 'Dip'])
		]
	});
	return { token, spice, nut, dip, bowl };
}

test.describe('"Goes with it"', () => {
	test('lists the linked recipes as they are needed', async ({ page }) => {
		const { bowl, spice, nut, dip } = await createBowl(page);
		await page.goto(`/recipes/${bowl.slug}/cook`);
		await expect(goesWithIt(page)).toBeVisible();
		await expect(page).toHaveURL(cook(bowl, 0));
		const all = page.locator('[data-cook-card]');
		await expect(all.locator('[data-name]')).toHaveText([spice.title, nut.title, dip.title]);
		await expect(all.nth(0)).toContainText('ingredients only');
		await expect(all.nth(0)).toContainText('for step 1');
		await expect(all.nth(2)).toContainText('15 min');

		await page.getByRole('button', { name: 'To step 1', exact: true }).click();
		await counter(page, 'Step 1 of 2');
		await page.getByRole('button', { name: 'Back', exact: true }).click();
		await expect(goesWithIt(page)).toBeVisible();

		// Ingredients only: the sheet, at that recipe, and the focus comes back.
		await card(page, spice.title).click();
		await expect(sheet(page).getByText('Cumin')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(sheet(page)).toBeHidden();
		await expect(card(page, spice.title)).toBeFocused();
	});

	test('is not there without links', async ({ page }) => {
		const plain = await createRecipe(page, {
			...loadFixture(4),
			title: `Plain ${uniqueToken()}`
		});
		await page.goto(`/recipes/${plain.slug}/cook`);
		await expect(page).toHaveURL(cook(plain, 1));
		await expect(goesWithIt(page)).toBeHidden();
		await expect(bar(page).or(rail(page))).toHaveCount(0);
	});

	test('Forward and a reload open the sheet again, and Back closes it', async ({ page }) => {
		const { tart } = await tartAndDough(page);
		await page.goto(cook(tart, 1));
		await page.getByRole('button', { name: /^Ingredients · / }).click();
		await expect(sheet(page)).toBeVisible();
		await page.goBack();
		await expect(sheet(page)).toBeHidden();
		await page.goForward();
		await expect(sheet(page)).toBeVisible();
		await page.reload();
		await expect(sheet(page)).toBeVisible();
		await page.goBack();
		await expect(sheet(page)).toBeHidden();
		await expect(page).toHaveURL(cook(tart, 1));
	});

	test('a sheet left behind by another address stays closed', async ({ page }) => {
		const { tart } = await tartAndDough(page);
		await page.goto(cook(tart, 1));
		await page.getByRole('button', { name: /^Ingredients · / }).click();
		await expect(sheet(page)).toBeVisible();
		await page.goto(`/recipes/${tart.slug}`);
		await page
			.getByRole('link', { name: /^(Start cook|Cook) mode$/ })
			.filter({ visible: true })
			.first()
			.click();
		await expect(goesWithIt(page)).toBeVisible();
		await page.reload();
		await expect(goesWithIt(page)).toBeVisible();
		await expect(sheet(page)).toBeHidden();
	});

	test('a sheet closed at once leaves no Back behind', async ({ page }) => {
		const { tart } = await tartAndDough(page);
		await page.goto(`/recipes/${tart.slug}`);
		await page.goto(cook(tart, 1));
		const open = page.getByRole('button', { name: /^Ingredients · / });
		await expect(open).toBeVisible();
		const depth = await page.evaluate(() => history.length);
		await open.evaluate(async (button) => {
			(button as HTMLElement).click();
			// The sheet is up a microtask later, its history entry not yet.
			await Promise.resolve();
			dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
		});
		await expect(sheet(page)).toBeHidden();
		await expect
			.poll(async () => [await page.evaluate(() => history.length), await layerEntry(page)])
			.toEqual([depth + 1, null]);
		await page.goBack();
		await expect(page).toHaveURL(`/recipes/${tart.slug}`);
	});

	test('a sheet opened again before its Back has landed stays open', async ({ page }) => {
		const { tart } = await tartAndDough(page);
		await page.goto(`/recipes/${tart.slug}`);
		await page.goto(cook(tart, 1));
		const open = page.getByRole('button', { name: /^Ingredients · / });
		// Held: the open sheet has a button of that name too, to close it.
		const card = (await open.elementHandle())!;
		await watchOwnBacks(page);
		await open.click();
		await expect(sheet(page)).toBeVisible();
		await expect.poll(() => settledEntry(page)).toBe('sheet');
		await card.evaluate(async (button) => {
			dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
			await Promise.resolve();
			(button as HTMLElement).click();
		});
		await expect.poll(() => settledEntry(page)).toBe('sheet');
		await expect(sheet(page)).toBeVisible();
		await page.goBack();
		await expect(sheet(page)).toBeHidden();
		await expect(page).toHaveURL(cook(tart, 1));

		// Closed again before that Back has landed, it takes one Back, not two.
		await open.click();
		await expect(sheet(page)).toBeVisible();
		await expect.poll(() => settledEntry(page)).toBe('sheet');
		await card.evaluate(async (button) => {
			const escape = () =>
				dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
			escape();
			await Promise.resolve();
			(button as HTMLElement).click();
			await Promise.resolve();
			escape();
		});
		await expect.poll(() => settledEntry(page)).toBeNull();
		await expect(sheet(page)).toBeHidden();
		await expect(page).toHaveURL(cook(tart, 1));
	});

	test('the sheet unfolds a linked line', async ({ page }) => {
		const { tart, dough } = await tartAndDough(page);
		await page.goto(cook(tart, 1));
		await page.getByRole('button', { name: /^Ingredients · 3/ }).click();
		await expect(sheet(page).getByText('Flour')).toBeHidden();
		await sheet(page).locator(`[data-linked="${dough.id}"] button[aria-expanded]`).first().click();
		await expect(sheet(page).getByText('Flour')).toBeVisible();
		await expect(sheet(page).locator('a[href]')).toHaveCount(0);
	});
});

test('a recipe with only linked steps cooks from "Goes with it"', async ({ page }) => {
	const token = uniqueToken();
	const dough = await createDough(page, token);
	const weekend = await create(page, {
		title: `Weekend ${token}`,
		ingredientGroups: lines(link(dough, dough.title, 2)),
		steps: []
	});
	await page.goto(`/recipes/${weekend.slug}`);
	await page
		.getByRole('link', { name: /^(Start cook|Cook) mode$/ })
		.filter({ visible: true })
		.click();
	await expect(goesWithIt(page)).toBeVisible();
	await expect(page.locator('header').getByText(/Step/)).toHaveCount(0);

	// The main button is the way on until the dough is done.
	const done = page.getByRole('button', { name: 'Done', exact: true });
	const cookIt = page.locator('footer').getByRole('button', { name: `Cook ${dough.title}` });
	await expect(done).toHaveCount(0);
	await cookIt.click();
	await counter(page, 'Step 1 of 2');
	await expect(page).toHaveURL(/amount=2/);
	await next(page).click();
	await page.getByRole('button', { name: `Keep cooking ${weekend.title}` }).click();
	await expect(goesWithIt(page)).toBeVisible();
	await expect(card(page, dough.title)).toContainText('done');

	await page.goBack();
	await expect(page).toHaveURL(`/recipes/${weekend.slug}`);
	await page.goForward();
	await expect(goesWithIt(page)).toBeVisible();
	await done.click();
	await expect(page).toHaveURL(`/recipes/${weekend.slug}`);

	// The next time starts over, the dough's step and its check with it.
	await page.goto(`/recipes/${weekend.slug}/cook`);
	await expect(card(page, dough.title)).not.toContainText('done');
	await expect(cookIt).toBeVisible();
	await card(page, dough.title).click();
	await counter(page, 'Step 1 of 2');
});

test('picking the recipe on screen drops the one still loading', async ({ page }) => {
	const { tart, dough } = await tartAndDough(page);
	let release = () => {};
	const held = new Promise<void>((done) => (release = done));
	let answered = () => {};
	const late = new Promise<void>((done) => (answered = done));
	// Held from the start: cook mode reads the recipes it switches between ahead.
	await page.route(`**/api/v1/recipes/by-slug/${dough.slug}`, async (route) => {
		const response = await route.fetch();
		await held;
		// The page may have dropped the request already.
		await route.fulfill({ response }).catch(() => {});
		answered();
	});
	await page.goto(cook(tart, 2));
	await switchTo(page, dough.title);
	await switchTo(page, tart.title);
	release();
	await late;
	await expect(page).toHaveURL(cook(tart, 2));
	await counter(page, 'Step 2 of 2');
	if (isPhoneWide(page)) await expect(bar(page)).toContainText(tart.title);
	else await expect(rail(page).locator('[aria-current]')).toContainText(tart.title);
	// The page still pages the tart, past whatever the late answer started.
	await page.locator('footer').getByRole('button', { name: 'Back', exact: true }).click();
	await expect(page).toHaveURL(cook(tart, 1));
	await expect(page.getByText('Slice the mushrooms.', { exact: true })).toBeVisible();
});

test('the open list folds once the focus leaves it', { tag: '@mobile-only' }, async ({ page }) => {
	const { tart } = await tartAndDough(page);
	await page.goto(cook(tart, 1));
	await bar(page).click();
	await expect(rows(page).first()).toBeFocused();
	await expect(page.locator('section[data-dimmed]')).toBeVisible();
	await page.keyboard.press('Tab');
	await expect(rows(page)).toHaveCount(0);
	await expect(page.locator('section[data-dimmed]')).toHaveCount(0);
});

test.describe('a recipe one level deeper', () => {
	/** Shakshuka links harissa, which links confit (with steps) and spice (without). */
	async function createShakshuka(page: Page) {
		const token = uniqueToken();
		const spice = await create(page, {
			title: `Ras el-Hanout ${token}`,
			ingredientGroups: lines(line('Cumin', 1))
		});
		const confit = await create(page, { title: `Confit ${token}`, steps: [step('Simmer.')] });
		const harissa = await create(page, {
			title: `Harissa ${token}`,
			ingredientGroups: lines(link(spice, 'Spice'), link(confit, 'Confit'), line('Chilies', 6)),
			steps: [step('Blend Spice and Confit.', ['Spice', 'Confit']), step('Fill.')]
		});
		const shakshuka = await create(page, {
			title: `Shakshuka ${token}`,
			ingredientGroups: lines(link(harissa, 'Harissa'), line('Eggs', 4)),
			steps: [step('Fry the Harissa.', ['Harissa'])]
		});
		return { spice, confit, harissa, shakshuka };
	}

	test('is only named: a note, no way in', async ({ page }) => {
		const { spice, confit, harissa, shakshuka } = await createShakshuka(page);
		await page.goto(cook(shakshuka, 1));
		await chip(page, harissa.title).click();
		await counter(page, 'Step 1 of 2');
		await expect(goesWithIt(page)).toBeHidden();

		const text = page.locator('section[data-step] p');
		const own = (recipe: Recipe) =>
			page.getByRole('button', { name: `${recipe.title}: a recipe of its own` });
		const note = page.locator('[data-nested-note]');
		const [url, place] = [page.url(), await text.boundingBox()];

		await own(confit).click();
		await expect(note).toHaveText(
			`${confit.title} is a recipe of its own and only an ingredient here. To cook along, open ${harissa.title} on its own.`
		);
		expect(page.url()).toBe(url);
		await expect.poll(() => text.boundingBox()).toEqual(place);

		await own(spice).focus();
		await page.keyboard.press('Enter');
		await expect(note).toContainText('To see its ingredients');
		// Escape takes the note and nothing else.
		await page.keyboard.press('Escape');
		await expect(note).toBeHidden();
		expect(page.url()).toBe(url);

		await own(spice).click();
		await expect(note).toBeVisible();
		await page.locator('header p').first().click();
		await expect(note).toBeHidden();

		await own(spice).click();
		await page.keyboard.press('ArrowRight');
		await counter(page, 'Step 2 of 2');
		await expect(note).toBeHidden();

		// Nor can one switch to it.
		if (isPhoneWide(page)) await bar(page).click();
		const names = page.locator('[data-rows] [data-name], [data-cook-rail] [data-name]');
		await expect(names.filter({ hasText: harissa.title }).first()).toBeVisible();
		await expect(names.filter({ hasText: confit.title })).toHaveCount(0);
	});

	test('is a row without a link in the sheet', async ({ page }) => {
		const { spice, harissa, shakshuka } = await createShakshuka(page);
		await page.goto(inside(harissa, shakshuka, 1, 1));
		await page.getByRole('button', { name: /^Ingredients · 3/ }).click();
		const row = sheet(page).getByRole('listitem').filter({ hasText: spice.title });
		await expect(row).toContainText('A recipe of its own, here only an ingredient');
		await row.getByText(spice.title).click();
		await expect(row.getByRole('checkbox')).toBeChecked();
		await expect(sheet(page).locator('a[href]')).toHaveCount(0);

		await page.goto(cook(shakshuka, 1));
		await page.getByRole('button', { name: /^Ingredients · 4/ }).click();
		await sheet(page)
			.locator(`[data-linked="${harissa.id}"] button[aria-expanded]`)
			.first()
			.click();
		await expect(sheet(page).getByText(spice.title)).toBeVisible();
		await expect(sheet(page).locator('a[href]')).toHaveCount(0);
	});

	test('its note never cuts a line of the step', { tag: '@desktop-only' }, async ({ page }) => {
		const { confit, harissa, shakshuka } = await createShakshuka(page);
		const text = page.locator('section[data-step] p');
		const note = page.locator('[data-nested-note]');
		const bottom = (box: Locator) =>
			box.evaluate((node) => Math.round(node.getBoundingClientRect().bottom));
		// The step clears the note: on a phone it moves up, on its side it scrolls.
		for (const [width, height] of [
			[320, 568],
			[780, 360]
		]) {
			await page.setViewportSize({ width, height });
			await page.goto(inside(harissa, shakshuka, 1, 1));
			await page.getByRole('button', { name: `${confit.title}: a recipe of its own` }).click();
			await expect(note).toBeVisible();
			await page
				.locator('section[data-step]')
				.evaluate((node) => node.scrollTo(0, node.scrollHeight));
			const top = await note.evaluate((node) => Math.round(node.getBoundingClientRect().top));
			await expect.poll(() => bottom(text)).toBeLessThanOrEqual(top);
		}
	});

	test('a step ends on a whole line', { tag: '@desktop-only' }, async ({ page }) => {
		const { confit } = await createShakshuka(page);
		const paste = await create(page, {
			title: `Paste ${uniqueToken()}`,
			ingredientGroups: lines(link(confit, 'Confit')),
			steps: [
				step(
					'Blend the Confit with the chilies, the roasted peppers, the lemon peel and a little of its oil until the paste is smooth, then season it and let it rest.',
					['Confit']
				)
			]
		});
		const stew = await create(page, {
			title: `Stew ${uniqueToken()}`,
			ingredientGroups: lines(link(paste, 'Paste')),
			steps: [step('Stir in the Paste.', ['Paste'])]
		});
		const section = page.locator('section[data-step]');
		/** How many lines the text shows above the point where the mask lets nothing through. */
		const shown = () =>
			section.evaluate((node) => {
				const cut = /, rgba\(0, 0, 0, 0\) ([\d.]+)px\)$/.exec(getComputedStyle(node).maskImage);
				if (!cut) return null;
				const text = node.querySelector('p')!;
				const above = text.getBoundingClientRect().top - node.getBoundingClientRect().top;
				return (Number(cut[1]) - above) / parseFloat(getComputedStyle(text).lineHeight);
			});
		const expectWholeLines = () =>
			expect
				.poll(async () => {
					const lines = await shown();
					return lines !== null && lines > 0.9 && Math.abs(lines - Math.round(lines)) < 0.08;
				})
				.toBe(true);
		for (const [width, height] of [
			[320, 568],
			[780, 360]
		]) {
			await page.setViewportSize({ width, height });
			await page.goto(inside(paste, stew, 1, 1));
			await expect(wholeStep(page)).toBeVisible();
			await expectWholeLines();
			await page.getByRole('button', { name: `${confit.title}: a recipe of its own` }).click();
			await expect(page.locator('[data-nested-note]')).toBeVisible();
			await expectWholeLines();
		}
	});

	test('opened directly, the linked recipe has its own "Goes with it"', async ({ page }) => {
		const { spice, harissa } = await createShakshuka(page);
		await page.goto(`/recipes/${harissa.slug}/cook`);
		await expect(goesWithIt(page)).toBeVisible();
		await expect(card(page, spice.title)).toBeVisible();
	});
});

const LONG = 'Black Forest garlic, lemon and herb confit the way grandmother jarred it for';
/** No name is cut or runs out of its box. */
const expectNamesWhole = (names: Locator) =>
	expect
		.poll(() =>
			names.evaluateAll((all) =>
				all
					.filter((el) => el.checkVisibility({ visibilityProperty: true }))
					.map((el) => el.closest('button')!)
					.filter((button) => button.scrollWidth > button.clientWidth)
					.map((button) => button.textContent)
			)
		)
		.toEqual([]);

test.describe('the switch control', { tag: '@desktop-only' }, () => {
	test('is a rail where every name fits, one tab stop', async ({ page }) => {
		const { bowl, nut, dip } = await createBowl(page);
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.goto(cook(bowl, 1));
		await expect(rail(page).locator('[data-name]')).toHaveText([bowl.title, nut.title, dip.title]);
		await expect(bar(page)).toBeHidden();
		const segments = rail(page).getByRole('button');
		await expect(rail(page).locator('button[tabindex="0"]')).toHaveCount(1);
		await segments.first().focus();
		await page.keyboard.press('ArrowRight');
		await expect(segments.nth(1)).toBeFocused();
		// The arrow moved the focus, neither the recipe nor the step.
		await expect(page).toHaveURL(cook(bowl, 1));
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(new RegExp(`/${nut.slug}/cook`));
	});

	test('no name on the rail moves when another recipe has a step to show', async ({ page }) => {
		const { bowl, nut, dip } = await createBowl(page);
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.goto(cook(bowl, 1));
		const lefts = async () =>
			Promise.all(
				[0, 1, 2].map(async (i) =>
					Math.round((await rail(page).getByRole('button').nth(i).boundingBox())!.x)
				)
			);
		await expect(rail(page).getByRole('button').filter({ hasText: dip.title })).toBeVisible();
		const before = await lefts();
		await switchTo(page, nut.title);
		await expect(page).toHaveURL(new RegExp(`/${nut.slug}/cook`));
		await switchTo(page, bowl.title);
		await expect(page).toHaveURL(new RegExp(`/${bowl.slug}/cook`));
		await expect(rail(page).getByRole('button', { name: `${nut.title} 1/1` })).toBeVisible();
		expect(await lefts()).toEqual(before);
	});

	test('the button back to a recipe with a long name keeps two lines of it', async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 640 });
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const tart = await create(page, {
			title: `Plum cake from the tray with a crumble of butter, almonds and cinnamon ${token}`,
			ingredientGroups: lines(link(dough, 'Dough')),
			steps: [step('Roll out the Dough.', ['Dough'])]
		});
		await page.goto(inside(dough, tart, 2, 1));
		const name = page
			.getByRole('button', { name: `Keep cooking ${tart.title}` })
			.getByText(tart.title);
		await expect
			.poll(() =>
				name.evaluate((el) =>
					Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight))
				)
			)
			.toBe(2);
	});

	test('is a bar with whole names on a phone and for long names', async ({ page }) => {
		const { bowl } = await createBowl(page);
		const token = uniqueToken();
		const long = await create(page, { title: `${LONG} ${token}`, steps: [step('Simmer.')] });
		const holder = await create(page, {
			title: `Braised ${LONG} ${token}`,
			ingredientGroups: lines(link(long, 'Confit')),
			steps: [step('Add the Confit.', ['Confit'])]
		});
		for (const width of [320, 767]) {
			await page.setViewportSize({ width, height: 780 });
			await page.goto(cook(bowl, 1));
			await expect(bar(page)).toBeVisible();
			await expect(rail(page)).toHaveCount(0);
		}
		for (const width of [320, 1024]) {
			await page.setViewportSize({ width, height: 780 });
			await page.goto(cook(holder, 1));
			await expect(bar(page)).toBeVisible();
			await expect(rail(page).getByRole('button').first()).toBeHidden();
			await expectNamesWhole(page.locator('[data-name]'));
			await bar(page).click();
			await expect(rows(page)).toHaveCount(2);
			await expectNamesWhole(page.locator('[data-name]'));
		}
	});

	test('takes a finger on a low screen: 44 px, none of it covered', async ({ page }) => {
		const { bowl } = await createBowl(page);
		await page.setViewportSize({ width: 360, height: 640 });
		await page.goto(cook(bowl, 1));
		await expect(bar(page)).toBeVisible();
		const hit = () =>
			bar(page).evaluate((node) => {
				const { left, top, bottom } = node.getBoundingClientRect();
				let height = 0;
				for (let y = top - 20; y < bottom + 20; y++)
					if (node.contains(document.elementFromPoint(left + 40, y))) height++;
				return height;
			});
		await expect.poll(hit).toBeGreaterThanOrEqual(44);
	});

	test('Back folds it and stays in the recipe, also after a reload', async ({ page }) => {
		const { bowl } = await createBowl(page);
		await page.setViewportSize({ width: 360, height: 780 });
		await page.goto(`/recipes/${bowl.slug}`);
		await page.goto(cook(bowl, 1));
		await bar(page).click();
		await expect(rows(page)).toHaveCount(3);
		await page.goBack();
		await expect(rows(page)).toHaveCount(0);
		await expect(page).toHaveURL(cook(bowl, 1));

		await bar(page).click();
		await expect(rows(page)).toHaveCount(3);
		await page.reload();
		await expect(rows(page)).toHaveCount(3);
		await page.goBack();
		await expect(rows(page)).toHaveCount(0);
		await expect(page).toHaveURL(cook(bowl, 1));
		await page.goBack();
		await expect(page).toHaveURL(`/recipes/${bowl.slug}`);
	});

	test('in a linked recipe a reload keeps what is open, and Back only closes it', async ({
		page
	}) => {
		const { tart, dough } = await tartAndDough(page);
		await page.setViewportSize({ width: 360, height: 780 });
		await page.goto(cook(tart, 2));
		await switchTo(page, dough.title);
		await expect(page).toHaveURL(inside(dough, tart));
		const ingredients = page.getByRole('button', { name: /^Ingredients · / });
		for (const [open, shown] of [
			[bar(page), rows(page).first()],
			[ingredients, sheet(page)]
		]) {
			await open.click();
			await expect(shown).toBeVisible();
			await page.reload();
			await expect(shown).toBeVisible();
			await page.goBack();
			await expect(shown).toBeHidden();
			await expect(page).toHaveURL(inside(dough, tart));
		}
		await page.goBack();
		await expect(page).toHaveURL(cook(tart, 2));
	});

	test('the type size opens above it', async ({ page }) => {
		const { bowl, nut } = await createBowl(page);
		for (const size of [
			{ width: 360, height: 780 },
			{ width: 1280, height: 800 }
		]) {
			await page.setViewportSize(size);
			await page.goto(inside(nut, bowl));
			await page.getByRole('button', { name: 'Type size', exact: true }).click();
			const largest = page.getByRole('radio', { name: 'Double Pica' });
			await largest.click();
			await expect(largest).toBeChecked();
		}
	});

	test('lies over the step until a step, a tap beside it, Escape or a choice folds it', async ({
		page
	}) => {
		const { bowl, nut } = await createBowl(page);
		await page.setViewportSize({ width: 360, height: 780 });
		await page.goto(cook(bowl, 1));
		const stepTop = () =>
			page.locator('[data-step-text]').evaluate((el) => el.getBoundingClientRect().top);
		await page.evaluate(() => document.fonts.ready);
		// Opened and folded again until it stood still around the opening.
		await expect(async () => {
			const top = await stepTop();
			await bar(page).click();
			try {
				await expect(rows(page)).toHaveCount(3);
				expect(await stepTop()).toBe(top);
			} finally {
				await page.keyboard.press('Escape');
				await expect(rows(page)).toHaveCount(0);
			}
			// eslint-disable-next-line e2e/to-pass -- one-way: the step stands once its fonts are in, and each try closes what it opened
		}).toPass();
		await bar(page).click();
		await expect(rows(page)).toHaveCount(3);

		const looks = await rows(page).evaluateAll((all) =>
			all.map((row) => ({
				height: row.getBoundingClientRect().height,
				book: row.querySelectorAll('.lucide-book-open').length
			}))
		);
		expect(looks).toEqual(Array(3).fill({ height: looks[0].height, book: 1 }));

		// A tap beside it only folds it: the big button under the tap does nothing.
		for (const under of [next(page), page.locator('header p').filter({ hasText: 'Step 1 of 2' })]) {
			const { x, y, width, height } = (await under.boundingBox())!;
			await page.mouse.click(x + width / 2, y + height / 2);
			await expect(rows(page)).toHaveCount(0);
			await expect(page).toHaveURL(cook(bowl, 1));
			await bar(page).click();
			await expect(rows(page)).toHaveCount(3);
		}
		await page.keyboard.press('Escape');
		await expect(rows(page)).toHaveCount(0);
		await next(page).click();
		await counter(page, 'Step 2 of 2');
		await expect(page).toHaveURL(cook(bowl, 2));
		await bar(page).click();
		await rows(page).first().click();
		await expect(rows(page)).toHaveCount(0);
		await expect(bar(page)).toBeFocused();

		await page.keyboard.press('Enter');
		await expect(rows(page).first()).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(rows(page).nth(1)).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(rows(page)).toHaveCount(0);
		await expect(page).toHaveURL(cook(bowl, 2));

		await bar(page).click();
		await rows(page).filter({ hasText: nut.title }).click();
		await expect(page).toHaveURL(new RegExp(`/${nut.slug}/cook`));
		await expect(rows(page)).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(page).toHaveURL(cook(bowl, 2));
		await expect(rows(page)).toHaveCount(0);
	});
});

test.describe('timers across recipes', { tag: '@desktop-only' }, () => {
	/** A sandwich and the mayonnaise it links, whose step 2 takes two minutes. */
	async function createClub(page: Page) {
		await page.clock.install({ time: '2026-03-02T08:00:00Z' });
		const token = uniqueToken();
		const mayo = await create(page, {
			title: `Lemon basil mayonnaise ${token}`,
			servings: 4,
			ingredientGroups: lines(line('Oil', 200, { unit: 'ml' })),
			steps: [step('Weigh the Oil.', ['Oil']), step('Blend for 2 minutes.', [], 2)]
		});
		const club = await create(page, {
			title: `Club ${token}`,
			ingredientGroups: lines(link(mayo, 'Mayonnaise'), line('Toast', 6)),
			steps: [step('Toast the bread.'), step('Spread the Mayonnaise.', ['Mayonnaise'])]
		});
		await page.goto(inside(mayo, club, 2));
		await page.getByRole('button', { name: 'Start timer: 2 minutes', exact: true }).click();
		await page.keyboard.press('Escape');
		await expect(page).toHaveURL(cook(club, 2));
		return { mayo, club };
	}
	/** The line that the screen stays on makes the sheet below the step taller. */
	const keepAwake = (page: Page) =>
		page.addInitScript(() => {
			const request = async () =>
				Object.assign(new EventTarget(), { released: false, release: async () => {} });
			Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
		});
	const ring = async (page: Page) => {
		await page.clock.fastForward(2 * 60_000);
		await expect(page.getByRole('alert')).toBeVisible();
	};

	test('the bar shows a ring, then a bell with the name', async ({ page }) => {
		await page.setViewportSize({ width: 767, height: 900 });
		const { mayo } = await createClub(page);
		await expect(bar(page)).toContainText('timer running');
		await ring(page);
		await expect(bar(page)).toContainText('timer done');
		await expect(bar(page).getByText(mayo.title)).toBeVisible();
	});

	test('a paused timer says so, in the bar and in the list it opens', async ({ page }) => {
		await page.setViewportSize({ width: 767, height: 900 });
		await createClub(page);
		await page
			.locator('[data-timer-dock]')
			.getByRole('button', { name: 'Show all timers' })
			.click();
		await page
			.locator('[data-timer-dock]')
			.getByRole('button', { name: /^Pause/ })
			.click();
		await expect(bar(page)).toContainText('timer paused');
		await bar(page).click();
		await expect(page.locator('[data-rows]').getByText('· paused')).toBeVisible();
	});

	test('a ringing banner names recipe and step and leads there', async ({ page }) => {
		await page.setViewportSize({ width: 360, height: 640 });
		const { mayo, club } = await createClub(page);
		await expect(bar(page)).toBeVisible();
		await ring(page);
		// On a short phone it takes the control's place.
		await expect(bar(page)).toHaveCount(0);
		const banner = page.getByRole('alert');
		await expect(banner).toContainText(mayo.title);
		await expect(banner.locator('[data-timer-name]')).toHaveText(`${mayo.title} · Step 2`);
		await expectNamesWhole(banner.locator('[data-timer-name]'));
		await banner.getByRole('button', { name: `Open ${mayo.title}` }).click();
		await expect(page).toHaveURL(inside(mayo, club, 2));
		await expect(banner).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(page).toHaveURL(cook(club, 2));
	});

	test('on a small phone a ringing banner leaves the step in view', async ({ page }) => {
		await keepAwake(page);
		await page.setViewportSize({ width: 320, height: 568 });
		await page.clock.install({ time: '2026-03-02T08:00:00Z' });
		const token = uniqueToken();
		const title = `Geschmorte Schwarzwälder Ofentomaten mit Knoblauch, Zitrone und ${token}`;
		const tomatoes = await create(page, { title, steps: [step('Stew for 50 minutes.', [], 50)] });
		const roast = await create(page, {
			title: `Roast ${token}`,
			ingredientGroups: lines(link(tomatoes, 'Tomatoes')),
			steps: [step('Carve it.'), step('Serve it.')]
		});
		await page.goto(cook(tomatoes, 1));
		await page.getByRole('button', { name: 'Start timer: 50 minutes', exact: true }).click();
		await page.goto(cook(roast, 1));
		await expect(page.locator('[data-timer-dock]')).toBeVisible();
		await page.clock.fastForward(50 * 60_000);
		const banner = page.getByRole('alert');
		await expect(banner.getByRole('button', { name: `Open ${title}` })).toBeVisible();
		await expect.poll(async () => (await banner.boundingBox())!.height).toBeLessThanOrEqual(90);
		await expect(page.getByText('Carve it.', { exact: true })).toBeInViewport({ ratio: 1 });
		await expectStepWhole(page);
		await expect(next(page)).toBeInViewport({ ratio: 1 });
	});

	test('a toast stands below the controls and a ringing banner', async ({ page }) => {
		const { club } = await createClub(page);
		await page.goto(cook(club, 0));
		// A toast is there for eight seconds, which the page's clock now holds;
		// the two minutes of the timer are not up yet.
		await page.clock.pauseAt('2026-03-02T08:01:00Z');
		await ring(page);
		const off = page.getByRole('alert').getByRole('button', { name: 'Off', exact: true });
		const toast = page.locator('[data-sonner-toast]').first();
		for (const size of [
			{ width: 375, height: 667 },
			{ width: 360, height: 780 }
		]) {
			await page.setViewportSize(size);
			await page.getByRole('button', { name: 'Start over', exact: true }).click();
			await expect(toast).toBeVisible();
			const { y, height } = (await page.getByRole('alert').boundingBox())!;
			await expect.poll(async () => (await toast.boundingBox())!.y).toBeGreaterThan(y + height);
			// A trial click fails when anything lies over it.
			for (const control of [
				off,
				page.getByRole('button', { name: 'To step 1', exact: true }),
				page.getByRole('button', { name: 'Type size', exact: true })
			])
				await control.click({ trial: true });
			await page.getByRole('button', { name: 'Undo', exact: true }).click();
			await page.clock.runFor(1_000);
			await expect(toast).toHaveCount(0);
		}

		// Nothing rings, and the header is what it must leave free.
		await off.click();
		await expect(page.getByRole('alert')).toHaveCount(0);
		await page.getByRole('button', { name: 'Start over', exact: true }).click();
		await expect(toast).toBeVisible();
		const { y, height } = (await bar(page).boundingBox())!;
		await expect.poll(async () => (await toast.boundingBox())!.y).toBeGreaterThan(y + height);
		for (const name of ['Type size', 'To step 1'])
			await page.getByRole('button', { name }).click({ trial: true });
	});

	test('a timer of the tart leads to its own step, not the one left', async ({ page }) => {
		await page.clock.install({ time: '2026-03-02T08:00:00Z' });
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const tart = await create(page, {
			title: `Tart ${token}`,
			ingredientGroups: lines(link(dough, 'Dough')),
			steps: [step('Heat for 9 minutes.', [], 9), step('Roll out the Dough.', ['Dough'])]
		});
		await page.goto(cook(tart, 1));
		await page.getByRole('button', { name: 'Start timer: 9 minutes', exact: true }).click();
		await next(page).click();
		await chip(page, dough.title).click();
		await counter(page, 'Step 1 of 2');
		await page
			.locator('[data-timer-dock]')
			.getByRole('button')
			.filter({ hasText: tart.title })
			.first()
			.click();
		await expect(page).toHaveURL(cook(tart, 1));
		await counter(page, 'Step 1 of 2');
		await expect(page.getByText(/^Heat for/)).toBeVisible();
	});

	test('on its side a phone keeps the step readable beside a timer', async ({ page }) => {
		await page.setViewportSize({ width: 780, height: 360 });
		await createClub(page);
		const whole = async () => {
			await expectStepWhole(page);
			await expect(page.locator('section[data-step] p')).toBeInViewport({ ratio: 1 });
		};
		await expect(page.locator('footer [data-timer-dock]')).toBeVisible();
		await whole();
		await ring(page);
		await expect(page.locator('header').getByRole('alert')).toBeVisible();
		await whole();
	});

	test('on its side a phone opens the timers from the lower edge of the capsule', async ({
		page
	}) => {
		await page.setViewportSize({ width: 844, height: 390 });
		const { mayo, club } = await createClub(page);
		const edge = () =>
			page
				.locator('[data-timer-dock] .bg-time:visible')
				.evaluate((el) => el.getBoundingClientRect().bottom);
		// The capsule has one line in another recipe, two in the timer's own.
		for (const url of [cook(club, 2), cook(mayo, 2)]) {
			await page.goto(url);
			const show = page.getByRole('button', { name: /^Show all timers/ });
			await expect(show).toBeVisible();
			const capsule = await edge();
			await show.click();
			expect(await edge()).toBe(capsule);
			await page.getByRole('button', { name: 'Hide timers', exact: true }).click();
			await expect(show).toBeVisible();
		}
	});

	test('on a small phone’s side the open timers are whole, and one can be stopped', async ({
		page
	}) => {
		await page.setViewportSize({ width: 568, height: 320 });
		const { mayo, club } = await createClub(page);
		const dock = page.locator('[data-timer-dock]');
		const previous = page.locator('footer').getByRole('button', { name: 'Back', exact: true });
		for (const url of [cook(club, 2), cook(mayo, 2)]) {
			await page.goto(url);
			const show = page.getByRole('button', { name: /^Show all timers/ });
			await expect(show).toBeVisible();
			const place = await previous.boundingBox();
			await show.click();
			// The panel lies over the row, which stays as it is.
			await expect.poll(() => previous.boundingBox()).toEqual(place);
			const stop = dock.getByRole('button', { name: /^Stop/ });
			await expect(stop).toBeInViewport({ ratio: 1 });
			await expect(async () => {
				const time = await dock.locator('span:text-matches("^done "):visible').boundingBox();
				const end = await stop.boundingBox();
				expect(time!.x + time!.width).toBeLessThanOrEqual(end!.x);
				// eslint-disable-next-line e2e/to-pass -- one-way: the open panel stands once it has unfolded
			}).toPass();
		}
		await dock.getByRole('button', { name: /^Stop/ }).click();
		await expect(dock).toHaveCount(0);
	});

	test('the open timers close with the step they open, and the keys page again', async ({
		page
	}) => {
		await page.setViewportSize({ width: 568, height: 320 });
		const { mayo } = await createClub(page);
		const dock = page.locator('[data-timer-dock]');
		const show = page.getByRole('button', { name: /^Show all timers/ });
		await page.goto(cook(mayo, 2));
		await expect(show).toBeVisible();
		await page.keyboard.press('ArrowLeft');
		await counter(page, 'Step 1 of 2');
		await show.click();
		await dock.getByRole('button').filter({ hasText: 'Step 2' }).click();
		await counter(page, 'Step 2 of 2');
		await expect(show).toBeVisible();
		await page.keyboard.press('ArrowLeft');
		await counter(page, 'Step 1 of 2');
		await page.keyboard.press('ArrowRight');
		await counter(page, 'Step 2 of 2');
		await show.click();
		await dock.getByRole('button', { name: /^Stop/ }).click();
		await expect(dock).toHaveCount(0);
	});

	// The panel goes with its last timer: the next one starts as the capsule,
	// and Escape leaves at once.
	test('after the last timer the next one starts as the capsule', async ({ page }) => {
		await page.setViewportSize({ width: 568, height: 320 });
		const { mayo } = await createClub(page);
		const dock = page.locator('[data-timer-dock]');
		const show = page.getByRole('button', { name: /^Show all timers/ });
		const stop = dock.getByRole('button', { name: /^Stop/ });
		const start = page.getByRole('button', { name: 'Start timer: 2 minutes', exact: true });
		await page.goto(cook(mayo, 2));
		await show.click();
		await stop.click();
		await expect(dock).toHaveCount(0);
		const [upright, low] = [
			{ width: 390, height: 844 },
			{ width: 568, height: 320 }
		];
		for (const size of [upright, upright, low, low]) {
			await page.setViewportSize(size);
			await start.click();
			await expect(show).toBeVisible();
			await show.click();
			await stop.click();
			await expect(dock).toHaveCount(0);
		}
		await page.keyboard.press('Escape');
		await expect(page).toHaveURL(`/recipes/${mayo.slug}`);
	});

	for (const [length, start] of [
		['a short', 'Brioche buns'],
		['a long', 'Slowly braised Black Forest oven tomatoes with garlic, lemon and']
	]) {
		test(`on its side a phone keeps the step readable beside the timer of a linked recipe with ${length} name`, async ({
			page
		}) => {
			await page.setViewportSize({ width: 568, height: 320 });
			await page.clock.install({ time: '2026-03-02T08:00:00Z' });
			const token = uniqueToken();
			const title = length === 'a long' ? `${start} ${token}`.padEnd(72, 'x') : `${start} ${token}`;
			const buns = await create(page, { title, steps: [step('Prove for 50 minutes.', [], 50)] });
			const burger = await create(page, {
				title: `Burger ${uniqueToken()}`,
				ingredientGroups: lines(link(buns, 'Buns')),
				steps: [step('Halve the Buns and toast them briefly in a dry pan.', ['Buns'])]
			});
			await page.goto(cook(buns, 1));
			await page.getByRole('button', { name: 'Start timer: 50 minutes', exact: true }).click();
			await page.goto(cook(burger, 1));
			// Cut to one line on the screen, whole in the name of the button.
			const capsule = page.getByRole('button', { name: `Show all timers · ${title} · Step 1` });
			await expect(capsule).toBeVisible();
			await expect.poll(async () => (await capsule.boundingBox())!.height).toBeLessThanOrEqual(56);
			const done = page.locator('footer').getByRole('button', { name: 'Done', exact: true });
			await expect(async () => {
				const [box, beside] = [await capsule.boundingBox(), await done.boundingBox()];
				expect(box!.x + box!.width).toBeLessThanOrEqual(beside!.x);
				// eslint-disable-next-line e2e/to-pass -- one-way: the capsule is cut once, then stands
			}).toPass();
			const text = page.locator('section[data-step] p');
			await expect(text).toBeInViewport({ ratio: 1 });
			await expect
				.poll(() => page.locator('section[data-step]').evaluate((el) => el.clientHeight))
				.toBeGreaterThanOrEqual(80);

			// It rings on one row too, and leaves the step and the footer in view.
			await page.clock.fastForward(50 * 60_000);
			const banner = page.getByRole('alert');
			await expect(banner.locator('[data-timer-name]')).toHaveText(`${title} · Step 1`);
			await expect(banner.getByRole('button', { name: `Open ${title}` })).toBeVisible();
			await expect.poll(async () => (await banner.boundingBox())!.height).toBeLessThanOrEqual(56);
			await expect(text).toBeInViewport({ ratio: 1 });
			await expect(done).toBeInViewport({ ratio: 1 });
			await done.click({ trial: true });
			await banner.getByRole('button', { name: 'Off', exact: true }).click();
			await expect(banner).toHaveCount(0);
		});
	}

	test('on its side a phone keeps the step readable under a long recipe name', async ({ page }) => {
		await keepAwake(page);
		await page.setViewportSize({ width: 568, height: 320 });
		const token = uniqueToken();
		const title = `Geschmorte Schwarzwälder Ofentomaten mit Knoblauch, Zitrone und ${token}`;
		const tomatoes = await create(page, {
			title,
			ingredientGroups: lines(line('Garlic', 1)),
			steps: [step('Chop them.'), step('Serve.')]
		});
		const roast = await create(page, {
			title: `Sonntagsbraten der Familie Winterhalter mit dunkler Soße ${token}`,
			ingredientGroups: lines(link(tomatoes, 'Tomatoes')),
			steps: [step('Roast the Tomatoes for 90 minutes.', ['Tomatoes'], 90)]
		});
		await page.goto(cook(roast, 1));
		await page.getByRole('button', { name: 'Start timer: 90 minutes', exact: true }).click();
		await page.goto(inside(tomatoes, roast, 1, 1));
		// Cut on the screen, whole in the name of the button and in the open list.
		await expect(bar(page)).toHaveAccessibleName(new RegExp(title));
		const box = page.locator('section[data-step]');
		for (const [words, forth] of [
			['Chop them.', 'Next'],
			['Serve.', `Keep cooking ${roast.title}`]
		]) {
			await expect(box.getByText(words)).toBeInViewport({ ratio: 1 });
			await expect.poll(() => box.evaluate((el) => el.clientHeight)).toBeGreaterThanOrEqual(60);
			const button = page.locator('footer').getByRole('button', { name: forth, exact: true });
			await expect(button).toBeInViewport({ ratio: 1 });
			if (forth === 'Next') await button.click();
		}
		await bar(page).click();
		await expectNamesWhole(rows(page).getByText(title));
	});

	/** Three timers on a phone on its side, seen from the club's last step. */
	async function threeTimers(page: Page) {
		await keepAwake(page);
		await page.setViewportSize({ width: 568, height: 320 });
		const { club } = await createClub(page);
		const other = await create(page, {
			title: `Dumplings ${uniqueToken()}`,
			steps: [step('Steam for 9 minutes.', [], 9), step('Rest for 20 minutes.', [], 20)]
		});
		await page.goto(cook(other, 1));
		await page.getByRole('button', { name: 'Start timer: 9 minutes', exact: true }).click();
		await page.goto(cook(other, 2));
		await page.getByRole('button', { name: 'Start timer: 20 minutes', exact: true }).click();
		await page.goto(cook(club, 2));
		await expect(page.getByText('Screen stays on', { exact: true })).toBeVisible();
		const dock = page.locator('[data-timer-dock]');
		return {
			club,
			other,
			dock,
			show: page.getByRole('button', { name: /^Show all timers/ }),
			hide: page.getByRole('button', { name: 'Hide timers', exact: true }),
			stops: dock.getByRole('button', { name: /^Stop/ })
		};
	}

	test('on its side a phone closes the open timers alone', async ({ page }) => {
		const { club, dock, show, hide, stops } = await threeTimers(page);
		const previous = page.locator('footer').getByRole('button', { name: 'Back', exact: true });
		const next = page.locator('footer').getByRole('button', { name: 'Done', exact: true });

		await show.click();
		await hide.click();
		await expect(hide).toHaveCount(0);
		await expect(page.locator('[data-rows]')).toHaveCount(0);

		await show.click();
		await page.keyboard.press('Escape');
		await expect(hide).toHaveCount(0);
		await expect(show).toBeFocused();

		// Back stays in view left of the panel, the end of "Done" right of it: a
		// tap there closes the panel and does nothing else.
		const panel = dock.locator('.bg-time:visible');
		for (const [button, at] of [
			[previous, 0.5],
			[next, 0.95]
		] as const) {
			await show.click();
			await expect(stops).toHaveCount(3);
			const { x, y, width, height } = (await button.boundingBox())!;
			if (button === previous)
				await expect
					.poll(async () => (await panel.boundingBox())!.x)
					.toBeGreaterThanOrEqual(x + width);
			await page.mouse.click(x + width * at, y + height / 2);
			await expect(hide).toHaveCount(0);
			await expect(page).toHaveURL(cook(club, 2));
		}
	});

	test('on its side a phone closes the open timers for a banner', async ({ page }) => {
		const { other, dock, show, hide, stops } = await threeTimers(page);
		await show.click();
		await expect(stops).toHaveCount(3);

		// The banner rings in the header, which the panel must not cover.
		await ring(page);
		await expect(hide).toHaveCount(0);
		await expect(show).toBeVisible();

		// Over a banner that rings already it stays, until the next one rings.
		await show.click();
		const resume = dock.getByRole('button', { name: /^Resume/ });
		await dock
			.getByRole('button', { name: /^Pause/ })
			.first()
			.click();
		await expect(resume).toBeVisible();
		await expect(hide).toBeVisible();
		await resume.click();
		await page.clock.fastForward(8 * 60_000);
		await expect(page.getByRole('alert')).toHaveCount(2);
		await expect(hide).toHaveCount(0);

		// It closes with the timer that it opens.
		await show.click();
		await dock.getByRole('button').filter({ hasText: other.title }).click();
		await expect(page).toHaveURL(cook(other, 2));
		await expect(hide).toHaveCount(0);
		await expect(show).toBeVisible();
	});

	test('from elsewhere a timer opens its recipe inside the one that links it', async ({ page }) => {
		const { mayo, club } = await createClub(page);
		const other = await create(page, { title: `Other ${uniqueToken()}`, steps: [step('Wait.')] });
		await page.goto(cook(other, 1));
		await page
			.locator('[data-timer-dock]')
			.getByRole('button')
			.filter({ hasText: mayo.title })
			.first()
			.click();
		await expect(page).toHaveURL(inside(mayo, club, 2));
		await page.goBack();
		await expect(page).toHaveURL(cook(club, 2));
	});
});

test.describe('on a short phone', { tag: '@desktop-only' }, () => {
	test.use({ viewport: { width: 320, height: 640 } });

	// What a linked recipe adds must not push a step that fits without it
	// into "Whole step": each case beside the same text in a plain recipe.
	test('a linked recipe costs a step no room', async ({ page }) => {
		const token = uniqueToken();
		const mayo = await create(page, {
			title: `Lemon mayonnaise ${token}`,
			steps: [step('Blend for 2 minutes.', [], 2)]
		});
		const steps = [
			step('Toast the bread and spread it thinly with the Mayonnaise and mustard.', ['Mayonnaise']),
			step('Rest the Mayonnaise for 3 minutes.', ['Mayonnaise'], 3)
		];
		const club = await create(page, {
			title: `Club sandwich ${token}`,
			ingredientGroups: lines(link(mayo, 'Mayonnaise')),
			steps
		});
		const plain = await create(page, {
			title: `Plain sandwich ${token}`,
			ingredientGroups: lines(line('Mayonnaise', 1, { unit: 'serving' })),
			steps
		});
		const expectWhole = async (at: number) => {
			for (const recipe of [plain, club]) {
				await page.goto(cook(recipe, at));
				await counter(page, `Step ${at} of 2`);
				await expectStepWhole(page, recipe.title);
			}
		};
		await expectWhole(1);

		// A timer of the linked recipe, then the step's own.
		await page.goto(inside(mayo, club));
		await page.getByRole('button', { name: 'Start timer: 2 minutes', exact: true }).click();
		await expectWhole(2);
		await page.getByRole('button', { name: 'Start timer: 3 minutes', exact: true }).click();
		await expectStepWhole(page);
	});
});
