import type { Page } from '@playwright/test';
import {
	createRecipe,
	expect,
	focusInside,
	frames,
	openWordCard,
	phoneLayout,
	selectInStep,
	test,
	uniqueToken
} from './helpers';

// Also run under WebKit (see playwright.config.ts): Safari focuses no button
// on click, and the "Mark as time" popover has to survive that.

const RECIPE = {
	description: '',
	servings: 4,
	prepMinutes: null,
	cookMinutes: null,
	sourceUrl: null,
	sourceName: null,
	tags: [],
	ingredientGroups: [
		{ name: null, ingredients: [{ quantity: 400, unit: 'ml', name: 'Saft', note: null }] }
	]
};

/** Three steps with a time, two times and a phrase no detector knows; `stored` are links already. */
const createTimed = (
	page: Page,
	stored: { step: number; phrase: string; seconds: number }[] = []
) =>
	createRecipe(page, {
		...RECIPE,
		title: `Zeiten ${uniqueToken()}`,
		steps: [
			'Simmer for 15 minutes.',
			'Rest for 20 to 25 minutes, then bake 10 min.',
			'Let it stand for 2 songs.'
		].map((text, i) => ({
			text,
			references: [],
			times: stored
				.filter((time) => time.step === i + 1)
				.map(({ phrase, seconds }) => ({ phrase, seconds }))
		}))
	});
const editor = (page: Page, n: number) =>
	page.getByRole('textbox', { name: `Step ${n}`, exact: true });
const word = (page: Page, text: string) => page.locator(`[data-ref-word="${text}"]`);
/** A time as the recipe and the cook page draw it. */
const time = (page: Page, phrase: string) => page.locator('[data-time]', { hasText: phrase });
const status = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });
const markAsTime = (page: Page) =>
	page.getByRole('button', { name: 'Mark as time', exact: true }).click();
const save = async (page: Page, recipe: { slug: string }) => {
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page).toHaveURL(`/recipes/${recipe.slug}`);
};

// Small tests on purpose: each loads one editor, which WebKit on a loaded
// runner takes seconds over.
test(
	'step times: accepts one from its card and saves only that',
	{ tag: '@webkit-phone' },
	async ({ page }) => {
		const recipe = await createTimed(page);
		await page.goto(`/recipes/${recipe.slug}/edit`);
		const fifteen = word(page, '15 minutes');
		await expect(fifteen).toHaveClass('time-proposal');
		// A time never breaks across lines in the editor, its underline with it.
		await expect(fifteen).toHaveCSS('white-space', 'pre');
		await expect(page.getByText('3 links suggested', { exact: true })).toBeVisible();

		// The caret inside a proposed time brings up its card (a tap, on a phone).
		const card = await openWordCard(
			page,
			editor(page, 1),
			'15 minutes',
			'5 minutes',
			'Time “15 minutes”'
		);
		await expect(card).toContainText('15 min');
		await card.getByRole('button', { name: 'Accept' }).click();
		await expect(fifteen).toHaveClass('time-link');
		await expect(card).toHaveCount(0);

		// The open ones stay open through a save: only what was accepted is stored.
		await expect(page.getByText('2 links suggested', { exact: true })).toBeVisible();
		await save(page, recipe);
		await expect(time(page, '15 minutes')).toBeVisible();
		await expect(time(page, '20 to 25 minutes')).toHaveCount(0);
		await expect(time(page, '10 min')).toHaveCount(0);
		await expect(page.getByRole('main')).toContainText('then bake 10 min.');
	}
);

test(
	'step times: a stored one offers its removal, "Dismiss" leaves a proposed one open',
	{ tag: '@webkit-phone' },
	async ({ page }) => {
		const recipe = await createTimed(page, [{ step: 1, phrase: '15 minutes', seconds: 900 }]);
		await page.goto(`/recipes/${recipe.slug}/edit`);
		await expect(word(page, '15 minutes')).toHaveClass('time-link');
		const stored = await openWordCard(
			page,
			editor(page, 1),
			'15 minutes',
			'5 minutes',
			'Time “15 minutes”'
		);
		await expect(stored.getByRole('button', { name: 'Remove' })).toBeVisible();

		// "Dismiss" only closes the card; the time stays proposed.
		// A phone's sheet closes by its handle, as a thumb would close it.
		const step2 = editor(page, 2);
		if (await phoneLayout(page)) {
			await stored.getByRole('button', { name: 'Close' }).click();
			// With a sheet up, a tap on another word of the step swaps what the
			// sheet shows: the same sheet stays, nothing closes and opens again.
			const range = await openWordCard(
				page,
				step2,
				'20 to 25 minutes',
				'0 to 25',
				'Time “20 to 25 minutes”'
			);
			await range.evaluate((sheet) => sheet.setAttribute('data-kept', ''));
		}
		const ten = await openWordCard(page, step2, '10 min', '0 min', 'Time “10 min”');
		if (await phoneLayout(page)) await expect(ten).toHaveAttribute('data-kept', '');
		await ten.getByRole('button', { name: 'Dismiss' }).click();
		await expect(ten).toHaveCount(0);
		await expect(word(page, '10 min')).toHaveClass('time-proposal');
		await expect(page.getByText('2 links suggested', { exact: true })).toBeVisible();
	}
);

