import type { Locator, Page } from '@playwright/test';
import type { RecipeCard, RecipeInput, RecipePage } from '../src/lib/api/recipes';
import { coverMotifs } from '../src/lib/recipe/motif';
import {
	createRecipe,
	createUser,
	expect,
	near,
	recipeEdges,
	signInAs,
	stopClock,
	test,
	tinyPng,
	uniqueToken,
	uploadImage
} from './helpers';

/** A 4-servings recipe with round numbers, so scaled quantities are easy to assert. */
function scalingRecipe(title: string): RecipeInput {
	return {
		title,
		description: '',
		servings: 4,
		prepMinutes: null,
		cookMinutes: null,
		sourceUrl: null,
		sourceName: null,
		tags: [],
		ingredientGroups: [
			{
				name: null,
				ingredients: [
					{ quantity: 200, unit: 'g', name: 'Flour', note: null },
					{ quantity: 1, unit: 'pinch', name: 'Salt', note: null }
				]
			}
		],
		steps: [
			{ text: 'Mix the flour and salt.', references: [], times: [] },
			{ text: 'Add the water.', references: [], times: [] },
			{ text: 'Knead and leave to rest.', references: [], times: [] }
		]
	};
}

/** An ingredient's row; its number and its unit are separate cells of the list's grid. */
function ingredient(scope: Page | Locator, name: string) {
	// `has` resolves against each row, so the checkbox locator starts at the page.
	const page = 'page' in scope ? scope.page() : scope;
	return scope
		.getByRole('listitem')
		.filter({ has: page.getByRole('checkbox', { name, exact: true }) });
}

/**
 * Follows whichever cook-mode entry point the viewport shows (top bar link or
 * sticky CTA). Both are in the DOM on every project - the top bar is only
 * `hidden md:flex` - so the visible one has to be picked, not the first one.
 */
async function startCookMode(page: Page) {
	await page
		.getByRole('link', { name: /^(Start cook|Cook) mode$/ })
		.filter({ visible: true })
		.first()
		.click();
	// The step on screen is in the URL.
	await expect(page).toHaveURL(/\/recipes\/[^/]+\/cook\?step=1$/);
}

test(
	'scales quantities with the servings stepper and keeps the choice',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const recipe = await createRecipe(page, scalingRecipe(`Scaled ${uniqueToken()}`));

		await page.goto(`/recipes/${recipe.slug}`);
		await expect(page.getByText('4 servings', { exact: true })).toBeVisible();
		await expect(ingredient(page, 'Flour')).toHaveText(/^\s*200\s*g\s*Flour\s*$/);
		await expect(page.getByRole('button', { name: 'Back to 4 servings', exact: true })).toHaveCount(
			0
		);

		const more = page.getByRole('button', { name: 'More servings', exact: true });
		for (let i = 0; i < 4; i++) {
			await more.click();
		}
		await expect(page.getByText('8 servings', { exact: true })).toBeVisible();
		await expect(ingredient(page, 'Flour')).toHaveText(/^\s*400\s*g\s*Flour\s*$/);
		await expect(ingredient(page, 'Salt')).toHaveText(/^\s*2\s*pinch\s*Salt\s*$/);
		await expect(page.getByText('For 8 servings · ×2', { exact: true })).toBeVisible();

		// The choice lives in localStorage under the recipe id, so a reload keeps it.
		await page.reload();
		await expect(page.getByText('8 servings', { exact: true })).toBeVisible();
		await expect(ingredient(page, 'Flour')).toHaveText(/^\s*400\s*g\s*Flour\s*$/);

		await page.getByRole('button', { name: 'Back to 4 servings', exact: true }).click();
		await expect(page.getByText('4 servings', { exact: true })).toBeVisible();
		await expect(ingredient(page, 'Flour')).toHaveText(/^\s*200\s*g\s*Flour\s*$/);
		await expect(page.getByRole('button', { name: 'Back to 4 servings', exact: true })).toHaveCount(
			0
		);

		// "Back to 4" removes the stored choice, it does not store the baseline:
		// after a reload the page is back to the recipe's own servings.
		await page.reload();
		await expect(page.getByText('4 servings', { exact: true })).toBeVisible();
		await expect(ingredient(page, 'Flour')).toHaveText(/^\s*200\s*g\s*Flour\s*$/);
		await expect(page.getByRole('button', { name: 'Back to 4 servings', exact: true })).toHaveCount(
			0
		);
	}
);

test(
	'copies the open ingredients as a shopping list and the whole list',
	{ tag: '@desktop-only' },
	async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		const recipe = await createRecipe(page, scalingRecipe(`Slip ${uniqueToken()}`));
		await page.clock.install();
		await page.goto(`/recipes/${recipe.slug}`);
		const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
		const slip = page.getByRole('button', { name: 'Copy', exact: true });

		await expect(slip).toHaveAccessibleDescription('2 of 2 ingredients · for 4 servings');
		await page.getByRole('checkbox', { name: 'Salt', exact: true }).click();
		await page.getByRole('button', { name: 'More servings', exact: true }).click();
		await expect(slip).toHaveAccessibleDescription('1 of 2 ingredients · for 5 servings');

		// The page's clock stands still, so a toast stays up however slow the run.
		await stopClock(page);
		await slip.click();
		await expect(page.getByText('Shopping list copied', { exact: true })).toBeVisible();
		await expect.poll(clipboard).toBe('250 g Flour');

		await page.getByRole('button', { name: 'Copy full list', exact: true }).click();
		await expect(page.getByText('Ingredients copied', { exact: true })).toBeVisible();
		await expect.poll(clipboard).toBe('250 g Flour\n1 ¼ pinch Salt');

		// With nothing left to buy the copy button goes; adding to a list stays.
		await page.getByRole('checkbox', { name: 'Flour', exact: true }).click();
		await expect(slip).toHaveCount(0);
		await expect(page.getByText('Everything is in the house', { exact: true })).toBeVisible();
		await expect(
			page.getByRole('button', { name: 'Add to shopping list', exact: true })
		).toBeVisible();
	}
);

test(
	'an ingredient tick takes a 44px tap on a phone',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		// From md the rows are denser than 44px, as every dense row there is.
		await page.setViewportSize({ width: 390, height: 844 });
		const recipe = await createRecipe(page, scalingRecipe(`Tap ${uniqueToken()}`));
		await page.goto(`/recipes/${recipe.slug}`);
		const tick = page.getByRole('checkbox', { name: 'Flour', exact: true });
		await expect(tick).toBeVisible();
		// Hits, not classes: how far from the circle's center a tap still lands on it.
		const reach = await tick.evaluate((b) => {
			const q = b.getBoundingClientRect();
			const [cx, cy] = [q.left + q.width / 2, q.top + q.height / 2];
			const at = (dx: number, dy: number) => document.elementFromPoint(cx + dx, cy + dy) === b;
			const walk = (dx: number, dy: number) => {
				let n = 0;
				while (at(dx * (n + 1), dy * (n + 1))) n++;
				return n;
			};
			return { width: walk(-1, 0) + walk(1, 0) + 1, height: walk(0, -1) + walk(0, 1) + 1 };
		});
		expect(reach.width).toBeGreaterThanOrEqual(44);
		expect(reach.height).toBeGreaterThanOrEqual(44);
		// A tap beside the circle ticks it.
		const box = (await tick.boundingBox())!;
		await page.mouse.click(box.x - 8, box.y + box.height / 2);
		await expect(tick).toBeChecked();
	}
);

