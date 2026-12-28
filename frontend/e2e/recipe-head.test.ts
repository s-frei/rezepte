import type { APIRequestContext, Locator, Page } from '@playwright/test';
import {
	type Caller,
	createRecipe,
	createUser,
	devPassword,
	expect,
	isPhone,
	loadFixture,
	signInAs,
	test,
	uniqueToken
} from './helpers';

// The recipe head: the star at the title's end (in the cover's bar on a
// phone), Lecker at the end of the byline, the cook buttons only with steps.

const byline = (page: Page) => page.locator('main [data-byline]');
const unit = (page: Page) => byline(page).locator('[data-byline-tasty]');
/** The card standing in for an empty ingredient list (`basket`) or method (`note`). */
const emptyCard = (page: Page, kind: 'basket' | 'note') =>
	page.locator(`main [data-empty-list="${kind}"]`);

type Request = { newContext: (options: { baseURL?: string }) => Promise<APIRequestContext> };

/** Creates `count` members (as the owner) who each mark the recipe
 * tasty through the API, from a request context of their own. */
async function addVoters(
	owner: Caller,
	request: Request,
	recipeId: string,
	token: string,
	count: number,
	from = 0
) {
	const names = Array.from({ length: count }, (_, i) => `v${from + i}${token}`.slice(0, 20));
	const baseURL = test.info().project.use.baseURL;
	for (let start = 0; start < names.length; start += 10) {
		await Promise.all(
			names.slice(start, start + 10).map(async (username) => {
				await createUser(owner, { username });
				const voter = await request.newContext({ baseURL });
				const signedIn = await voter.post('/api/v1/auth/login', {
					data: { username, password: devPassword(username) }
				});
				expect(signedIn.ok(), await signedIn.text()).toBeTruthy();
				const mark = await voter.put(`/api/v1/recipes/${recipeId}/tasty`);
				expect(mark.status(), await mark.text()).toBe(204);
				await voter.dispose();
			})
		);
	}
}

/** Signs whoever is in out and `username` in, opening no page. */
async function become(page: Page, username: string) {
	await signInAs(page, username);
}

/** Signs in as a fresh member who is neither the author nor a voter. */
async function asReader(page: Page, owner: Caller, token: string) {
	const reader = `rd${token}`.slice(0, 20);
	await createUser(owner, { username: reader });
	await become(page, reader);
}

/** The points `dy` above and below, or `dx` left and right of the control's
 * center land on it: its hit area, whatever it looks like. Polled: a font
 * swapping in moves it under the look. */
const expectHit = (control: Locator, dy: number, dx: number) =>
	expect
		.poll(() =>
			control.evaluate(
				(el, [dy, dx]) => {
					const box = el.getBoundingClientRect();
					const x = box.left + box.width / 2;
					const y = box.top + box.height / 2;
					const points = dx
						? [
								[x - dx, y],
								[x + dx, y]
							]
						: [
								[x, y - dy],
								[x, y + dy]
							];
					return points.map(([px, py]) => el.contains(document.elementFromPoint(px, py)));
				},
				[dy, dx]
			)
		)
		.toEqual([true, true]);

/** The faces keep their own hit area up to their left edge. */
const expectFacesEdge = (page: Page) =>
	expect
		.poll(() =>
			unit(page)
				.getByRole('button', { name: /^Tasty for/ })
				.evaluate((el) => {
					const box = el.getBoundingClientRect();
					return el.contains(document.elementFromPoint(box.left + 1, box.top + box.height / 2));
				})
		)
		.toBe(true);

/** Scrolls until the phone's recipe bar has filled in. */
async function fillBar(page: Page) {
	// Again until it holds: the page may still grow after the first scroll.
	await expect
		.poll(async () => {
			await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
			return page.locator('[data-covers-top] p[aria-hidden="false"]').count();
		})
		.toBe(1);
}

