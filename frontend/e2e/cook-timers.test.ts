import type { Locator, Page } from '@playwright/test';
import type { Recipe } from '../src/lib/api/recipes';
import {
	type Caller,
	createRecipe,
	createUser,
	expect,
	expectStepWhole,
	loadFixture,
	signInAs,
	signOut,
	test,
	uniqueToken,
	visit
} from './helpers';

// Cook timers, read in German: a German account, and the German sample
// recipes whose steps carry stored times - Königsberger Klopse step 3
// "15 Minuten", Rinderrouladen step 5 "90 Minuten". The page clock is
// installed and paused at a fixed instant before the first navigation, so
// the countdown moves only when a test says so; reduced motion (the config's
// default) takes Svelte's transitions (which run on the paused clock too) out of the way.

// Notifications are granted, so a headed run opens no prompt on the first
// start; headless Chromium reads them as denied, so the dock shows
// `timer_push_unavailable` there.
test.use({ permissions: ['notifications'] });

let username = '';

async function signInGerman(page: Page, owner: Caller) {
	await page.clock.install({ time: '2026-03-02T08:00:00Z' });
	// An hour on: nothing of a test can have taken the clock past it already.
	await page.clock.pauseAt('2026-03-02T09:00:00Z');
	username = `timer${uniqueToken()}`;
	await createUser(owner, { username, locale: 'de' });
	await signInAs(page, username);
}

async function germanRecipe(page: Page, index: number): Promise<Recipe> {
	const fixture = loadFixture(index, 'de');
	return createRecipe(page, { ...fixture, title: `${fixture.title} ${uniqueToken()}` });
}

/** Opens cook mode at `step` (1-based). */
async function cookAt(page: Page, recipe: Recipe, step: number) {
	await page.goto(`/recipes/${recipe.slug}/cook?step=${step}`);
	await expect(page.getByText(`Schritt ${step} von`)).toBeVisible();
}

// The dock's rows: on a phone behind the capsule "Alle Timer zeigen", on a
// wide screen (the default viewport) always open.
const dock = (page: Page) => page.locator('[data-timer-dock]');

test.beforeEach(async ({ page, owner }) => {
	await signInGerman(page, owner);
});

test('starts a timer from the step', async ({ page }) => {
	const recipe = await germanRecipe(page, 0);
	await cookAt(page, recipe, 3);
	await page.getByRole('button', { name: 'Timer starten: 15 Minuten', exact: true }).click();
	await expect(dock(page)).toContainText('15:00');
	await page.clock.runFor(60_000);
	await expect(dock(page)).toContainText('14:00');
	await expect(dock(page)).toContainText('Schritt 3 · 15 Minuten');
});

test('second tap starts nothing', async ({ page }) => {
	const recipe = await germanRecipe(page, 0);
	await cookAt(page, recipe, 3);
	const time = page.getByRole('button', { name: 'Timer starten: 15 Minuten', exact: true });
	const stops = dock(page).getByRole('button', { name: /stoppen$/ });
	await time.click();
	await expect(stops).toHaveCount(1);
	await time.click();
	// The paused page renders nothing on its own: a moment on its clock lets
	// a second timer show, if the tap started one.
	await page.clock.runFor(100);
	await expect(stops).toHaveCount(1);
});

test('pause by tapping the ring', async ({ page }) => {
	const recipe = await germanRecipe(page, 0);
	await cookAt(page, recipe, 3);
	await page.getByRole('button', { name: 'Timer starten: 15 Minuten', exact: true }).click();
	await dock(page).getByRole('button', { name: 'Schritt 3 · 15 Minuten pausieren' }).click();
	await expect(dock(page)).toContainText('pausiert');
	const before = await dock(page).locator('[data-clock]').first().textContent();
	await page.clock.runFor(60_000);
	await expect(dock(page).locator('[data-clock]').first()).toHaveText(before!);
	await dock(page).getByRole('button', { name: 'Schritt 3 · 15 Minuten fortsetzen' }).click();
	await expect(dock(page)).not.toContainText('pausiert');
});