test("a tap on an ingredient's name or amount ticks it", async ({ page, isMobile }) => {
	const recipe = await createRecipe(page, scalingRecipe(`Row ${uniqueToken()}`));
	const press = (target: Locator) => (isMobile ? target.tap() : target.click());
	await page.goto(`/recipes/${recipe.slug}`);
	const row = ingredient(page, 'Flour');
	const tick = page.getByRole('checkbox', { name: 'Flour', exact: true });
	await press(row.getByText('Flour'));
	await expect(tick).toBeChecked();
	await press(row.getByText('200'));
	await expect(tick).not.toBeChecked();

	// The cook-mode sheet renders the same list.
	await page.goto(`/recipes/${recipe.slug}/cook`);
	await page.getByRole('button', { name: 'Ingredients · 2', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Ingredients' });
	await press(ingredient(sheet, 'Salt').getByText('Salt'));
	await expect(sheet.getByRole('checkbox', { name: 'Salt' })).toBeChecked();
});

test(
	'opens cook mode from the recipe and walks the steps with the keyboard',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const recipe = await createRecipe(page, scalingRecipe(`Cooking ${uniqueToken()}`));

		await page.goto(`/recipes/${recipe.slug}`);
		await startCookMode(page);

		// Full screen: the app shell (bottom nav is a <nav>) is not rendered.
		await expect(page.getByRole('navigation')).toHaveCount(0);
		await expect(page.getByText('Step 1 of 3', { exact: true })).toBeVisible();
		await expect(page.getByText('Mix the flour and salt.', { exact: true })).toBeVisible();
		const progress = page.getByRole('progressbar', { name: 'Progress' });
		await expect(progress).toHaveAttribute('aria-valuenow', '1');
		await expect(progress).toHaveAttribute('aria-valuemax', '3');
		await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeDisabled();

		await page.keyboard.press('ArrowRight');
		await expect(page.getByText('Step 2 of 3', { exact: true })).toBeVisible();
		await expect(page.getByText('Add the water.', { exact: true })).toBeVisible();
		await expect(progress).toHaveAttribute('aria-valuenow', '2');

		await page.keyboard.press('ArrowLeft');
		await expect(page.getByText('Step 1 of 3', { exact: true })).toBeVisible();
		await expect(progress).toHaveAttribute('aria-valuenow', '1');

		// The buttons do the same as the keys; the last step swaps "Next" for "Done".
		await page.getByRole('button', { name: 'Next', exact: true }).click();
		await page.getByRole('button', { name: 'Next', exact: true }).click();
		await expect(page.getByText('Step 3 of 3', { exact: true })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Next', exact: true })).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
		// ArrowRight on the last step stays put.
		await page.keyboard.press('ArrowRight');
		await expect(page.getByText('Step 3 of 3', { exact: true })).toBeVisible();

		await page.keyboard.press('Escape');
		await expect(page).toHaveURL(`/recipes/${recipe.slug}`);
	}
);

test(
	'back and forward return to the step the cook was on',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const recipe = await createRecipe(page, scalingRecipe(`Return ${uniqueToken()}`));

		await page.goto(`/recipes/${recipe.slug}`);
		await startCookMode(page);
		await page.getByRole('button', { name: 'Next', exact: true }).click();
		await expect(page).toHaveURL(`/recipes/${recipe.slug}/cook?step=2`);

		// The step is written with replaceState, which leaves `page.url` at
		// ?step=1; forward loaded that one and showed step 1 under ?step=2.
		await page.goBack();
		await expect(page).toHaveURL(`/recipes/${recipe.slug}`);
		await page.goForward();
		await expect(page).toHaveURL(`/recipes/${recipe.slug}/cook?step=2`);
		await expect(page.getByText('Step 2 of 3', { exact: true })).toBeVisible();

		// A step past the end opens the last one, and the URL says so.
		await page.goto(`/recipes/${recipe.slug}/cook?step=99`);
		await expect(page).toHaveURL(`/recipes/${recipe.slug}/cook?step=3`);
	}
);

test(
	'"Done" and the back button return to the recipe',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const recipe = await createRecipe(page, scalingRecipe(`Done ${uniqueToken()}`));

		await page.goto(`/recipes/${recipe.slug}/cook`);
		await page.getByRole('button', { name: 'Back to the recipe', exact: true }).click();
		await expect(page).toHaveURL(`/recipes/${recipe.slug}`);

		await page.goto(`/recipes/${recipe.slug}/cook`);
		await page.getByRole('button', { name: 'Next', exact: true }).click();
		await page.getByRole('button', { name: 'Next', exact: true }).click();
		await page.getByRole('button', { name: 'Done', exact: true }).click();
		await expect(page).toHaveURL(`/recipes/${recipe.slug}`);
	}
);

test(
	'toggles the ingredient sheet and shares the servings with the recipe page',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const recipe = await createRecipe(page, scalingRecipe(`Sheet ${uniqueToken()}`));

		await page.goto(`/recipes/${recipe.slug}/cook`);
		await page.getByRole('button', { name: 'Ingredients · 2', exact: true }).click();
		const sheet = page.getByRole('dialog', { name: 'Ingredients' });
		await expect(sheet).toBeVisible();
		await expect(sheet.getByText('Flour')).toBeVisible();
		await expect(ingredient(sheet, 'Flour')).toHaveText(/^\s*200\s*g\s*Flour\s*$/);

		await sheet.getByRole('button', { name: 'More servings' }).click();
		await expect(sheet.getByText('5 servings', { exact: true })).toBeVisible();
		await expect(ingredient(sheet, 'Flour')).toHaveText(/^\s*250\s*g\s*Flour\s*$/);

		// Ticks are the same session state the detail page uses.
		await sheet.getByRole('checkbox', { name: 'Salt' }).click();
		await expect(sheet.getByRole('checkbox', { name: 'Salt' })).toBeChecked();

		// Tapping the backdrop closes the sheet.
		await page.getByRole('button', { name: 'Close the ingredients', exact: true }).click();
		await expect(sheet).toBeHidden();
		await expect(page).toHaveURL(/\/cook\?step=\d+$/);

		// Escape closes the sheet first and only then leaves cook mode.
		await page.getByRole('button', { name: 'Ingredients · 2', exact: true }).click();
		await expect(sheet).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(sheet).toBeHidden();
		await expect(page).toHaveURL(/\/cook\?step=\d+$/);

		// The arrows are inert while the sheet is open: the cook is reading the list.
		await page.getByRole('button', { name: 'Ingredients · 2', exact: true }).click();
		await expect(sheet).toBeVisible();
		await page.keyboard.press('ArrowRight');
		await expect(page.getByText('Step 1 of 3', { exact: true })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(sheet).toBeHidden();

		await page.goto(`/recipes/${recipe.slug}`);
		await expect(page.getByText('5 servings', { exact: true })).toBeVisible();
		await expect(ingredient(page, 'Flour')).toHaveText(/^\s*250\s*g\s*Flour\s*$/);
		await expect(page.getByRole('checkbox', { name: 'Salt', exact: true })).toBeChecked();
	}
);

test('swipes between steps on touch', { tag: '@mobile-only' }, async ({ page }) => {
	// Real touch input needs CDP: a mouse pointer ignores `touch-action`, so a
	// browser that takes the pan and cancels the pointer would still pass.
	const recipe = await createRecipe(page, scalingRecipe(`Swipe ${uniqueToken()}`));

	await page.goto(`/recipes/${recipe.slug}/cook`);
	const step = page.getByText('Mix the flour and salt.', { exact: true });
	const box = await step.boundingBox();
	if (!box) {
		throw new Error('step text has no bounding box');
	}
	const y = box.y + box.height / 2;
	const cdp = await page.context().newCDPSession(page);
	async function swipe(fromX: number, toX: number) {
		await cdp.send('Input.dispatchTouchEvent', {
			type: 'touchStart',
			touchPoints: [{ x: fromX, y }]
		});
		for (let i = 1; i <= 6; i++) {
			await cdp.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [{ x: fromX + ((toX - fromX) * i) / 6, y }]
			});
		}
		await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
	}

	// 120px leftwards: well past the 50px threshold.
	await swipe(box.x + 200, box.x + 80);
	await expect(page.getByText('Step 2 of 3', { exact: true })).toBeVisible();

	// 20px is below the threshold and must not page.
	await swipe(box.x + 100, box.x + 120);
	await expect(page.getByText('Step 2 of 3', { exact: true })).toBeVisible();

	// Rightwards pages back.
	await swipe(box.x + 80, box.x + 200);
	await expect(page.getByText('Step 1 of 3', { exact: true })).toBeVisible();
});