test('step times: cook mode renders a stored one', { tag: '@webkit-phone' }, async ({ page }) => {
	const recipe = await createTimed(page, [{ step: 1, phrase: '15 minutes', seconds: 900 }]);
	await page.goto(`/recipes/${recipe.slug}/cook`);
	await expect(time(page, '15 minutes')).toBeVisible();
});

test(
	'step times: refuses to mark a word without a number, or a time twice',
	{ tag: ['@desktop-only', '@webkit-phone'] },
	async ({ page }) => {
		const recipe = await createTimed(page, [{ step: 3, phrase: '2 songs', seconds: 7200 }]);
		await page.goto(`/recipes/${recipe.slug}/edit`);
		await selectInStep(editor(page, 2), 'bake', 'word');
		await markAsTime(page);
		await expect(status(page, 'Select a duration with a number first')).toHaveCount(1);
		await expect(page.getByRole('dialog')).toHaveCount(0);

		// Overlaps are covered in step-times.test.ts; the test helper cannot
		// select across the decoration.
		await selectInStep(editor(page, 3), '2 songs', 'word');
		await markAsTime(page);
		await expect(status(page, 'This part of the step is already marked')).toHaveCount(1);
		await expect(page.getByRole('dialog')).toHaveCount(0);
	}
);

test(
	'step times: Escape or a press outside closes the marking',
	{ tag: ['@desktop-only', '@webkit-phone'] },
	async ({ page }) => {
		const recipe = await createTimed(page);
		await page.goto(`/recipes/${recipe.slug}/edit`);
		const [step2, step3] = [editor(page, 2), editor(page, 3)];
		await selectInStep(step3, '2 songs', 'word');
		await markAsTime(page);
		const popover = page.getByRole('dialog', { name: 'Time “2 songs”' });
		await expect(popover.getByRole('radio', { name: 'Minutes' })).toBeChecked();
		await expect(popover.getByRole('radio', { name: 'Minutes' })).toBeFocused();
		// Escape closes it and hands the caret back to the step.
		await page.keyboard.press('Escape');
		await expect(popover).toHaveCount(0);
		await expect(step3).toBeFocused();
		// Tiptap focuses the step again a frame later, which would take the
		// focus off a popover reopened by then.
		await frames(page);
		// A press outside closes it and leaves focus where the press put it.
		await markAsTime(page);
		await expect(popover).toBeVisible();
		await focusInside(popover);
		// The field's corner: the popover hangs under the selection, over its middle.
		await step2.click({ position: { x: 8, y: 8 } });
		await expect(popover).toHaveCount(0);
		await expect(step2).toBeFocused();
	}
);

// A duration the detector does not know is marked by hand, in the author's unit.
test(
	'step times: marks a duration by hand',
	{ tag: ['@desktop-only', '@webkit-phone'] },
	async ({ page, browserName }) => {
		const recipe = await createTimed(page);
		await page.goto(`/recipes/${recipe.slug}/edit`);
		const step3 = editor(page, 3);
		await selectInStep(step3, '2 songs', 'word');
		await markAsTime(page);
		const popover = page.getByRole('dialog', { name: 'Time “2 songs”' });
		await popover.getByRole('radio', { name: 'Hours' }).click();
		await expect(popover).toContainText('2 hr');
		// The clicked radio takes focus, so the arrows go on from it (Safari focuses no button on click).
		if (browserName !== 'webkit') {
			await expect(popover.getByRole('radio', { name: 'Hours' })).toBeFocused();
		}
		await popover.getByRole('button', { name: 'Set' }).click();
		await expect(popover).toHaveCount(0);
		// Set hands the caret back to the step.
		await expect(step3).toBeFocused();
		await expect(word(page, '2 songs')).toHaveClass('time-link');
		await save(page, recipe);
		await expect(time(page, '2 songs')).toBeVisible();
	}
);

test(
	'step times: one press opens the list at phone width',
	{ tag: '@webkit-phone' },
	async ({ page, isMobile }) => {
		const recipe = await createRecipe(page, {
			...RECIPE,
			title: `Zeitenliste ${uniqueToken()}`,
			steps: [
				{
					text: 'Knead for 5 minutes, rest for 45 seconds, bake for 20 minutes, cool for 10 minutes and serve in 2 hours.',
					references: [],
					times: [
						{ phrase: '5 minutes', seconds: 300 },
						{ phrase: '45 seconds', seconds: 45 }
					]
				}
			]
		});
		await page.setViewportSize({ width: 360, height: 780 });
		await page.goto(`/recipes/${recipe.slug}/edit`);
		const toggle = page.getByRole('button', { name: '2 times, 3 suggestions', exact: true });
		// Focusing the toggle would start editing, and the buttons that brings
		// would push the toggle onto the next line, away from under the finger.
		if (isMobile) await toggle.tap();
		else await toggle.click();
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		await expect(page.getByText('45 sec', { exact: true })).toBeVisible();
	}
);