// The desktop star ends the title. A user of its own: the star is the
// signed-in person's favorite.
test(
	'phone: the star sits in the cover bar and stays when scrolled',
	{ tag: '@mobile-only' },
	async ({ page }) => {
		const recipe = await createRecipe(page, { ...loadFixture(4), title: `Bar ${uniqueToken()}` });
		await page.goto(`/recipes/${recipe.slug}`);
		const bar = page.locator('[data-covers-top]');
		await expect(bar.getByRole('button', { name: 'Favorite', exact: true })).toBeVisible();
		await expect(page.locator('article').getByRole('button', { name: 'Favorite' })).toHaveCount(0);
		await page.evaluate(() => window.scrollTo(0, 600));
		const star = bar.getByRole('button', { name: 'Favorite', exact: true, pressed: false });
		await expect(star).toBeVisible();
		await star.click();
		await expect(
			bar.getByRole('button', { name: 'Favorite', exact: true, pressed: true })
		).toBeVisible();
	}
);

// The phone star is in the bar.
test(
	'desktop: the star ends the title’s first line',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const recipe = await createRecipe(page, {
			...loadFixture(4),
			title: `A title long enough to take a second line on the page ${uniqueToken()}`
		});
		await page.goto(`/recipes/${recipe.slug}`);
		const star = page.getByRole('button', { name: 'Favorite', exact: true });
		await expect(star).toBeVisible();
		// Measured until it holds: the title's font may still be swapping in.
		await expect(async () => {
			const m = await star.evaluate((el) => {
				const h1 = document.querySelector('main h1')!;
				const range = document.createRange();
				range.selectNodeContents(h1.firstChild!);
				const line = range.getClientRects()[0];
				const box = el.getBoundingClientRect();
				return {
					center: box.top + box.height / 2,
					line: [line.top, line.bottom],
					right: box.right,
					column: h1.parentElement!.getBoundingClientRect().right
				};
			});
			expect(m.center).toBeGreaterThan(m.line[0]);
			expect(m.center).toBeLessThan(m.line[1]);
			expect(Math.abs(m.right - m.column)).toBeLessThanOrEqual(1);
			// eslint-disable-next-line e2e/to-pass -- one-way: the title's font swaps in once, then the line stays
		}).toPass();
		await expect(byline(page).getByRole('button', { name: 'Favorite' })).toHaveCount(0);
	}
);

// Two stars (bar and title), one state: a star set on a phone shows from md.
// Resizes a desktop window across md; a user of its own sets the star.
test(
	'the star set in the phone bar shows at the title after a resize',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const recipe = await createRecipe(page, { ...loadFixture(4), title: `Both ${uniqueToken()}` });
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(`/recipes/${recipe.slug}`);
		const named = { name: 'Favorite', exact: true } as const;
		await page
			.locator('[data-covers-top]')
			.getByRole('button', { ...named, pressed: false })
			.click();
		await expect(
			page.locator('[data-covers-top]').getByRole('button', { ...named, pressed: true })
		).toBeVisible();
		await page.setViewportSize({ width: 1280, height: 900 });
		const title = page.locator('main [data-title-end]').getByRole('button', named);
		await expect(title).toBeVisible();
		await expect(title).toHaveAttribute('aria-pressed', 'true');
	}
);

test('own recipe, no votes: byline is only the name', async ({ page, me }) => {
	const recipe = await createRecipe(page, { ...loadFixture(1), title: `Own ${uniqueToken()}` });
	await page.goto(`/recipes/${recipe.slug}`);
	await expect(byline(page).locator('[data-name]')).toHaveText(`by ${me.username}`);
	// The whole line: the face's initial, then the name, and nothing after it
	// (no date, no "· Tasty").
	await expect(byline(page)).toHaveText(new RegExp(`^\\p{Lu}?\\s*by ${me.username}\\s*$`, 'u'));
	await expect(byline(page).getByRole('button')).toHaveText([`by ${me.username}`]);
	await expect(unit(page)).toHaveCount(0);
	// The name is the byline's control: a 44px target, 28px tall to the eye.
	await expectHit(byline(page).getByRole('button', { name: `by ${me.username}` }), 21, 0);
});