/** The computed font size of the paragraph that sets the current step. */
async function stepFontSize(page: Page, text: string) {
	return page
		.getByText(text)
		.evaluate((node) => getComputedStyle(node.closest('p') ?? node).fontSize);
}

test('sets the step type size for this visit to cook mode only', async ({ page, isMobile }) => {
	// A phone gets the smaller end of the scale, a large screen the larger;
	// the default in the middle is the same on both.
	const largest = isMobile ? '40px' : '52px';
	const smallest = isMobile ? '19px' : '22px';
	const recipe = await createRecipe(page, scalingRecipe(`Type ${uniqueToken()}`));

	await page.goto(`/recipes/${recipe.slug}`);
	await startCookMode(page);
	await expect.poll(() => stepFontSize(page, 'Mix the flour and salt.')).toBe('30px');

	await page.getByRole('button', { name: 'Type size', exact: true }).click();
	const sizes = page.getByRole('radiogroup', { name: 'Type size' });
	await expect(sizes.getByRole('radio', { name: 'Pica', exact: true })).toBeChecked();
	await sizes.getByRole('radio', { name: 'Double Pica' }).click();
	await expect(sizes.getByRole('radio', { name: 'Double Pica' })).toBeChecked();
	await expect.poll(() => stepFontSize(page, 'Mix the flour and salt.')).toBe(largest);
	await sizes.getByRole('radio', { name: 'Brevier' }).click();
	await expect.poll(() => stepFontSize(page, 'Mix the flour and salt.')).toBe(smallest);
	await sizes.getByRole('radio', { name: 'Double Pica' }).click();

	// Escape closes the specimen, not cook mode.
	await page.keyboard.press('Escape');
	await expect(sizes).toBeHidden();
	await expect(page).toHaveURL(/\/cook\?step=\d+$/);

	// The size holds across steps.
	await page.keyboard.press('ArrowRight');
	await expect(page.getByText('Step 2 of 3', { exact: true })).toBeVisible();
	await expect.poll(() => stepFontSize(page, 'Add the water.')).toBe(largest);

	// Leaving cook mode forgets it: the next visit starts at the default again.
	await page.getByRole('button', { name: 'Back to the recipe', exact: true }).click();
	await expect(page).toHaveURL(`/recipes/${recipe.slug}`);
	await startCookMode(page);
	await expect.poll(() => stepFontSize(page, 'Mix the flour and salt.')).toBe('30px');
});

test(
	'keeps the start of a long step readable at the largest size',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const opening = 'Heat the oven to 200 degrees';
		const long = `${opening}, ${'then stir the sauce slowly while it thickens, '.repeat(8)}and serve.`;
		const recipe = await createRecipe(page, {
			...scalingRecipe(`Long ${uniqueToken()}`),
			steps: [{ text: long, references: [], times: [] }]
		});

		await page.goto(`/recipes/${recipe.slug}/cook`);
		await page.getByRole('button', { name: 'Type size', exact: true }).click();
		await page.getByRole('radio', { name: 'Double Pica' }).click();
		await page.keyboard.press('Escape');
		await expect.poll(() => stepFontSize(page, opening)).toBe('52px');

		// A centered, overflowing step would push its first line above the
		// scroll container, out of reach; it must start at the top instead.
		const step = page.getByText(opening, { exact: false });
		await expect(async () => {
			const [top, scroller] = await step.evaluate((node) => [
				node.getBoundingClientRect().top,
				node.closest('section')!.getBoundingClientRect().top
			]);
			expect(top).toBeGreaterThanOrEqual(scroller);
			// eslint-disable-next-line e2e/to-pass -- one-way: the step is centered once its font is in
		}).toPass();
	}
);

test(
	'keeps a linked word and a long time inside a narrow phone at the largest size',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		// A long word and an amount that never breaks ("(500 ml)") are blocks
		// Chromium measures without hyphenation. The step must still take the
		// column's width, not theirs, or it is clipped on both sides.
		await page.setViewportSize({ width: 360, height: 740 });
		const recipe = await createRecipe(page, {
			...scalingRecipe(`Narrow ${uniqueToken()}`),
			ingredientGroups: [
				{ name: null, ingredients: [{ quantity: 500, unit: 'ml', name: 'Bratenfond', note: null }] }
			],
			steps: [
				{
					text: 'Zwischendurch mit Bratenfond übergießen und 20 bis 25 Minuten garziehen lassen.',
					references: [{ word: 'Bratenfond', groupName: null, ingredientName: 'Bratenfond' }],
					times: [{ phrase: '20 bis 25 Minuten', seconds: 1200, maxSeconds: 1500 }]
				}
			]
		});

		await page.goto(`/recipes/${recipe.slug}/cook`);
		await page.getByRole('button', { name: 'Type size', exact: true }).click();
		await page.getByRole('radio', { name: 'Double Pica' }).click();
		await page.keyboard.press('Escape');

		const step = page.locator('section p');
		await expect(step).toContainText('(500 ml)');
		await expect.poll(() => stepFontSize(page, 'Zwischendurch')).toBe('40px');
		await expect(async () => {
			// The column is the section's content box: its padding is the gutter.
			const [stepWidth, contentWidth, columnWidth] = await step.evaluate((node) => {
				const column = node.parentElement!;
				const style = getComputedStyle(column);
				return [
					node.getBoundingClientRect().width,
					node.scrollWidth,
					column.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
				];
			});
			expect(stepWidth).toBeLessThanOrEqual(columnWidth);
			expect(contentWidth).toBeLessThanOrEqual(columnWidth);
			// The time is wider than the line here, so it wraps inside its own box.
			const [timeLeft, timeRight, columnLeft, columnRight] = await page
				.locator('[data-time]')
				.evaluate((node) => {
					const column = node.closest('p')!.getBoundingClientRect();
					const box = node.getBoundingClientRect();
					return [box.left, box.right, column.left, column.right];
				});
			expect(timeLeft).toBeGreaterThanOrEqual(columnLeft);
			expect(timeRight).toBeLessThanOrEqual(columnRight);
			// eslint-disable-next-line e2e/to-pass -- one-way: the step wraps once its type size is in
		}).toPass();
	}
);