test('rings and turns off', async ({ page }) => {
	const recipe = await germanRecipe(page, 0);
	await cookAt(page, recipe, 3);
	await page.getByRole('button', { name: 'Timer starten: 15 Minuten', exact: true }).click();
	// Jump to a second before the end, then render the last second's ticks.
	await page.clock.fastForward(15 * 60_000 - 1_000);
	await page.clock.runFor(1_000);
	const banner = page.getByRole('alert').filter({ hasText: 'Fertig' });
	await expect(banner).toContainText('Schritt 3 · 15 Minuten');
	// A ringing timer leaves the dock: the banner is where it is.
	await expect(dock(page)).toHaveCount(0);
	await banner.getByRole('button', { name: 'Aus' }).click();
	await expect(banner).toHaveCount(0);
	await expect(dock(page)).toHaveCount(0);
});

test('survives a reload', async ({ page }) => {
	const recipe = await germanRecipe(page, 0);
	await cookAt(page, recipe, 3);
	await page.getByRole('button', { name: 'Timer starten: 15 Minuten', exact: true }).click();
	await page.clock.runFor(60_000);
	await expect(dock(page)).toContainText('14:00');
	// The page clock stays paused through the reload: the countdown resumes
	// where it stood and moves only when the test moves the clock.
	await page.reload();
	await expect(dock(page)).toContainText('14:00');
	await page.clock.runFor(60_000);
	await expect(dock(page)).toContainText('13:00');
});

test('phone collapses', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 780 });
	const recipe = await germanRecipe(page, 0);
	await cookAt(page, recipe, 3);
	await page.getByRole('button', { name: 'Timer starten: 15 Minuten', exact: true }).click();
	const expand = page.getByRole('button', { name: 'Alle Timer zeigen', exact: true });
	await expect(expand).toBeVisible();
	const stop = dock(page).getByRole('button', { name: /stoppen$/ });
	await expect(stop).toBeHidden();
	await expand.click();
	await expect(stop).toBeVisible();
	await page.getByRole('button', { name: 'Timer einklappen', exact: true }).click();
	await expect(stop).toBeHidden();
});

test('dock and footer leave the step readable at 320 px and the largest type', async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 640 });
	// Rinderrouladen step 5 is long, and its time is the one to start.
	const recipe = await germanRecipe(page, 1);
	await cookAt(page, recipe, 5);
	await page.getByRole('button', { name: 'Timer starten: 90 Minuten', exact: true }).click();
	await page.getByRole('button', { name: 'Schriftgrad', exact: true }).click();
	await page.getByRole('radio', { name: 'Text', exact: true }).click();
	await page.keyboard.press('Escape');

	const section = page.locator('[role=group] section');
	const wholeStep = page.getByRole('button', { name: 'Ganzer Schritt', exact: true });
	await expect(dock(page)).toBeVisible();
	await expect(wholeStep).toBeVisible();
	// Scrolled to the end, the last line clears the "Ganzer Schritt" button.
	// Retried, scrolling again: the step reflows once the type size lands.
	await expect(async () => {
		await section.evaluate((el) => el.scrollTo(0, el.scrollHeight));
		const text = (await section.locator('p').boundingBox())!;
		const whole = (await wholeStep.boundingBox())!;
		const box = (await dock(page).boundingBox())!;
		const footer = (await page.locator('footer').boundingBox())!;
		expect(text.y + text.height).toBeLessThanOrEqual(whole.y);
		expect(whole.y + whole.height).toBeLessThanOrEqual(box.y);
		expect(box.y + box.height).toBeLessThanOrEqual(footer.y);
		// eslint-disable-next-line e2e/to-pass -- one-way: the step reflows once as its type size lands, then stands
	}).toPass();
});