test('other’s recipe, no votes: "· Tasty" with a 44px target', async ({ page, owner }) => {
	const token = uniqueToken();
	const recipe = await createRecipe(page, { ...loadFixture(1), title: `Other ${token}` });
	await asReader(page, owner, token);
	await page.goto(`/recipes/${recipe.slug}`);
	const heart = unit(page).getByRole('button', { name: 'Tasty', exact: true, pressed: false });
	await expect(heart).toHaveText(/Tasty/);
	await expectHit(heart, 21, 0);
});

for (const { votes, faces, more } of [
	{ votes: 2, faces: 2, more: false },
	{ votes: 5, faces: 3, more: true }
]) {
	test(`voted: "♥ ${votes}" and faces`, async ({ page, playwright, owner }) => {
		const token = uniqueToken();
		const recipe = await createRecipe(page, { ...loadFixture(1), title: `Voted ${token}` });
		await addVoters(owner, playwright.request, recipe.id, token, votes);
		await asReader(page, owner, token);
		await page.goto(`/recipes/${recipe.slug}`);
		const count = unit(page).locator('button[aria-label="Tasty"] > span[aria-hidden="true"]');
		await expect(count).toHaveText(String(votes));
		await expect(unit(page).locator('.initial-centered')).toHaveCount(faces);
		await expect(unit(page).getByText(`+${votes - faces}`, { exact: true })).toHaveCount(
			more ? 1 : 0
		);
		// "♥ 2" is narrower than 44px: its hit grows into the dot's box and stops
		// short of the faces, which keep their own.
		const heart = unit(page).getByRole('button', { name: 'Tasty', exact: true });
		await expectHit(heart, 21, 0);
		await expectHit(heart, 0, 22);
		await expectFacesEdge(page);
	});
}