test(
	'keeps long units and wide numbers inside the ingredient list on a narrow phone',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		// The number has a column as wide as the widest number; the unit leads the
		// name and wraps with it, and a German compound hyphenates rather than
		// running past the card.
		await page.setViewportSize({ width: 320, height: 740 });
		const recipe = await createRecipe(page, {
			...scalingRecipe(`Units ${uniqueToken()}`),
			ingredientGroups: [
				{
					name: 'Klopse',
					ingredients: [
						{ quantity: 1, unit: 'Messerspitze', name: 'Muskatnuss', note: 'frisch gerieben' },
						{
							quantity: 1250,
							unit: 'g',
							name: 'gemischtes Hackfleisch vom Rind und Schwein',
							note: null
						},
						{ quantity: null, unit: 'Prise', name: 'Salz', note: null }
					]
				},
				{
					name: 'Sauce',
					ingredients: [
						{ quantity: 2, unit: 'Messerspitzen', name: 'Zitronenabrieb', note: null },
						{ quantity: 500, unit: 'g', name: 'Rinderhackfleischbällchen', note: null }
					]
				}
			]
		});

		await page.goto(`/recipes/${recipe.slug}`);
		await expect(ingredient(page, 'Muskatnuss')).toHaveText(
			/^\s*1\s*Messerspitze\s*Muskatnuss\s*\(frisch gerieben\)\s*$/
		);
		const rows = await page
			.getByRole('listitem')
			.filter({ has: page.getByRole('checkbox') })
			.evaluateAll((items) =>
				items.map((li) => {
					// The checkbox, then the label whose two cells (number, text) sit
					// on the row's grid through `display: contents`.
					const [tick, label] = li.children;
					const [numberCell, textCell] = label.children;
					const box = tick.getBoundingClientRect();
					// Text extents, not cell boxes: a cell keeps a clean box while its
					// text spills out of it, into the name or past the card.
					const extent = (node: Element) => {
						const range = document.createRange();
						range.selectNodeContents(node);
						return range.getBoundingClientRect();
					};
					const number = extent(numberCell);
					const text = extent(textCell);
					const firstLine = textCell.querySelector('.strike')!.getClientRects()[0];
					const card = li.closest('ul')!.getBoundingClientRect();
					return {
						// A row without a number ("Prise Salz") has no edge to line up.
						numberRight: numberCell.textContent!.trim() ? Math.round(number.right) : null,
						clear: number.right <= text.left,
						inside: text.right <= card.right + 0.5,
						// The checkbox sits on the first line, not mid-row.
						boxOnFirstLine:
							Math.abs(box.top + box.height / 2 - (firstLine.top + firstLine.height / 2)) <= 2
					};
				})
			);
		expect(rows).toHaveLength(5);
		expect(new Set(rows.map((row) => row.numberRight).filter((right) => right !== null)).size).toBe(
			1
		);
		for (const row of rows) {
			expect(row).toMatchObject({ clear: true, inside: true, boxOnFirstLine: true });
		}
		await expect
			.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
			.toBeLessThanOrEqual(320);
	}
);

/** The facts card under the title: the servings stepper and the times. */
function facts(page: Page) {
	const card = page.getByTestId('recipe-facts');
	const servings = card.getByRole('group', { name: 'Servings' });
	return {
		card,
		servings,
		fewer: servings.getByRole('button', { name: 'Fewer servings' }),
		more: servings.getByRole('button', { name: 'More servings' }),
		fits: () => card.evaluate((el) => el.scrollWidth <= el.clientWidth)
	};
}

// Times as most recipes have them.
for (const width of [320, 360, 412, 600, 1280]) {
	test(
		`one tap of "+" moves nothing in the recipe header at ${width}px`,
		{ tag: '@desktop-only' },
		async ({ page }) => {
			const timed = await createRecipe(page, {
				...scalingRecipe(`Facts ${uniqueToken()}`),
				prepMinutes: 20,
				cookMinutes: 45
			});
			const { card, servings, more, fits } = facts(page);
			const back = servings.getByRole('button', { name: 'Back to 4 servings' });
			const cook = page
				.getByRole('link', { name: /^(Start cook|Cook) mode$/ })
				.filter({ visible: true })
				.first();
			/** What must not move when "+" is tapped. */
			const frame = async () => ({
				more: await more.boundingBox(),
				card: (await card.boundingBox())!.height,
				cook: (await cook.boundingBox())!.y
			});
			/** Each cell's value and label line bottoms: the servings cell's two grid lines, a time's two spans. */
			const lines = () =>
				card.evaluate((el) =>
					[...el.firstElementChild!.children].map((cell) => {
						const value = (cell.querySelector('[aria-live]') ??
							cell.querySelector('.flex-col > :first-child'))!;
						const label = value.nextElementSibling!;
						return [value, label].map((l) => l.getBoundingClientRect().bottom);
					})
				);
			/**
			 * The gap between the reset link's hit area and each button's, walked
			 * with `elementFromPoint` along the link's middle, and each button's hit
			 * height (hits, not classes).
			 */
			const hitGaps = () =>
				servings.evaluate((group) => {
					const [minus, plus] = group.querySelectorAll<HTMLElement>(':scope > button');
					const link = group.querySelector<HTMLElement>('[aria-live] ~ * button')!;
					const r = link.getBoundingClientRect();
					const y = r.top + r.height / 2;
					const owner = (x: number) => document.elementFromPoint(x, y)?.closest('button');
					const walk = (step: number, target: HTMLElement) => {
						let x = r.left + r.width / 2;
						while (owner(x) === link) x += step;
						const edge = x;
						while (owner(x) !== target && Math.abs(x - edge) < 200) x += step;
						// A walk that never reaches the button measures nothing.
						return owner(x) === target ? Math.abs(x - edge) + 1 : NaN;
					};
					/** A button's hit height through its center: the border takes from an `::after` inset. */
					const reach = (b: HTMLElement) => {
						const q = b.getBoundingClientRect();
						const [cx, cy] = [q.left + q.width / 2, q.top + q.height / 2];
						const at = (dy: number) =>
							document.elementFromPoint(cx, cy + dy)?.closest('button') === b;
						let [up, down] = [0, 0];
						while (at(-up - 1)) up++;
						while (at(down + 1)) down++;
						return up + down + 1;
					};
					return { gaps: [walk(-1, minus), walk(1, plus)], reach: [reach(minus), reach(plus)] };
				});

			await page.setViewportSize({ width, height: 800 });
			await page.goto(`/recipes/${timed.slug}`);
			await expect(servings.getByText('4 servings', { exact: true })).toBeVisible();
			await expect(servings.getByText('as written', { exact: true })).toBeVisible();
			await expect(back).toHaveCount(0);
			await expect.poll(fits).toBe(true);

			// Not "+", not the card, not the button under it. A late font would move all three.
			await page.evaluate(() => document.fonts.ready);
			const before = await frame();
			await more.click();
			await expect(servings.getByText('5 servings', { exact: true })).toBeVisible();
			await expect(back).toHaveText('Back to 4');
			await expect.poll(frame).toEqual(before);
			expect(await fits()).toBe(true);
			const hits = await hitGaps();
			for (const gap of hits.gaps) expect(gap, 'gap').toBeGreaterThanOrEqual(8);
			for (const reach of hits.reach) expect(reach, 'reach').toBeGreaterThanOrEqual(44);

			// From 34rem the card is one row: value lines and label lines share their baselines.
			if (width >= 600) {
				const cells = await lines();
				expect(cells).toHaveLength(3);
				for (const [value, label] of cells) {
					expect(Math.abs(value - cells[0][0]), 'value').toBeLessThanOrEqual(1);
					expect(Math.abs(label - cells[0][1]), 'label').toBeLessThanOrEqual(1);
				}
			}

			// "Back to 4" resets and hands focus to "+".
			await back.click();
			await expect(servings.getByText('4 servings', { exact: true })).toBeVisible();
			await expect(more).toBeFocused();
			await expect.poll(frame).toEqual(before);
		}
	);
}

test(
	'the widest servings fit between the buttons on the narrowest phone',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const recipe = await createRecipe(page, {
			...scalingRecipe(`Widest ${uniqueToken()}`),
			prepMinutes: 20,
			cookMinutes: 45
		});
		const { servings, fewer, more, fits } = facts(page);
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto(`/recipes/${recipe.slug}?servings=88`);
		const value = servings.getByText('88 servings', { exact: true }).filter({ visible: true });
		await expect(value).toBeVisible();
		await expect.poll(fits).toBe(true);
		await expect(async () => {
			const [m, v, p] = [
				(await fewer.boundingBox())!,
				(await value.boundingBox())!,
				(await more.boundingBox())!
			];
			expect(v.x).toBeGreaterThanOrEqual(m.x + m.width);
			expect(v.x + v.width).toBeLessThanOrEqual(p.x);
			// eslint-disable-next-line e2e/to-pass -- one-way: the counted servings keep their column
		}).toPass();
	}
);