test('a step that fits keeps its title and needs no whole view', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 780 });
	const recipe = await germanRecipe(page, 0);
	await cookAt(page, recipe, 3);
	// No countdown here: a running clock lets the page render its frames.
	await page.clock.resume();
	await expect(page.getByRole('heading', { name: recipe.title })).toBeVisible();
	await expectStepWhole(page);
	await expect(page.getByRole('heading', { name: recipe.title })).toBeVisible();
});

test('a long step makes room and opens as a whole', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 780 });
	const recipe = await germanRecipe(page, 1);
	await cookAt(page, recipe, 5);
	// No countdown here: a running clock lets the page render its frames.
	await page.clock.resume();
	await page.getByRole('button', { name: 'Schriftgrad', exact: true }).click();
	await page.getByRole('radio', { name: 'Text', exact: true }).click();
	await page.keyboard.press('Escape');

	// The title steps back, and the scrollbar sits at the screen edge.
	await expect(page.getByRole('heading', { name: recipe.title })).toHaveCount(0);
	const section = page.locator('[role=group] section');
	await expect
		.poll(async () => {
			const box = (await section.boundingBox())!;
			return Math.round(box.x + box.width);
		})
		.toBe(360);

	const whole = page.getByRole('button', { name: 'Ganzer Schritt', exact: true });
	await whole.click();
	const close = page.getByRole('button', { name: 'Ganzen Schritt schließen', exact: true });
	await expect(close).toBeFocused();
	// Only the text, the type size and the timers stay.
	await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^Zutaten/ })).toHaveCount(0);
	await expect(page.getByRole('progressbar')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Schriftgrad', exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Timer starten: 90 Minuten', exact: true }).click();
	await expect(dock(page)).toBeVisible();

	// The reading view pages nothing; Escape returns to the step.
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Escape');
	await expect(whole).toBeFocused();
	await expect(page).toHaveURL(/\?step=5$/);
	// One key now pages one step: the one before did nothing, late or not.
	await page.keyboard.press('ArrowRight');
	await expect(page).toHaveURL(/\?step=6$/);
	await expect(page.getByText(/^Schritt 6 von/)).toBeVisible();
});

test('one timer on a wide screen lines up with the footer', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	const recipe = await germanRecipe(page, 0);
	await cookAt(page, recipe, 3);
	await page.getByRole('button', { name: 'Timer starten: 15 Minuten', exact: true }).click();
	await expect(dock(page)).toBeVisible();
	await expect(async () => {
		const row = (await dock(page).locator('.rounded-2xl').first().boundingBox())!;
		const back = (await page.getByRole('button', { name: 'Zurück', exact: true }).boundingBox())!;
		const next = (await page.getByRole('button', { name: 'Weiter', exact: true }).boundingBox())!;
		expect(Math.round(row.x)).toBe(Math.round(back.x));
		expect(Math.round(row.x + row.width)).toBe(Math.round(next.x + next.width));
		// eslint-disable-next-line e2e/to-pass -- one-way: the dock unfolds once, then stands
	}).toPass();
});

// Outside cook mode: the player (phones) or the capsule (wide screens).
const indicator = (page: Page) => page.locator('[data-timer-indicator]');

async function startKlopse(page: Page): Promise<Recipe> {
	const recipe = await germanRecipe(page, 0);
	await cookAt(page, recipe, 3);
	await page.getByRole('button', { name: 'Timer starten: 15 Minuten', exact: true }).click();
	await page.getByRole('button', { name: 'Zurück zum Rezept', exact: true }).click();
	await expect(page).toHaveURL(`/recipes/${recipe.slug}`);
	return recipe;
}

const expectAbove = (upper: Locator, lower: Locator) =>
	expect(async () => {
		const [up, low] = [(await upper.boundingBox())!, (await lower.boundingBox())!];
		expect(up.y + up.height).toBeLessThan(low.y);
		// eslint-disable-next-line e2e/to-pass -- one-way: the player rises once, then stands
	}).toPass();