test('no steps: no cook buttons', async ({ page }, testInfo) => {
	const recipe = await createRecipe(page, {
		...loadFixture(1),
		title: `Unstepped ${uniqueToken()}`,
		steps: []
	});
	await page.goto(`/recipes/${recipe.slug}`);
	await expect(page.locator('main h1')).toBeVisible();
	await test.step('the list, the note card and the kitchen controls', async () => {
		await expect(emptyCard(page, 'basket')).toHaveCount(0);
		await expect(emptyCard(page, 'note')).toBeVisible();
		await expect(page.locator('[aria-label="Servings"]')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Copy', exact: true }).first()).toBeVisible();
		await expect(
			page.getByRole('button', { name: 'Add to shopping list', exact: true }).first()
		).toBeVisible();
		await expect(page.getByRole('link', { name: /^.*cook mode/i })).toHaveCount(0);
	});
	if (isPhone(testInfo)) {
		await expect(page.getByRole('link', { name: 'Start cook mode', exact: true })).toHaveCount(0);
		await fillBar(page);
		await expect(
			page.locator('[data-covers-top]').getByRole('link', { name: 'Cook mode' })
		).toHaveCount(0);
	} else {
		await expect(page.getByRole('link', { name: 'Cook mode', exact: true })).toHaveCount(0);
	}
});

test('steps but no ingredients: cook buttons stay', async ({ page }, testInfo) => {
	const recipe = await createRecipe(page, {
		...loadFixture(1),
		title: `Unstocked ${uniqueToken()}`,
		ingredientGroups: [{ name: null, ingredients: [] }],
		steps: [{ text: 'Mix and bake.', references: [], times: [] }]
	});
	await page.goto(`/recipes/${recipe.slug}`);
	await test.step('the method stays beside the empty list', async () => {
		await expect(page.getByText('Mix and bake.', { exact: true })).toBeVisible();
		await expect(emptyCard(page, 'basket')).toBeVisible();
		await expect(emptyCard(page, 'note')).toHaveCount(0);
		await expect(page.getByRole('link', { name: /^.*cook mode/i }).first()).toBeVisible();
	});
	if (isPhone(testInfo)) {
		await expect(page.getByRole('link', { name: 'Start cook mode', exact: true })).toBeVisible();
		await fillBar(page);
		await expect(
			page.locator('[data-covers-top]').getByRole('link', { name: 'Cook mode' })
		).toBeVisible();
	} else {
		await expect(page.getByRole('link', { name: 'Cook mode', exact: true })).toBeVisible();
	}
});

// The sweep sets its own widths.
test.describe('scaling', { tag: '@desktop-only' }, () => {
	/** Where the byline's parts sit: the name text, the dot, the heart and
	 * the centers of every visible part of the Lecker unit. */
	const measure = (page: Page) =>
		page.evaluate(() => {
			const root = document.querySelector('main [data-byline]')!;
			const name = root.querySelector('[data-name]')!;
			const texts: Text[] = [];
			const walker = document.createTreeWalker(name, NodeFilter.SHOW_TEXT);
			while (walker.nextNode()) {
				if (walker.currentNode.textContent!.trim()) texts.push(walker.currentNode as Text);
			}
			const range = document.createRange();
			range.selectNodeContents(texts[0]);
			const nameLeft = range.getBoundingClientRect().left;
			range.selectNodeContents(texts.at(-1)!);
			const nameText = range.getBoundingClientRect();
			const tasty = root.querySelector('[data-byline-tasty]')!;
			const dot = tasty.firstElementChild!.getBoundingClientRect();
			const clip = tasty.parentElement!.getBoundingClientRect().left;
			const heart = tasty.querySelector('svg')!.getBoundingClientRect();
			const parts = [
				heart,
				...[...tasty.querySelectorAll('.initial-centered')].map((el) => el.getBoundingClientRect()),
				...[...tasty.querySelectorAll('span')]
					.filter(
						(el) =>
							el !== tasty.firstElementChild &&
							el.children.length === 0 &&
							el.textContent!.trim() &&
							!el.classList.contains('sr-only') &&
							!el.closest('.initial-centered')
					)
					.map((el) => el.getBoundingClientRect())
			];
			return {
				nameLeft,
				nameRight: nameText.right,
				nameBottom: name.getBoundingClientRect().bottom,
				dot: { left: dot.left, right: dot.right, center: dot.left + dot.width / 2 },
				clip,
				heart: { left: heart.left, top: heart.top },
				centers: parts.map((box) => box.top + box.height / 2),
				overflow: document.documentElement.scrollWidth - innerWidth
			};
		});

	test('120 votes at every width', async ({ page, playwright, owner, me }) => {
		const token = uniqueToken();
		const author = `au${token}`.slice(0, 20);
		await createUser(owner, { username: author, displayName: 'Maximiliane Huber' });
		await become(page, author);
		const recipe = await createRecipe(page, { ...loadFixture(1), title: `Many ${token}` });
		await become(page, me.username);
		// Three real voters for the faces; the other 117 are answered, not made.
		await addVoters(owner, playwright.request, recipe.id, token, 3);
		await page.route(`**/api/v1/recipes/by-slug/${recipe.slug}`, async (route) => {
			const response = await route.fetch();
			const body = (await response.json()) as { tastyBy: { id: string }[] };
			const [first] = body.tastyBy;
			const more = Array.from({ length: 117 }, (_, i) => ({ ...first, id: `${first.id}-${i}` }));
			await route.fulfill({
				response,
				json: { ...body, tastyCount: 120, tastyBy: [...body.tastyBy, ...more] }
			});
		});

		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto(`/recipes/${recipe.slug}`);
		const heart = unit(page).getByRole('button', { name: 'Tasty', exact: true });
		const count = heart.locator('span[aria-hidden="true"]');
		await expect(count).toHaveText('120');
		await expect(unit(page).locator('.initial-centered')).toHaveCount(3);
		await expect(unit(page).getByText('+117', { exact: true })).toBeVisible();
		await expect(count).toHaveCSS('font-variant-numeric', /tabular-nums/);

		await expect(async () => {
			const narrow = await measure(page);
			expect(narrow.overflow, 'overflow at 320px').toBeLessThanOrEqual(0);
			expect(narrow.heart.top, 'wrapped at 320px').toBeGreaterThanOrEqual(narrow.nameBottom);
			expect(Math.abs(narrow.heart.left - narrow.nameLeft), 'under the name').toBeLessThanOrEqual(
				1
			);
			expect(narrow.dot.right, 'dot clipped').toBeLessThanOrEqual(narrow.nameLeft);
			for (const center of narrow.centers)
				expect(Math.abs(center - narrow.centers[0])).toBeLessThan(2);
			// eslint-disable-next-line e2e/to-pass -- one-way: the byline's font swaps in once, then the line stays
		}).toPass();

		for (const width of [390, 768, 1024, 1280]) {
			await page.setViewportSize({ width, height: 900 });
			await expect(async () => {
				const m = await measure(page);
				expect(m.overflow, `overflow at ${width}px`).toBeLessThanOrEqual(0);
				for (const center of m.centers) {
					expect(Math.abs(center - m.centers[0]), `one line at ${width}px`).toBeLessThan(2);
				}
				if (m.heart.top < m.nameBottom) {
					// Beside the name: the dot shows between them.
					expect(m.dot.left, `dot shown at ${width}px`).toBeGreaterThanOrEqual(m.clip);
					expect(m.dot.center, `dot after the name at ${width}px`).toBeGreaterThan(m.nameRight);
					expect(m.dot.center, `dot before the heart at ${width}px`).toBeLessThan(m.heart.left);
				} else {
					expect(Math.abs(m.heart.left - m.nameLeft)).toBeLessThanOrEqual(1);
					expect(m.dot.right).toBeLessThanOrEqual(m.nameLeft);
				}
				// eslint-disable-next-line e2e/to-pass -- one-way: at a set width the byline wraps once and stays
			}).toPass();
		}
	});

	test('a 64-character name truncates and the colophon shows it in full', async ({
		page,
		playwright,
		owner,
		me
	}) => {
		const token = uniqueToken();
		const displayName = 'Maximiliane Theodora Oberhuber-Wittgenstein von Hohenzollern-Sig';
		expect(displayName).toHaveLength(64);
		const author = `ln${token}`.slice(0, 20);
		await createUser(owner, { username: author, displayName });
		await become(page, author);
		const recipe = await createRecipe(page, { ...loadFixture(1), title: `Long ${token}` });
		await become(page, me.username);
		await addVoters(owner, playwright.request, recipe.id, token, 2);

		const name = async () =>
			byline(page)
				.locator('[data-name]')
				.evaluate((root) => {
					const el = [root, ...root.querySelectorAll('*')].find(
						(e) => getComputedStyle(e).textOverflow === 'ellipsis'
					)!;
					const tasty = document.querySelector('main [data-byline-tasty]')!;
					return {
						cut: el.scrollWidth > el.clientWidth,
						alone: tasty.getBoundingClientRect().top >= root.getBoundingClientRect().bottom
					};
				});
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto(`/recipes/${recipe.slug}`);
		await expect(unit(page).getByRole('button', { name: 'Tasty', exact: true })).toBeVisible();
		await expect.poll(name).toEqual({ cut: true, alone: true });
		// Wrapped, "♥ 2" starts the line: its hit still spans 44px, short of the faces.
		const heart = unit(page).getByRole('button', { name: 'Tasty', exact: true });
		await expectHit(heart, 0, 22);
		await expectFacesEdge(page);
		const added = page.locator('main footer p').filter({ hasText: /^Added by/ });
		await expect(added).toContainText(displayName);
		// The colophon wraps the name rather than cut it.
		const full = added.getByRole('button', { name: displayName });
		await expect
			.poll(() =>
				full.evaluate((el) => ({
					cut: el.scrollWidth > el.clientWidth,
					inside: el.getBoundingClientRect().right <= window.innerWidth
				}))
			)
			.toEqual({ cut: false, inside: true });

		await page.setViewportSize({ width: 1280, height: 900 });
		await expect.poll(name).toEqual({ cut: false, alone: false });
	});

	test('the avatar opens the person card and is not tabbable', async ({ page, me }) => {
		const recipe = await createRecipe(page, { ...loadFixture(1), title: `Face ${uniqueToken()}` });
		await page.goto(`/recipes/${recipe.slug}`);
		const avatar = byline(page).locator('button[tabindex="-1"][aria-hidden="true"]');
		await expect(avatar).toHaveCount(1);
		await page.locator('main h1').click();
		await page.keyboard.press('Tab');
		await expect(
			byline(page).getByRole('button', { name: `by ${me.username}`, exact: true })
		).toBeFocused();
		await avatar.click();
		await expect(
			page.getByRole('link', { name: new RegExp(`Recipes by ${me.username}`) })
		).toBeVisible();
	});

	test('the scrolled recipe bar fits its circles at 320px', async ({ page }) => {
		const recipe = await createRecipe(page, {
			...loadFixture(4),
			title: `Circles ${uniqueToken()}`
		});
		await page.setViewportSize({ width: 320, height: 700 });
		await page.goto(`/recipes/${recipe.slug}`);
		// The star wears its neighbors' shadow over the photo and drops it
		// with them once the bar fills.
		const bar = page.locator('[data-covers-top]');
		// `shadow-none` computes to transparent zero layers, not to `none`:
		// both draw nothing, so they count as the same.
		const shadows = () =>
			bar.evaluate((el) =>
				['Favorite', 'Back'].map((name) => {
					const shadow = getComputedStyle(el.querySelector(`[aria-label="${name}"]`)!).boxShadow;
					return /^(rgba\(0, 0, 0, 0\) 0px 0px 0px 0px(, )?)+$/.test(shadow) ? 'none' : shadow;
				})
			);
		await expect
			.poll(async () => {
				const [star, back] = await shadows();
				return back !== 'none' && star === back;
			})
			.toBe(true);
		await fillBar(page);
		await expect.poll(shadows).toEqual(['none', 'none']);
		await expect(async () => {
			const m = await bar.evaluate((bar) => ({
				overflow: bar.scrollWidth - bar.clientWidth,
				circles: [...bar.querySelectorAll('button, a')]
					.filter((el) => el.getBoundingClientRect().width > 0)
					.map((el) => [el.getBoundingClientRect().width, el.getBoundingClientRect().height])
			}));
			expect(m.overflow).toBeLessThanOrEqual(0);
			expect(m.circles).toHaveLength(4);
			for (const [w, h] of m.circles) {
				expect(Math.abs(w - 44)).toBeLessThanOrEqual(0.5);
				expect(Math.abs(h - 44)).toBeLessThanOrEqual(0.5);
			}
			// eslint-disable-next-line e2e/to-pass -- one-way: the filled bar keeps its circles
		}).toPass();
	});
});

test('a long word in the description wraps on a narrow phone', async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 800 });
	const word = 'w'.repeat(60);
	const recipe = await createRecipe(page, { ...loadFixture(1), description: word });
	await page.goto(`/recipes/${recipe.slug}`);
	const text = page.getByText(word, { exact: true });
	await expect
		.poll(() => text.evaluate((el) => el.scrollWidth - el.clientWidth))
		.toBeLessThanOrEqual(0);
});