for (const { at, value, end } of [
	{ at: 1, value: '1 serving', end: 'fewer' },
	{ at: 99, value: '99 servings', end: 'more' }
] as const) {
	test(
		`at ${value} the button that ends there refuses and keeps the focus`,
		{ tag: '@desktop-only' },
		async ({ page }) => {
			const recipe = await createRecipe(page, scalingRecipe(`End ${uniqueToken()}`));
			const { servings, more, [end]: button } = facts(page);
			await page.goto(`/recipes/${recipe.slug}?servings=${at}`);
			await expect(servings.getByText(value, { exact: true })).toBeVisible();
			await expect(button).toHaveAttribute('aria-disabled', 'true');
			await button.focus();
			await page.keyboard.press('Enter');
			await expect(servings.getByText(value, { exact: true })).toBeVisible();
			await expect(button).toBeFocused();
			await servings.getByRole('button', { name: 'Back to 4 servings' }).click();
			await expect(servings.getByText('4 servings', { exact: true })).toBeVisible();
			await expect(more).toBeFocused();
		}
	);
}

test('a recipe for one counts back to 1 serving', { tag: '@desktop-only' }, async ({ page }) => {
	const single = await createRecipe(page, {
		...scalingRecipe(`Single ${uniqueToken()}`),
		servings: 1
	});
	const { servings } = facts(page);
	await page.goto(`/recipes/${single.slug}?servings=2`);
	const back = servings.getByRole('button', { name: 'Back to 1 serving', exact: true });
	await expect(back).toHaveText('Back to 1');
	await back.click();
	await expect(servings.getByText('1 serving', { exact: true })).toBeVisible();
});

// Long times ("1 hr 30 min") break between hours and minutes where the row
// is tight, and nothing spills out of the card.
test('long times stay inside the facts card', { tag: '@desktop-only' }, async ({ page }) => {
	const long = await createRecipe(page, {
		...scalingRecipe(`Long ${uniqueToken()}`),
		prepMinutes: 90,
		cookMinutes: 150
	});
	const { card, fits } = facts(page);
	await page.goto(`/recipes/${long.slug}?servings=88`);
	for (const width of [320, 360, 600]) {
		await page.setViewportSize({ width, height: 800 });
		await expect(card.getByText('Cook time', { exact: true })).toBeVisible();
		await expect.poll(fits, { message: `${width}px` }).toBe(true);
	}
});

test(
	'without times the servings fill the facts card',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const { card, servings } = facts(page);
		await page.setViewportSize({ width: 1280, height: 900 });
		const bare = await createRecipe(page, scalingRecipe(`Bare ${uniqueToken()}`));
		await page.goto(`/recipes/${bare.slug}`);
		await expect(servings).toBeVisible();
		await expect(card.getByText('Prep time', { exact: true })).toHaveCount(0);
		await expect(async () => {
			const [row, cell] = await card.evaluate((el) =>
				[el.firstElementChild!, el.firstElementChild!.firstElementChild!].map(
					(e) => e.getBoundingClientRect().width
				)
			);
			near(row, cell, 'servings cell');
			// eslint-disable-next-line e2e/to-pass -- one-way: the card is laid out once, then stands
		}).toPass();
	}
);

// From 840px the page is one grid: the photo shares its edges with the
// ingredients, the facts card with the method, and from lg the photo ends
// level with the card. Below lg the head spans both columns over a photo band.
test.describe('the recipe page’s shared column edges', { tag: '@desktop-only' }, () => {
	type Edges = Awaited<ReturnType<typeof recipeEdges>>;
	/** Opens `slug` at a window size and measures until `check` holds: a font or a photo may still arrive. */
	async function expectEdges(
		page: Page,
		slug: string,
		[width, height]: [number, number],
		check: (edges: Edges) => void
	) {
		await page.setViewportSize({ width, height });
		await page.goto(`/recipes/${slug}`);
		await expect(page.getByTestId('recipe-facts')).toBeVisible();
		// eslint-disable-next-line e2e/to-pass -- one-way: the columns settle once photo and fonts are in, then stand
		await expect(async () => check(await recipeEdges(page))).toPass();
	}
	/** A recipe with two photos, `over` on top of the plain one. */
	async function photographed(page: Page, title: string, over: Partial<RecipeInput> = {}) {
		const recipe = await createRecipe(page, {
			...scalingRecipe(`${title} ${uniqueToken()}`),
			...over
		});
		await uploadImage(page, recipe.id, tinyPng([200, 120, 40], 320, 240));
		await uploadImage(page, recipe.id, tinyPng([40, 120, 200], 320, 240));
		return recipe;
	}
	const timed = { prepMinutes: 20, cookMinutes: 45 };
	const words = (n: number) =>
		Array.from({ length: n }, () => 'A slow braise, then a bright sauce.').join(' ');
	const size = (box: { left: number; right: number; top: number; bottom: number }) => [
		box.right - box.left,
		box.bottom - box.top
	];

	for (const width of [1024, 1280]) {
		test(`the photo and the facts card share the columns' edges at ${width}px`, async ({
			page
		}) => {
			const recipe = await photographed(page, 'Grid', timed);
			await expectEdges(page, recipe.slug, [width, 900], (e) => {
				const [cover, card, ing, method] = [e.cover!, e.card!, e.ingredients!, e.method!];
				near(cover.left, ing.left, 'cover left');
				near(cover.right, ing.right, 'cover right');
				near(card.left, method.left, 'card left');
				near(card.right, method.right, 'card right');
				near(cover.bottom, card.bottom, 'cover bottom');
				expect(e.band, 'band').toBe(false);
				expect(e.scrollWidth).toBeLessThanOrEqual(width);
			});
		});

		// Up to 2:3 and no further. The description folds to four lines from
		// lg, so the title's second line makes the head tall.
		test(`a head taller than a 4:3 photo stretches it at ${width}px`, async ({ page }) => {
			const recipe = await photographed(page, 'Tall braised short ribs with gremolata', {
				...timed,
				description: words(20),
				tags: ['braise', 'sunday', 'family', 'winter']
			});
			await expectEdges(page, recipe.slug, [width, 900], (e) => {
				const [w, h] = size(e.photo!);
				expect(h, 'stretched').toBeGreaterThan(0.75 * w + 8);
				near(e.cover!.bottom, e.card!.bottom, 'stretched bottom');
				expect(h, 'under the cap').toBeLessThanOrEqual(1.5 * w + 1);
			});
		});

		// Folded, a long description keeps the head short; unfolded, it
		// outgrows the photo's cap.
		test(`the photo stretches to 2:3 and no further at ${width}px`, async ({ page }) => {
			const recipe = await photographed(page, 'Taller', { description: words(50) });
			await page.setViewportSize({ width, height: 900 });
			await page.goto(`/recipes/${recipe.slug}`);
			await page.getByRole('button', { name: 'Show more', exact: true }).click();
			await expect(page.getByRole('button', { name: 'Show less', exact: true })).toBeVisible();
			await expect(async () => {
				const e = await recipeEdges(page);
				const [w, h] = size(e.photo!);
				near(h, 1.5 * w, 'capped');
				expect(e.cover!.bottom, 'capped bottom').toBeLessThan(e.card!.bottom);
				// eslint-disable-next-line e2e/to-pass -- one-way: unfolded, the text keeps its height
			}).toPass();
		});
	}

	test('a laptop screen shows where the ingredients begin', async ({ page }) => {
		const recipe = await photographed(page, 'Laptop', timed);
		await expectEdges(page, recipe.slug, [1024, 768], (e) =>
			expect(e.ingredients!.top).toBeLessThan(700)
		);
	});

	test('below lg the photo is a band and the card spans the content', async ({ page }) => {
		const recipe = await photographed(page, 'Tablet', timed);
		await expectEdges(page, recipe.slug, [900, 900], (e) => {
			expect(e.band).toBe(true);
			expect(e.cover).toBeNull();
			near(e.card!.left, e.ingredients!.left, 'card left');
			near(e.card!.right, e.method!.right, 'card right');
			expect(e.scrollWidth).toBeLessThanOrEqual(900);
		});
	});

	test('without photos the drawn cover keeps the head in two columns', async ({ page }) => {
		const bare = await createRecipe(page, scalingRecipe(`Bare grid ${uniqueToken()}`));
		await expectEdges(page, bare.slug, [1280, 900], (e) => {
			expect(e.band).toBe(false);
			near(e.cover!.left, e.ingredients!.left, 'cover left');
			near(e.cover!.right, e.ingredients!.right, 'cover right');
			// The servings alone, without times or a plan, hug their content.
			near(e.card!.left, e.method!.left, 'card left');
			expect(e.card!.right, 'card hugs').toBeLessThan(e.method!.right - 100);
		});
		// Below lg the drawn cover is the band on top, as a photo is.
		await expectEdges(page, bare.slug, [900, 900], (e) => expect(e.band).toBe(true));
	});

	// A head taller than the 4:3 cover stretches the grid row; "Add a photo"
	// still sits in the drawing's corner, not under it.
	test('"Add a photo" stays inside the drawn cover beside a tall head', async ({ page }) => {
		const towering = await createRecipe(page, {
			...scalingRecipe(
				`A rather long title for a tall head ${uniqueToken()} that takes three lines`
			),
			description:
				'A description long enough to push the facts card below the drawn cover. '.repeat(4),
			...timed
		});
		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto(`/recipes/${towering.slug}`);
		const add = page
			.getByRole('link', { name: 'Add a photo', exact: true })
			.locator('visible=true');
		await expect(add).toBeVisible();
		await expect(async () => {
			const e = await recipeEdges(page);
			expect(e.card!.bottom, 'head taller than cover').toBeGreaterThan(e.cover!.bottom);
			const link = (await add.boundingBox())!;
			expect(link.y + link.height, 'inside the drawn cover').toBeLessThanOrEqual(e.cover!.bottom);
			// eslint-disable-next-line e2e/to-pass -- one-way: the head stands once its fonts are in
		}).toPass();
	});

	const basket = (page: Page) => page.locator('[data-empty-list="basket"]');
	const note = (page: Page) => page.locator('[data-empty-list="note"]');
	const empty = (title: string): RecipeInput => ({
		...scalingRecipe(`${title} ${uniqueToken()}`),
		ingredientGroups: [{ name: null, ingredients: [] }],
		steps: []
	});
	/** Side by side, both empty cards start and end on one line, whatever their copy's length. */
	const expectLevel = (page: Page) =>
		expect(async () => {
			const [b, n] = [(await basket(page).boundingBox())!, (await note(page).boundingBox())!];
			expect(Math.abs(b.y - n.y), `tops: ${b.y} vs ${n.y}`).toBeLessThanOrEqual(1);
			const [bEnd, nEnd] = [b.y + b.height, n.y + n.height];
			expect(Math.abs(bEnd - nEnd), `bottoms: ${bEnd} vs ${nEnd}`).toBeLessThanOrEqual(1);
			// eslint-disable-next-line e2e/to-pass -- one-way: the cards stand once their fonts are in
		}).toPass();

	for (const width of [900, 1280]) {
		test(`a recipe with only its title sets two level cards at ${width}px`, async ({ page }) => {
			const sparse = await createRecipe(page, empty('Sparse grid'));
			await page.setViewportSize({ width, height: 900 });
			await page.goto(`/recipes/${sparse.slug}`);
			await expect(basket(page)).toBeVisible();
			await expectLevel(page);
			// The drawn cover spans the empty ingredients card's column.
			if (width >= 1024)
				await expect(async () => {
					const [e, b] = [await recipeEdges(page), (await basket(page).boundingBox())!];
					near(e.cover!.left, b.x, 'drawn cover left');
					near(e.cover!.right, b.x + b.width, 'drawn cover right');
					// eslint-disable-next-line e2e/to-pass -- one-way: the columns stand once their fonts are in
				}).toPass();
		});
	}

	// German's steps hint and reader line take two lines where the
	// ingredients ones take one.
	for (const { who, says } of [
		{ who: 'author', says: 'Noch keine Zutaten' },
		{ who: 'reader', says: 'Die Zutaten sind noch nicht eingetragen.' }
	]) {
		test(`the two empty cards end level for a German ${who}`, async ({ page, owner }) => {
			const username = `de${uniqueToken()}`.slice(0, 20);
			await createUser(owner, { username, locale: 'de' });
			// Admin's locked recipe is one to read, their own one to write.
			const locked = await createRecipe(page, { ...empty('Gesperrt'), editPolicy: 'locked' });
			await signInAs(page, username);
			const recipe = who === 'reader' ? locked : await createRecipe(page, empty('Karg'));
			await page.setViewportSize({ width: 1280, height: 900 });
			await page.goto(`/recipes/${recipe.slug}`);
			await expect(basket(page)).toContainText(says);
			await expectLevel(page);
		});
	}
});