test('shows on the overview', async ({ page }) => {
	await startKlopse(page);
	await page.goto('/');
	await page.setViewportSize({ width: 360, height: 780 });
	await expect(indicator(page)).toBeVisible();
	await expect(indicator(page)).toContainText('15:00');
	// At the bottom, above the nav.
	await expect(async () => {
		const player = (await indicator(page).boundingBox())!;
		expect(player.y + player.height).toBeGreaterThan(780 - 120);
		// eslint-disable-next-line e2e/to-pass -- one-way: the player rises once, then stands
	}).toPass();
	await page.setViewportSize({ width: 1280, height: 800 });
	await expect(indicator(page)).toContainText('15:00');
	await expect(async () => {
		const capsule = (await indicator(page).boundingBox())!;
		expect(capsule.x + capsule.width).toBeGreaterThan(1280 - 60);
		expect(capsule.y + capsule.height).toBeGreaterThan(800 - 60);
		// eslint-disable-next-line e2e/to-pass -- one-way: the capsule rises once, then stands
	}).toPass();
});

test('the player opens every timer and jumps to its step', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 780 });
	const recipe = await startKlopse(page);
	await page.goto('/');
	const toggle = indicator(page).locator('button[aria-expanded]');
	await expect(toggle).toHaveAttribute('aria-expanded', 'false');
	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	const panel = page.locator('#timer-panel');
	await expect(panel).toBeVisible();
	// Above the player, as on a wide screen.
	await expectAbove(panel, toggle);
	await page.keyboard.press('Escape');
	await expect(panel).toBeHidden();
	await expect(toggle).toBeFocused();
	await toggle.click();
	// A client-side link navigation stalls on the paused page clock.
	await page.clock.resume();
	await panel.getByRole('link', { name: /Schritt 3.*15 Minuten/ }).click();
	await expect(page.getByText('Schritt 3 von 6', { exact: true })).toBeVisible();
	// The step stays in the URL while paging, so a reload keeps it.
	await expect(page).toHaveURL(`/recipes/${recipe.slug}/cook?step=3`);
	await page.getByRole('button', { name: 'Weiter', exact: true }).click();
	await expect(page).toHaveURL(`/recipes/${recipe.slug}/cook?step=4`);
	await page.reload();
	await expect(page.getByText('Schritt 4 von 6', { exact: true })).toBeVisible();
});

test('the desktop capsule opens upwards', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	await startKlopse(page);
	await page.goto('/');
	const toggle = indicator(page).locator('button[aria-expanded]');
	await toggle.click();
	const panel = page.locator('#timer-panel');
	await expect(panel).toBeVisible();
	await expectAbove(panel, toggle);
	// A tap elsewhere closes it.
	await page.mouse.click(200, 200);
	await expect(panel).toBeHidden();
});

test('shows the timer with the least time left, paused or not', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 780 });
	const klopse = await germanRecipe(page, 0);
	const rouladen = await germanRecipe(page, 1);
	await cookAt(page, rouladen, 5);
	await page.getByRole('button', { name: 'Timer starten: 90 Minuten', exact: true }).click();
	// fastForward, not runFor: runFor renders every one of the 4 800 ticks
	// and took 25s; the dock reads the time left from the clock either way.
	await page.clock.fastForward(80 * 60_000);
	await page.getByRole('button', { name: 'Alle Timer zeigen', exact: true }).click();
	await dock(page).getByRole('button', { name: 'Schritt 5 · 90 Minuten pausieren' }).click();
	await cookAt(page, klopse, 3);
	await page.getByRole('button', { name: 'Timer starten: 15 Minuten', exact: true }).click();
	// Ten paused minutes left beat fifteen running ones.
	const capsule = page.getByRole('button', { name: 'Alle Timer zeigen', exact: true });
	await expect(capsule).toContainText('10:00');
	await expect(capsule).toContainText(rouladen.title);
	await expect(capsule).toContainText('· Schritt 5');
	await expect(capsule).toContainText('90 Minuten');
	await expect(capsule).toContainText('pausiert');
});

