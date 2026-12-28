import type { Page } from '@playwright/test';
import { createRecipe, createUser, expect, loadFixture, test, signInAs, visit } from './helpers';

const places = (page: Page) => page.getByRole('banner').getByRole('navigation');

test('the places mark where you are, and give way on a recipe', async ({ page }) => {
	await visit(page, '/');
	const lists = places(page).getByRole('link', { name: /^Lists/ });
	const week = places(page).getByRole('link', { name: /^Plans/ });
	await expect(places(page).getByRole('link', { name: 'Recipes' })).toHaveAttribute(
		'aria-current',
		'page'
	);
	// One click to either side of the lists place.
	await lists.click();
	await expect(page).toHaveURL(/\/lists$/);
	await expect(lists).toHaveAttribute('aria-current', 'page');
	await expect(places(page).getByRole('link', { name: 'Recipes' })).not.toHaveAttribute(
		'aria-current'
	);
	await week.click();
	await expect(page).toHaveURL(/\/plans$/);
	await expect(week).toHaveAttribute('aria-current', 'page');
	await expect(lists).not.toHaveAttribute('aria-current');

	const recipe = await createRecipe(page, loadFixture(0));
	await page.goto(`/recipes/${recipe.slug}`);
	await expect(page.getByRole('banner').getByRole('link', { name: 'Edit' })).toBeVisible();
	await expect(places(page)).toHaveCount(0);
});

// The bar's measures at the current width: the places' distance from the
// middle, the room between them and the actions, how far the actions spill
// past the bar's padding, and which labels show.
function measure(page: Page) {
	return page.getByRole('banner').evaluate((header) => {
		const box = (el: Element) => el.getBoundingClientRect();
		const bar = box(header);
		const nav = box(header.querySelector('nav')!);
		const row = box(header.querySelector('[data-actions]')!);
		const newOne = header.querySelector('[data-new]')!;
		// The plans' coupon stands alone, without a stub.
		const stub = header.querySelector('[data-import]');
		return {
			width: bar.width,
			offCenter: Math.abs(nav.left + nav.width / 2 - (bar.left + bar.width / 2)),
			gap: row.left - nav.right,
			overflow: row.right - (bar.right - 32),
			labeled: (newOne.textContent ?? '').trim().length > 0,
			stubLabeled: (stub?.textContent ?? '').trim().length > 0,
			// The ticket is the nav's height; a wrapped label would grow it.
			tall: box(newOne).height > 42
		};
	});
}
type Bar = Awaited<ReturnType<typeof measure>>;
const labels = (bar: Bar) => `${bar.stubLabeled}/${bar.labeled}`;