test(
	'exactly one drawn cover is rendered per width',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const bare = await createRecipe(page, scalingRecipe(`One cover ${uniqueToken()}`));
		for (const width of [390, 900, 1280]) {
			await page.setViewportSize({ width, height: 900 });
			await page.goto(`/recipes/${bare.slug}`);
			await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
			const rendered = await page.evaluate(
				() =>
					[...document.querySelectorAll('[data-cover]')].filter((el) => {
						const box = el.getBoundingClientRect();
						return box.width > 0 && box.height > 0;
					}).length
			);
			expect(rendered, `${width}px`).toBe(1);
		}
	}
);

// The list steps a neutral drawing past its neighbors'; opened from the
// list, the cover draws the card's drawing, so the glide joins the two.
test(
	'a recipe opened from the list draws the card’s drawing',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		// A search for one token keeps other workers' recipes out of the list. A
		// neutral drawing steps on past the last three cards' drawings, so recipes
		// are added (through the API, no page load) until the list the overview
		// will draw, in its own order, holds a stepped card; then the page loads once.
		const token = uniqueToken();
		const own = (recipe: RecipeCard) =>
			coverMotifs([{ ...recipe, coverImageId: null }]).get(recipe.id);
		let stepped: RecipeCard | undefined;
		let card: string | undefined;
		for (let i = 0; i < 15 && !stepped; i++) {
			await createRecipe(page, scalingRecipe(`Neutral ${token} ${i}`));
			const res = await page.request.get(`/api/v1/recipes?q=${token}`);
			const { items } = (await res.json()) as RecipePage;
			const listed = coverMotifs(items);
			stepped = items.find((recipe) => listed.get(recipe.id) !== own(recipe));
			card = stepped && listed.get(stepped.id);
		}
		expect(stepped, 'a card whose list motif was stepped').toBeTruthy();
		await page.goto(`/?q=${token}`);
		await expect(page.locator(`[data-card="${stepped!.id}"] svg[data-motif]`)).toHaveAttribute(
			'data-motif',
			card!
		);
		await page.locator(`[data-card="${stepped!.id}"] a`).first().click();
		await expect(page.getByRole('heading', { level: 1, name: stepped!.title })).toBeVisible();
		// The phone's band or the desktop column: whichever cover is rendered.
		await expect(
			page.locator('[data-cover] svg[data-motif]').filter({ visible: true })
		).toHaveAttribute('data-motif', card!);
	}
);

test(
	'cook mode without steps returns to the recipe',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const recipe = await createRecipe(page, {
			...scalingRecipe(`No steps ${uniqueToken()}`),
			steps: []
		});
		// From a prior page, so Back can show whether the redirect left a loop behind.
		await page.goto('/');
		await page.goto(`/recipes/${recipe.slug}/cook?step=1`);
		await expect(page).toHaveURL(new RegExp(`/recipes/${recipe.slug}$`));
		await expect(page.getByRole('heading', { level: 1, name: recipe.title })).toBeVisible();
		await page.goBack();
		await expect(page).toHaveURL(/\/$/);
	}
);