test("another recipe's timer opens its cook mode at the step", async ({ page }) => {
	const klopse = await startKlopse(page);
	const other = await germanRecipe(page, 1);
	await cookAt(page, other, 1);
	await page.clock.resume();
	await dock(page)
		.getByRole('button', { name: /Schritt 3/ })
		.filter({ hasText: klopse.title })
		.click();
	await expect(page).toHaveURL(`/recipes/${klopse.slug}/cook?step=3`);
	await expect(page.getByText('Schritt 3 von 6', { exact: true })).toBeVisible();
});

test.describe('the player covers nothing', () => {
	test.use({ viewport: { width: 360, height: 780 } });
	const player = (page: Page) => indicator(page).locator('button[aria-expanded]');
	const bottomNav = (page: Page) =>
		page.getByRole('navigation', { name: 'Hauptmenü' }).locator('..');
	/** The overview with this recipe alone: a search for its own token keeps other workers' cards out. */
	const openOverview = (page: Page, recipe: Recipe) =>
		page.goto(`/?q=${recipe.title.split(' ').at(-1)}`);

	test('it stands above the nav, and the last row ends above it', async ({ page }) => {
		// Short enough for one card to scroll past where the nav docks.
		await page.setViewportSize({ width: 360, height: 420 });
		await openOverview(page, await startKlopse(page));
		await expect(page.getByRole('main').getByRole('article')).toHaveCount(1);
		await expect(player(page)).toBeVisible();
		const nav = bottomNav(page);
		// The nav morphs as it docks, the player with it: retried until both stand.
		await expect(async () => {
			await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
			await expect(nav).toHaveAttribute('data-docked', '');
			const box = (await player(page).boundingBox())!;
			const last = (await page.locator('main > *').last().boundingBox())!;
			expect(box.y + box.height).toBeLessThanOrEqual((await nav.boundingBox())!.y);
			expect(last.y + last.height).toBeLessThanOrEqual(box.y);
			// eslint-disable-next-line e2e/to-pass -- one-way: scrolled to the end the nav docks once and stays
		}).toPass();
	});

	test('it is as wide as the nav, docked and floating', async ({ page }) => {
		// Docked scrolled past DOCK_AT, floating at the top; a short viewport,
		// so one recipe card scrolls far enough.
		await page.setViewportSize({ width: 360, height: 420 });
		const recipe = await startKlopse(page);
		await openOverview(page, recipe);
		await expect(page.getByRole('main').getByRole('article')).toHaveCount(1);
		await expect(player(page)).toBeVisible();
		const nav = bottomNav(page);
		const sameEdges = async () => {
			const p = (await indicator(page).locator('> div').first().boundingBox())!;
			const n = (await nav.boundingBox())!;
			expect(Math.abs(p.x - n.x)).toBeLessThan(1);
			expect(Math.abs(p.x + p.width - (n.x + n.width))).toBeLessThan(1);
		};
		await expect(async () => {
			await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
			await expect(nav).toHaveAttribute('data-docked', '');
			expect((await nav.boundingBox())!.x).toBeLessThan(9);
			await sameEdges();
			// eslint-disable-next-line e2e/to-pass -- one-way: scrolled to the end the nav docks once and stays
		}).toPass();
		await page.evaluate(() => window.scrollTo(0, 0));
		await expect(nav).not.toHaveAttribute('data-docked');
		// Both morph; retried until both have arrived.
		await expect(async () => {
			expect((await nav.boundingBox())!.x).toBeGreaterThan(15);
			await sameEdges();
			// eslint-disable-next-line e2e/to-pass -- one-way: at the top the nav floats once and stays
		}).toPass();
	});

	test('a page without the nav keeps its fixed top bar at the top', async ({ page }) => {
		const recipe = await startKlopse(page);
		await page.goto(`/recipes/${recipe.slug}`);
		await expect(player(page)).toBeVisible();
		await expect
			.poll(
				async () =>
					(await page.getByRole('button', { name: 'Zurück', exact: true }).first().boundingBox())!.y
			)
			.toBeLessThan(60);
	});

	test('it steps aside for the software keyboard, like the nav', async ({ page }) => {
		await startKlopse(page);
		await page.goto('/settings');
		await expect(player(page)).toBeVisible();
		await page.getByRole('button', { name: 'Namen ändern', exact: true }).click();
		await page.getByRole('textbox').first().focus();
		await expect(player(page)).toBeHidden();
	});
});