// The places sit in the exact middle, nothing in the bar overlaps, and the
// action ticket folds only where its labels do not fit, the import stub
// before "New recipe" or "New list" - in both languages, whose labels differ
// in length. Checked at 1440 and 768 and on both sides of each fold. The plans'
// "New plan" is a coupon alone.
const doors = {
	recipes: { en: 'Recipes', de: 'Rezepte' },
	plans: { en: 'Plans', de: 'Pläne' },
	lists: { en: 'Lists', de: 'Listen' }
};
// The stub's label and the coupon's, over all widths from 768: "New plan" is
// short enough to stand at every one.
const all = ['false/false', 'false/true', 'true/true'];
const folds = {
	recipes: { en: all, de: all },
	plans: { en: ['false/true'], de: ['false/false', 'false/true'] },
	lists: { en: all, de: all }
};
for (const locale of ['en', 'de'] as const) {
	for (const place of ['recipes', 'plans', 'lists'] as const) {
		test(`the places stay centered and what is new fits at every width: ${place}, ${locale}`, async ({
			page,
			owner
		}) => {
			// An account of that language: the login sets the interface from it.
			const { username } = await createUser(owner, { locale });
			await signInAs(page, username);
			await page.setViewportSize({ width: 1440, height: 700 });
			await page.goto('/');
			// Reached through the bar, whose actions then change their labels.
			if (place !== 'recipes') {
				await places(page)
					.getByRole('link', { name: new RegExp(`^${doors[place][locale]}`) })
					.click();
				await expect(page).toHaveURL(new RegExp(`/${place}$`));
			}
			const seen = new Set<string>();
			// Resizes, then waits until the bar fits with nothing overlapping and
			// `want` says of the labels; returns the settled measures.
			const at = async (width: number, want: (bar: Bar) => boolean = () => true) => {
				await page.setViewportSize({ width, height: 700 });
				let bar!: Bar;
				await expect(async () => {
					bar = await measure(page);
					expect(bar, `${width}px`).toMatchObject({ tall: false });
					expect(bar.offCenter, `${width}px`).toBeLessThanOrEqual(1);
					expect(bar.gap, `${width}px`).toBeGreaterThanOrEqual(16);
					expect(bar.overflow, `${width}px`).toBeLessThanOrEqual(1);
					// The stub folds first.
					expect(bar.stubLabeled && !bar.labeled, `${width}px`).toBe(false);
					expect(want(bar), `${width}px: ${labels(bar)}`).toBe(true);
					// eslint-disable-next-line e2e/to-pass -- one-way: the bar folds once for a width and rests there
				}).toPass();
				seen.add(labels(bar));
				return bar;
			};
			const whole = place === 'plans' ? 'false/true' : 'true/true';
			// What the window holds beside the bar, while the bar is under its
			// widest: the bar is the window less that.
			const beside = 768 - (await at(768)).width;
			let bar = await at(1440, (b) => labels(b) === whole);
			// The places stay centered, so each side loses half of what the bar
			// loses: the room left over runs out where the bar has lost twice of
			// it. Just narrower the labels fold one step, just wider they are back:
			// each a change to wait for, however late the bar measures itself.
			while (bar.labeled) {
				const fold = Math.round(bar.width - 2 * (bar.gap - 16) + beside);
				if (fold - 4 < 768) break;
				const before = labels(bar);
				await at(fold - 4, (b) => labels(b) !== before);
				await at(fold + 4, (b) => labels(b) === before);
				bar = await at(fold - 4, (b) => labels(b) !== before);
			}
			await at(768, (b) => labels(b) === labels(bar));
			// Every fold there is room to need occurred, so the check saw each.
			expect([...seen].sort()).toEqual(folds[place][locale]);
		});
	}
}

test('a window that was narrow gets the labels of the ticket back', async ({ page }) => {
	await visit(page, '/');
	const stub = page.getByRole('banner').locator('[data-import]');
	await expect(stub).toHaveText('Import');
	// The phone's width hides the bar.
	await page.setViewportSize({ width: 390, height: 700 });
	await expect(stub).toBeHidden();
	// The bar has been told so: an observer that starts now hears of the hidden
	// row no earlier than the bar's own does.
	await page.locator('header [data-actions]').evaluate(
		(row) =>
			new Promise<void>((told) => {
				const observer = new ResizeObserver(() => {
					observer.disconnect();
					told();
				});
				observer.observe(row.parentElement!);
			})
	);
	await page.setViewportSize({ width: 1440, height: 700 });
	await expect(stub).toHaveText('Import');
});

test('the own avatar wears the signed-in person’s color, ringed', async ({ page, me }) => {
	await visit(page, '/');
	const mark = page
		.getByRole('button', { name: 'Account menu', exact: true })
		.locator('span')
		.first();
	// The person's color tokens, resolved to what a computed style reads.
	const [fill, ring] = await page.evaluate((color) => {
		const resolve = (token: string) => {
			const probe = document.createElement('span');
			probe.style.color = `var(${token})`;
			document.body.append(probe);
			const value = getComputedStyle(probe).color;
			probe.remove();
			return value;
		};
		return [resolve(`--color-user-${color}`), resolve(`--color-user-${color}-foreground`)];
	}, me.color);
	await expect(mark).toHaveCSS('background-color', fill);
	await expect(mark).toHaveCSS('outline-style', 'solid');
	await expect(mark).toHaveCSS('outline-color', ring);
	await expect(mark).toHaveCSS('outline-offset', '2px');
});