test(
	'cook mode without ingredients has no ingredient sheet',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const toggle = page.getByRole('button', { name: /^Ingredients/ });
		// The same locator finds the toggle when there are ingredients.
		const full = await createRecipe(page, scalingRecipe(`With ingredients ${uniqueToken()}`));
		await page.goto(`/recipes/${full.slug}/cook?step=1`);
		await expect(page.getByText('Mix the flour and salt.', { exact: true })).toBeVisible();
		await expect(toggle).toHaveCount(1);
		const recipe = await createRecipe(page, {
			...scalingRecipe(`No ingredients ${uniqueToken()}`),
			ingredientGroups: [{ name: null, ingredients: [] }]
		});
		await page.goto(`/recipes/${recipe.slug}/cook?step=1`);
		await expect(page.getByText('Mix the flour and salt.', { exact: true })).toBeVisible();
		await expect(toggle).toHaveCount(0);
	}
);

test('a named empty group reads as no ingredients', { tag: '@desktop-only' }, async ({ page }) => {
	const recipe = await createRecipe(page, {
		...scalingRecipe(`Named empty ${uniqueToken()}`),
		ingredientGroups: [{ name: 'Teig', ingredients: [] }]
	});
	await page.goto(`/recipes/${recipe.slug}`);
	await expect(page.locator('[data-empty-list="basket"]')).toBeVisible();
	await expect(page.getByRole('heading', { level: 3, name: 'Teig', exact: true })).toHaveCount(0);
});

/** A description's height and line height, and how tall its whole text is. */
const textLines = (text: Locator) =>
	text.evaluate((el) => ({
		height: el.getBoundingClientRect().height,
		line: parseFloat(getComputedStyle(el).lineHeight),
		full: el.scrollHeight
	}));
const longDescription = Array.from(
	{ length: 22 },
	() => 'A slow braise, then a bright sauce.'
).join(' ');

// From lg a long description folds to four lines, so the head beside the
// photo ends level with it; "Show more" unfolds it. Phones show it whole.
test(
	'a long description folds on desktop and unfolds on request',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const long = await createRecipe(page, {
			...scalingRecipe(`Fold ${uniqueToken()}`),
			description: longDescription
		});
		await uploadImage(page, long.id, tinyPng([200, 120, 40], 320, 240));
		// The text itself, not the cut copy drawn over it while folded.
		const text = page.locator('p:not([aria-hidden])', { hasText: 'A slow braise' });
		const more = page.getByRole('button', { name: 'Show more', exact: true });

		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto(`/recipes/${long.slug}`);
		await expect(page.locator('button[data-cover] img')).toBeVisible();
		await expect(more).toBeVisible();
		await expect(async () => {
			const folded = await textLines(text);
			near(folded.height, 4 * folded.line, 'folded height');
			expect(folded.full).toBeGreaterThan(folded.height + folded.line);
			const edges = await recipeEdges(page);
			near(edges.cover!.bottom, edges.card!.bottom, 'folded cover bottom');
			// eslint-disable-next-line e2e/to-pass -- one-way: folded, the text keeps its height
		}).toPass();
		await expect(more).toHaveAttribute('aria-expanded', 'false');
		await expect(more).toHaveAttribute('aria-controls', (await text.getAttribute('id'))!);

		await more.click();
		const less = page.getByRole('button', { name: 'Show less', exact: true });
		await expect(less).toHaveAttribute('aria-expanded', 'true');
		await expect(async () => {
			const open = await textLines(text);
			expect(Math.abs(open.height - open.full)).toBeLessThanOrEqual(1);
			expect(open.height).toBeGreaterThan(4 * open.line + 2);
			// eslint-disable-next-line e2e/to-pass -- one-way: unfolded, the text keeps its height
		}).toPass();
	}
);

test('a short description has nothing to unfold', { tag: '@desktop-only' }, async ({ page }) => {
	const short = await createRecipe(page, {
		...scalingRecipe(`Unfolded ${uniqueToken()}`),
		description: 'A quick one.'
	});
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto(`/recipes/${short.slug}`);
	await expect(page.getByText('A quick one.', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Show (more|less)$/ })).toHaveCount(0);
});

test(
	'a phone stacks the head and shows a long description whole',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const long = await createRecipe(page, {
			...scalingRecipe(`Whole ${uniqueToken()}`),
			description: longDescription
		});
		const text = page.locator('p:not([aria-hidden])', { hasText: 'A slow braise' });
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(`/recipes/${long.slug}`);
		await expect(text).toBeVisible();
		await expect(async () => {
			const phone = await textLines(text);
			expect(Math.abs(phone.height - phone.full)).toBeLessThanOrEqual(1);
			expect(phone.height).toBeGreaterThan(4 * phone.line + 2);
			// eslint-disable-next-line e2e/to-pass -- one-way: the text stands once its font is in
		}).toPass();
		await expect(page.getByRole('button', { name: 'Show more', exact: true })).toBeHidden();
	}
);