/** The element shows its whole text: nothing cut off by an ellipsis. */
async function expectWhole(locator: Locator, text: string | RegExp) {
	await expect(locator).toHaveText(text);
	await expect.poll(() => locator.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
}

test('rings outside cook mode and turns off', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 780 });
	await startKlopse(page);
	// Jump to a second before the end, then render the last second's ticks.
	await page.clock.fastForward(15 * 60_000 - 1_000);
	await page.clock.runFor(1_000);
	await expect(indicator(page)).toContainText('Fertig');
	// The name, not the recipe title, is what tells two timers apart.
	const name = indicator(page).locator('button[aria-expanded] [data-timer-name]');
	await expectWhole(name, 'Schritt 3 · 15 Minuten');
	await page.setViewportSize({ width: 320, height: 640 });
	await expectWhole(name, 'Schritt 3 · 15 Minuten');
	await indicator(page).getByRole('button', { name: 'Aus' }).click();
	await expect(indicator(page)).toHaveCount(0);
});

// Only a long name is cut; the capsule is as wide as a short one.
for (const { length, start, cut } of [
	{ length: 'short', start: 'Klopse', cut: false },
	{
		length: 'long',
		start: 'Geschmorte Schwarzwälder Ofentomaten mit Knoblauch, Zitrone und',
		cut: true
	}
]) {
	test(`from a tablet up the player keeps a ${length} recipe name inside the screen`, async ({
		page
	}) => {
		const title = `${start} ${uniqueToken()}`;
		const player = indicator(page);
		const toggle = player.locator('button[aria-controls]');
		const off = player.getByRole('button', { name: 'Aus', exact: true });
		const recipe = await createRecipe(page, { ...loadFixture(0, 'de'), title });
		await cookAt(page, recipe, 3);
		await page.getByRole('button', { name: 'Timer starten: 15 Minuten', exact: true }).click();
		await page.goto('/');
		const inside = async () => {
			for (const size of [
				{ width: 820, height: 1180 },
				{ width: 1280, height: 800 }
			]) {
				await page.setViewportSize(size);
				await expect(toggle).toBeInViewport({ ratio: 1 });
				await expect(toggle.locator('svg').last()).toBeInViewport({ ratio: 1 });
				await toggle.click({ trial: true });
				const name = toggle.getByText(title);
				await expect.poll(() => name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(cut);
			}
		};
		await inside();
		await page.clock.fastForward(15 * 60_000 - 1_000);
		await page.clock.runFor(1_000);
		await expect(player).toContainText('Fertig');
		await inside();
		await expect(off).toBeInViewport({ ratio: 1 });
		await off.click();
		await expect(player).toHaveCount(0);
	});
}

test('sign-out clears timers', async ({ page }, testInfo) => {
	await startKlopse(page);
	await page.goto('/');
	await expect(indicator(page)).toBeVisible();
	await signOut(page, testInfo, 'de');
	await expect(page).toHaveURL(/\/login/);
	// The sign-in's transition waits on the page's timers; what follows only
	// asks whether a timer is left, which needs no stopped clock.
	await page.clock.resume();
	await signInAs(page, username);
	await visit(page, '/');
	await expect(
		page.getByRole('heading', { name: 'Was kochen wir heute?', exact: true })
	).toBeVisible();
	await expect(indicator(page)).toHaveCount(0);
});

test('a timer survives its recipe losing the step', async ({ page }) => {
	const recipe = await germanRecipe(page, 0);
	await cookAt(page, recipe, 3);
	await page.getByRole('button', { name: 'Timer starten: 15 Minuten', exact: true }).click();

	// The recipe is cut to two steps while the timer runs.
	const shorter = { ...loadFixture(0, 'de'), title: recipe.title };
	shorter.steps = shorter.steps.slice(0, 2);
	const response = await page.request.put(`/api/v1/recipes/${recipe.id}`, {
		data: shorter
	});
	expect(response.ok()).toBeTruthy();

	await page.goto(`/recipes/${recipe.slug}/cook`);
	// The timer keeps its stored name; opening it lands on the last step left.
	await dock(page)
		.getByRole('button', { name: /fertig .* Schritt 3 · 15 Minuten$/ })
		.click();
	await expect(page.getByText('Schritt 2 von 2', { exact: true })).toBeVisible();
});

test("another recipe's banner keeps the timer's name whole", async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 780 });
	await startKlopse(page);
	const other = await germanRecipe(page, 1);
	await cookAt(page, other, 1);
	// Jump to a second before the end, then render the last second's ticks.
	await page.clock.fastForward(15 * 60_000 - 1_000);
	await page.clock.runFor(1_000);
	const banner = page.getByRole('alert').filter({ hasText: 'Fertig' });
	// Measured on the block around the name, an inline text has no width to overflow.
	await expectWhole(
		banner.locator('[data-timer-name]').locator('..'),
		/Königsberger Klopse \S+\s·\sSchritt\s3/
	);
	await expectWhole(banner.getByText('15 Minuten'), '15 Minuten');
});

