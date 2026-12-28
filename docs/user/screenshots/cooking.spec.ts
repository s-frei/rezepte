import { expect, test } from '@playwright/test';
import { FIXED_TIME, isMobile, prepare, shot } from './helpers';

// Servings scaling and cooking mode: a "servings" stepper on the detail
// page (buttons labeled "Fewer servings" / "More servings", value
// "<n> servings"), a full-screen /recipes/[slug]/cook and a collapsible
// ingredient sheet ("Ingredients · <n>"). The locators below match that
// markup. Keep the test names - they are the contract with
// <Screenshot name=…/>.

const DETAIL = '/recipes/shepherd-s-pie';

test('servings', async ({ page }, testInfo) => {
	await prepare(page, testInfo, { login: true });
	await page.goto(DETAIL);
	// The sample is stored for 4 servings, so two steps up land on 6.
	const increase = page.getByRole('button', { name: 'More servings' });
	await increase.click();
	await increase.click();
	// `exact` keeps this off the scaled-quantity hint ("For 6 servings · ×1.5").
	await expect(page.getByText('6 servings', { exact: true })).toBeVisible();
	await shot(page, 'servings');
});

test('shopping-list', async ({ page }, testInfo) => {
	await prepare(page, testInfo, { login: true });
	await page.goto(DETAIL);
	// Two ingredients already at home, so the stub counts what is left to buy.
	await page.getByRole('checkbox', { name: 'minced lamb' }).click();
	await page.getByRole('checkbox', { name: 'onion' }).click();
	const stub = page.getByRole('button', { name: 'Copy', exact: true });
	await stub.evaluate((el) => el.scrollIntoView({ block: 'center' }));
	// The scroll brings the ticket under the last click: no hover in the shot.
	await page.mouse.move(0, 0);
	await shot(page, 'shopping-list');
});

test('cook-mode', async ({ page }, testInfo) => {
	await prepare(page, testInfo, { login: true });
	// Cook mode opens on "Goes with it", since the pie links the mash; the
	// picture is of a step.
	await page.goto(`${DETAIL}/cook?step=1`);
	// "mashed potatoes" links a recipe, so its amount is inserted right after
	// it and splits that text node. Match across the split so this also proves
	// the reference itself renders - the word AND its amount.
	await expect(page.getByText(/mashed potatoes\s*\(4\sservings\)\s*and keep/)).toBeVisible();
	await shot(page, 'cook-mode');
});

test('cook-mode-sheet', async ({ page }, testInfo) => {
	await prepare(page, testInfo, { login: true });
	await page.goto(`${DETAIL}/cook`);
	await page.getByRole('button', { name: /^Ingredients/ }).click();
	await expect(page.getByRole('checkbox', { name: 'minced lamb' })).toBeVisible();
	await shot(page, 'cook-mode-sheet');
});

test('cook-mode-type-size', async ({ page }, testInfo) => {
	await prepare(page, testInfo, { login: true });
	await page.goto(`${DETAIL}/cook?step=1`);
	await page.getByRole('button', { name: 'Type size' }).click();
	// One step down from the default, so the step behind the open specimen
	// shows the size it was just set in.
	const smaller = page.getByRole('radio', { name: 'Bourgeois' });
	await smaller.click();
	await expect(smaller).toBeChecked();
	await shot(page, 'cook-mode-type-size');
});

test('cook-mode-timers', async ({ page }, testInfo) => {
	await prepare(page, testInfo, { login: true });
	// Headless Chromium reads notifications as denied, which would add the
	// dock's "only while Rezepte is open" line; the picture shows a device
	// that allowed them.
	await page.addInitScript(() =>
		Object.defineProperty(Notification, 'permission', { get: () => 'granted' })
	);
	// Step 3 waits "15 minutes", step 6 "20 minutes": one timer each.
	await page.goto(`${DETAIL}/cook?step=3`);
	await page.getByRole('button', { name: 'Start timer: 15 minutes' }).click();
	await page.goto(`${DETAIL}/cook?step=6`);
	await page.getByRole('button', { name: 'Start timer: 20 minutes' }).click();
	// A few minutes in, so the rings show progress; the clock stays fixed.
	await page.clock.setFixedTime(new Date(FIXED_TIME.getTime() + 4 * 60_000 + 20_000));
	await expect(page.locator('[data-timer-dock]')).toContainText('10:40');
	if (isMobile(testInfo)) {
		await page.getByRole('button', { name: 'Show all timers' }).click();
	}
	await shot(page, 'cook-mode-timers');
});

test('cook-mode-step-photo', async ({ page }, testInfo) => {
	await prepare(page, testInfo, { login: true });
	// The demo links Sausage Rolls step 4's "brush the tops" to its third
	// photo: beside the step on a desktop, a sheet on a phone.
	await page.goto('/recipes/sausage-rolls/cook?step=4');
	await page.locator('[data-step-photo]').click();
	const photo = isMobile(testInfo)
		? page.getByRole('dialog')
		: page.locator('[data-step-photo-panel]');
	await expect(photo.getByText('Photo 3 of 3')).toBeVisible();
	await shot(page, 'cook-mode-step-photo');
});