// On a phone the photo runs full-bleed and stays put while the page slides
// over it as a sheet; from md it sits in the gutter as a rounded band.
test.describe('the recipe photo under its sheet', { tag: '@desktop-only' }, () => {
	/** The band, its dots, the grid after it and the back button, scrolled to `y`. */
	const measure = (page: Page, y: number) =>
		page.locator('[data-recipe-band]').evaluate((el, y) => {
			window.scrollTo(0, y);
			const box = (e: Element | null | undefined) => {
				if (!e) return null;
				const { left, right, top, bottom } = e.getBoundingClientRect();
				return { left, right, top, bottom };
			};
			const back = [...document.querySelectorAll('button, a')].find(
				(b) => b.getAttribute('aria-label') === 'Back' && (b as HTMLElement).offsetParent
			);
			const sheet = el.nextElementSibling!;
			const style = getComputedStyle(el);
			const scroller = el.querySelector('[data-cover]');
			const slides = scroller ? [...scroller.children] : [];
			const img = el.querySelector('img');
			const right = el.getBoundingClientRect().right;
			const middle = (el.getBoundingClientRect().top + sheet.getBoundingClientRect().top) / 2;
			return {
				next: box(slides[1]),
				// What a tap at the photo's right edge lands on.
				edgeSlide: slides.findIndex((s) =>
					s.contains(document.elementFromPoint(right - 3, middle))
				),
				scrollWidth: scroller?.scrollWidth ?? 0,
				zoom: img ? getComputedStyle(img).animationName : null,
				band: box(el)!,
				dots: box(el.querySelector('.absolute[aria-hidden="true"]')),
				drawing: box(el.querySelector('svg[data-motif]')),
				sheet: box(sheet)!,
				ground: getComputedStyle(sheet).backgroundColor,
				back: box(back),
				radius: style.borderTopLeftRadius,
				position: style.position,
				// The page's own width: a desktop browser's classic scrollbar takes
				// some, which a phone overlays.
				width: document.querySelector('main')!.getBoundingClientRect().right
			};
		}, y);
	type Measure = Awaited<ReturnType<typeof measure>>;
	/** Measures at `y` until `check` holds, which the settled layout does for good. */
	const settledAt = async (page: Page, y: number, check: (m: Measure) => void) => {
		let m: Measure | undefined;
		// eslint-disable-next-line e2e/to-pass -- one-way: the page is scrolled to the same place on every try
		await expect(async () => check((m = await measure(page, y)))).toPass();
		return m!;
	};
	/** Opens a recipe with two photos at a window size. */
	async function openPhoto(page: Page, width: number, height: number) {
		const photo = await createRecipe(page, scalingRecipe(`Sheet ${uniqueToken()}`));
		await uploadImage(page, photo.id, tinyPng([200, 120, 40], 320, 240));
		await uploadImage(page, photo.id, tinyPng([40, 120, 200], 320, 240));
		await page.setViewportSize({ width, height });
		await page.goto(`/recipes/${photo.slug}`);
		await expect(page.locator('[data-recipe-band] img').first()).toBeVisible();
	}
	/**
	 * The bar over the photo is filled just past `edge` and clear just short of
	 * it. Filled first: clearing is then a change to wait for, where a bar still
	 * clear from the start would prove nothing.
	 */
	async function expectBarTurnsAt(page: Page, edge: number, by: number) {
		const bar = page.locator('[data-covers-top="4"]');
		for (const [y, filled] of [
			[edge + by, true],
			[edge - by, false]
		] as const) {
			await page.evaluate((y) => window.scrollTo(0, y), y);
			await expect
				.poll(() => bar.evaluate((el) => getComputedStyle(el).pointerEvents !== 'none'), {
					message: `filled at ${y}`
				})
				.toBe(filled);
		}
	}

	test('the photo runs full-bleed and stays while the page slides over it', async ({ page }) => {
		await openPhoto(page, 390, 844);
		const top = await settledAt(page, 0, (top) => {
			near(top.band.left, 0, 'band left');
			near(top.band.right, top.width, 'band right');
			near(top.band.top, 0, 'band top');
			near(top.back!.left - top.band.left, 20, 'back left');
			near(top.back!.top - top.band.top, 20, 'back top');
			near(top.dots!.left - top.band.left, 20, 'dots left');
			near(top.band.bottom - top.dots!.bottom, 44, 'dots bottom');
			near(top.sheet.top, top.band.bottom - 24, 'sheet overlap');
			near(top.sheet.left, 0, 'sheet left');
			near(top.sheet.right, top.width, 'sheet right');
			// An opaque ground: `rgb(…)`, never `rgba(…, 0)`.
			expect(top.ground).toMatch(/^rgb\(/);
		});

		await settledAt(page, 200, (scrolled) => {
			near(scrolled.band.top, 0, 'band stays');
			near(scrolled.sheet.top, top.sheet.top - 200, 'sheet slides up');
			// The photo stays in its slide: the next one starts at the edge,
			// a tap there opens the photo in view, and the carousel grows no wider.
			near(scrolled.next!.left, scrolled.width, 'next slide');
			expect(scrolled.edgeSlide).toBe(0);
			expect(scrolled.scrollWidth).toBe(top.scrollWidth);
			// The photo dims as the page slides over it; under the reduced
			// motion every project but `motion` runs, it does not zoom.
			expect(scrolled.zoom).toBe('sheet-dim');
		});
	});

	test('the bar fills in once the sheet reaches it', async ({ page }) => {
		await openPhoto(page, 390, 844);
		await expectBarTurnsAt(page, 255, 15);
	});

	// At 200% text the sheet's overlap and the bar double while the photo
	// keeps its height: the bar still fills just as the sheet's edge reaches it.
	test('at 200% text the bar still fills as the sheet reaches it', async ({ page }) => {
		await page.addInitScript(() =>
			document.addEventListener('DOMContentLoaded', () => {
				const style = document.createElement('style');
				style.textContent = 'html { font-size: 200% !important }';
				document.head.append(style);
			})
		);
		await openPhoto(page, 390, 844);
		// The sheet's overlap doubles to 48px: the sheet starts 24px further up.
		const { sheet } = await settledAt(page, 0, (m) =>
			near(m.sheet.top, m.band.bottom - 48, 'overlap')
		);
		await expectBarTurnsAt(page, sheet.top - 2 * 64, 10);
	});

	// Without a photo the drawing sits in what the sheet leaves, clear of
	// the top bar's buttons.
	test('the drawn cover sits between the bar and the sheet', async ({ page }) => {
		const bare = await createRecipe(page, scalingRecipe(`Sheet bare ${uniqueToken()}`));
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(`/recipes/${bare.slug}`);
		await expect(page.locator('[data-recipe-band] svg[data-motif]')).toBeVisible();
		await settledAt(page, 0, (empty) => {
			expect(empty.drawing!.top, 'drawing under the bar').toBeGreaterThan(empty.back!.bottom);
			expect(empty.drawing!.bottom, 'drawing over the sheet').toBeLessThan(empty.sheet.top);
		});
	});

	test('from md the photo is a rounded band that scrolls with the page', async ({ page }) => {
		await openPhoto(page, 900, 900);
		await settledAt(page, 0, (tablet) => {
			expect(tablet.band.left).toBeGreaterThan(0);
			expect(tablet.band.right).toBeLessThan(900);
			expect(tablet.radius).toBe('24px');
			expect(tablet.position).toBe('static');
			expect(tablet.zoom).toBe('none');
		});
	});
});

// The photo zooms as the sheet slides over it only with motion on, so only
// there can it spill out of its slide into the next one.
test.describe('with motion', () => {
	test.use({ reducedMotion: 'no-preference' });

	test('the zoomed recipe photo stays in its slide', { tag: '@desktop-only' }, async ({ page }) => {
		const photo = await createRecipe(page, scalingRecipe(`Zoom ${uniqueToken()}`));
		await uploadImage(page, photo.id, tinyPng([200, 120, 40], 320, 240));
		await uploadImage(page, photo.id, tinyPng([40, 120, 200], 320, 240));
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(`/recipes/${photo.slug}`);
		const band = page.locator('[data-recipe-band]');
		await expect(band.locator('img').first()).toBeVisible();
		const measure = () =>
			band.evaluate((el) => {
				const slides = [...el.querySelector('[data-cover]')!.children];
				const img = el.querySelector('img')!;
				const right = el.getBoundingClientRect().right;
				const middle =
					(el.getBoundingClientRect().top + el.nextElementSibling!.getBoundingClientRect().top) / 2;
				return {
					scale: new DOMMatrix(getComputedStyle(img).transform).a,
					next: slides[1].getBoundingClientRect().left,
					// What a tap at the photo's right edge lands on.
					edgeSlide: slides.findIndex((s) =>
						s.contains(document.elementFromPoint(right - 3, middle))
					),
					scrollWidth: el.querySelector('[data-cover]')!.scrollWidth,
					width: document.querySelector('main')!.getBoundingClientRect().right
				};
			});
		const top = await measure();
		await page.evaluate(() => window.scrollTo(0, 200));
		await expect.poll(() => page.evaluate(() => scrollY)).toBe(200);
		// The scroll-driven zoom has taken the scroll in: 200 of its 320px.
		await expect.poll(async () => (await measure()).scale).toBeGreaterThan(1.04);
		const zoomed = await measure();
		near(zoomed.next, zoomed.width, 'next slide');
		expect(zoomed.edgeSlide).toBe(0);
		expect(zoomed.scrollWidth).toBe(top.scrollWidth);
	});
});

// German's unit is the longest the card holds: "88 Portionen" still fits
// between the buttons on a 320px phone.
test(
	'the widest German servings fit the card on a narrow phone',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const username = `portionen${uniqueToken()}`;
		await createUser(owner, { username, locale: 'de' });
		await signInAs(page, username);
		const recipe = await createRecipe(page, scalingRecipe(`Portionen ${uniqueToken()}`));
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto(`/recipes/${recipe.slug}?servings=88`);
		const card = page.getByTestId('recipe-facts');
		const servings = card.getByRole('group', { name: 'Portionen' });
		const value = servings.getByText('88 Portionen', { exact: true }).filter({ visible: true });
		await expect(value).toBeVisible();
		await expect(servings.getByRole('button', { name: 'Zurück zu 4 Portionen' })).toHaveText(
			'Zurück zu 4'
		);
		await expect.poll(() => card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		await expect(async () => {
			const [m, v, p] = [
				(await servings.getByRole('button', { name: 'Weniger Portionen' }).boundingBox())!,
				(await value.boundingBox())!,
				(await servings.getByRole('button', { name: 'Mehr Portionen' }).boundingBox())!
			];
			expect(v.x).toBeGreaterThanOrEqual(m.x + m.width);
			expect(v.x + v.width).toBeLessThanOrEqual(p.x);
			// eslint-disable-next-line e2e/to-pass -- one-way: the card is laid out once, then stands
		}).toPass();
	}
);