// Push needs the app's worker registered (`navigator.serviceWorker.ready`);
// the config blocks workers so a stub sees every request. The worker's
// no-cache header is the server's (service/internal/httpserver/spa_test.go).
test.describe('the push worker', () => {
	test.use({ serviceWorkers: 'allow' });

	test('schedules a push alarm in the cook language', async ({ page }) => {
		// Playwright's Chromium has no push service: a fake subscription stands
		// in, and the server's answers are stubbed, since it would refuse the
		// fake endpoint anyway. Headless Chromium also reports
		// `Notification.permission` as 'denied' even with the permission granted.
		await page.addInitScript(() => {
			Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
			PushManager.prototype.getSubscription = async () => null;
			PushManager.prototype.subscribe = async () =>
				({
					endpoint: 'https://fcm.googleapis.com/fcm/send/e2e',
					toJSON: () => ({ keys: { p256dh: 'p', auth: 'a' } })
				}) as unknown as PushSubscription;
		});
		await page.route('**/api/v1/push/subscription', (route) => route.fulfill({ status: 204 }));
		await page.route('**/api/v1/push/alarms', (route) => route.fulfill({ json: { id: 'e2e' } }));
		const recipe = await germanRecipe(page, 0);
		await cookAt(page, recipe, 3);
		const alarm = page.waitForRequest(
			(r) => r.url().endsWith('/api/v1/push/alarms') && r.method() === 'POST'
		);
		await page.getByRole('button', { name: 'Timer starten: 15 Minuten', exact: true }).click();
		expect((await alarm).postDataJSON()).toMatchObject({
			endpoint: 'https://fcm.googleapis.com/fcm/send/e2e',
			title: `${recipe.title} · fertig`,
			body: 'Schritt 3 · 15 Minuten',
			url: `/recipes/${recipe.slug}/cook?step=3`
		});
		await expect(page.locator('[data-push-unavailable]')).toHaveCount(0);
		// The alarm went out through the app's registered worker.
		await expect
			.poll(() =>
				page.evaluate(
					async () => (await navigator.serviceWorker.getRegistration())?.active?.scriptURL ?? ''
				)
			)
			.toContain('/service-worker.js');
	});
});
