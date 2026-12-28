import type { Page } from '@playwright/test';
import {
	type Caller,
	cards,
	createRecipe,
	createUser,
	expect,
	loadFixture,
	signInAs,
	starRecipe,
	test,
	tinyPng,
	uniqueToken,
	uploadImage,
	visit
} from './helpers';

/** Marks a recipe tasty through the API, as whoever `page` is signed in as. */
async function markTasty(page: Page, recipeId: string) {
	const response = await page.request.put(`/api/v1/recipes/${recipeId}/tasty`);
	expect(response.status(), await response.text()).toBe(204);
}

/** Creates people of the test's own, `prefix` and a token each; returns their names. */
async function newPeople(owner: Caller, ...prefixes: string[]) {
	const people = await Promise.all(prefixes.map((username) => createUser(owner, { username })));
	return people.map((person) => person.username);
}

test('the author has nothing to press, on the card or on the recipe page', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await createRecipe(page, { ...loadFixture(1), title: `Tasty ${token}` });
	await visit(page, `/?q=${token}`, cards(page).first());
	await expect(cards(page)).toHaveText([`Tasty ${token}`]);
	await expect(page.getByRole('article').getByRole('button', { name: /tasty/i })).toHaveCount(0);
	await visit(page, `/recipes/${recipe.slug}`, page.getByRole('heading', { level: 1 }));
	await expect(
		page.getByRole('button', { name: 'Favorite', exact: true, pressed: false })
	).toBeVisible();
	await expect(page.getByRole('button', { name: 'Tasty', exact: true })).toHaveCount(0);
});

test('a member marks somebody else’s recipe tasty and the mark stays', async ({ page, owner }) => {
	const token = uniqueToken();
	const [mara] = await newPeople(owner, 'mara');
	const recipe = await createRecipe(page, { ...loadFixture(1), title: `Tasty ${token}` });
	await signInAs(page, mara);
	await visit(page, `/recipes/${recipe.slug}`, page.getByRole('heading', { level: 1 }));
	const saved = page.waitForResponse(
		(r) => r.url().endsWith(`/recipes/${recipe.id}/tasty`) && r.request().method() === 'PUT'
	);
	await page.getByRole('button', { name: 'Tasty', exact: true, pressed: false }).click();
	const pressed = page.getByRole('button', { name: 'Tasty', exact: true, pressed: true });
	await expect(pressed).toBeVisible();
	await expect(page.getByRole('button', { name: `Tasty for: ${mara}` })).toBeVisible();
	// The button turns at once: a reload before the answer would abort the save.
	expect((await saved).ok()).toBe(true);
	await page.reload();
	await expect(pressed).toBeVisible();
	await expect(page.getByRole('button', { name: `Tasty for: ${mara}` })).toBeVisible();
});

test('the author sees on the recipe page who finds it tasty', async ({ page, owner, me }) => {
	const token = uniqueToken();
	const [mara] = await newPeople(owner, 'mara');
	const recipe = await createRecipe(page, { ...loadFixture(1), title: `Tasty ${token}` });
	await signInAs(page, mara);
	await markTasty(page, recipe.id);
	await signInAs(page, me.username);
	await visit(page, `/recipes/${recipe.slug}`, page.getByRole('heading', { level: 1 }));
	await expect(page.getByRole('button', { name: `Tasty for: ${mara}` })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Tasty', exact: true })).toHaveCount(0);
});

// The card shows the count and nothing to press, on every width; a phone's
// two-column card has no room for it. The heart is filled for whoever gave the
// mark and for the author, whom only others can give one, outlined for the rest.
for (const [who, filled] of [
	['the member who marked it', true],
	['a member who did not', false],
	['its author', true]
] as const) {
	test(`the card counts the tasty mark for ${who}`, async ({ page, isMobile, owner, me }) => {
		const token = uniqueToken();
		const [mara, nia] = await newPeople(owner, 'mara', 'nia');
		const recipe = await createRecipe(page, { ...loadFixture(1), title: `Tasty ${token}` });
		await signInAs(page, mara);
		await markTasty(page, recipe.id);
		if (who === 'a member who did not') await signInAs(page, nia);
		if (who === 'its author') await signInAs(page, me.username);
		await visit(page, `/?q=${token}`, cards(page).first());
		await expect(cards(page)).toHaveText([`Tasty ${token}`]);
		await expect(page.getByRole('article').getByRole('button', { name: /tasty/i })).toHaveCount(0);
		const count = page
			.getByRole('main')
			.getByTitle('1 person finds this tasty', { exact: true })
			.filter({ visible: true });
		await expect(count).toHaveCount(isMobile ? 0 : 1);
		if (isMobile) return;
		if (filled) await expect(count).toHaveAttribute('data-filled');
		else await expect(count).not.toHaveAttribute('data-filled');
	});
}

// The count is display only on every width: a tablet from 768px shows the
// desktop card under a finger, and a mis-tap must not write a mark.
for (const [at, width, tag] of [
	['a phone', null, '@mobile-only'],
	['900px', 900, '@desktop-only'],
	['1280px', 1280, '@desktop-only']
] as const) {
	test(`a tap on the count opens the recipe, at ${at}`, { tag }, async ({ page, owner }) => {
		const token = uniqueToken();
		const [jo, ky] = await newPeople(owner, 'jo', 'ky');
		const recipe = await createRecipe(page, { ...loadFixture(2), title: `Count ${token}` });
		await signInAs(page, jo);
		await markTasty(page, recipe.id);
		// ky, who could mark it but has not, is the one who taps.
		await signInAs(page, ky);
		if (width) await page.setViewportSize({ width, height: 900 });
		// A phone's two-column card has no room for the count; one per row shows it.
		else await page.addInitScript(() => localStorage.setItem('rezepte-phone-columns', '1'));
		await visit(page, `/?q=${token}`, cards(page).first());
		await expect(cards(page)).toHaveText([`Count ${token}`]);
		const mark = page
			.getByRole('main')
			.getByTitle('1 person finds this tasty', { exact: true })
			.filter({ visible: true });
		await expect(mark).toBeVisible();
		// eslint-disable-next-line no-restricted-syntax -- the mark lets taps and clicks through; force hits its center, where the card's link takes it
		await (width ? mark.click({ force: true }) : mark.tap({ force: true }));
		await expect(page).toHaveURL(`/recipes/${recipe.slug}`);
		// Nothing was marked on the way: ky's heart is still unpressed, jo's
		// mark the only one.
		await expect(
			page.getByRole('button', { name: 'Tasty', exact: true, pressed: false })
		).toBeVisible();
		await expect(page.getByRole('button', { name: `Tasty for: ${jo}` })).toBeVisible();
	});
}

test(
	'sorts the overview by the most tasty marks',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const token = uniqueToken();
		const [ann, bo] = await newPeople(owner, 'ann', 'bo');
		const once = await createRecipe(page, { ...loadFixture(1), title: `Once ${token}` });
		const twice = await createRecipe(page, { ...loadFixture(2), title: `Twice ${token}` });
		await createRecipe(page, { ...loadFixture(3), title: `Never ${token}` });
		await signInAs(page, ann);
		await markTasty(page, twice.id);
		await markTasty(page, once.id);
		await signInAs(page, bo);
		await markTasty(page, twice.id);

		await visit(page, `/?q=${token}`, cards(page).first());
		await page.getByRole('button', { name: /^Sort by/ }).click();
		await page.getByRole('option', { name: 'Tastiest', exact: true }).click();

		await expect(page).toHaveURL(/sort=tasty/);
		await expect(cards(page)).toHaveText([`Twice ${token}`, `Once ${token}`, `Never ${token}`]);
	}
);

/** The sizes that are off by half a pixel or more, as text; `[what, is, should be]` each. */
const off = (sizes: [string, number, number][]) =>
	sizes
		.filter(([, is, should]) => Math.abs(is - should) >= 0.5)
		.map(([what, is, should]) => `${what}: ${is}, not ${should}`);

/** Where the tasty mark and the star sit on a card: their tops, heights,
 * and each one's inset from its own side. */
async function corners(page: Page, title: string) {
	return page.getByRole('article', { name: title }).evaluate((card) => {
		const c = card.getBoundingClientRect();
		const mark = [...card.querySelectorAll<HTMLElement>('[title$="finds this tasty"]')]
			.find((el) => el.checkVisibility())!
			.getBoundingClientRect();
		const star = card.querySelector('[data-card-star]')!.getBoundingClientRect();
		return {
			tops: [mark.top - c.top, star.top - c.top],
			heights: [mark.height, star.height],
			insets: [mark.left - c.left, c.right - star.right]
		};
	});
}

// The author circle closes the bottom-right corner as the star opens the
// top-right one: the same diameter, as far in from the side and the foot as
// the star is from the side and the top - on a photo card, a text card and a
// card without facts, whose circle hangs on its last line, at every width.
// The set takes three sizes with the card (24px on a phone's two columns,
// 30px on the desktop's small and medium cards, 36px on its large ones and a
// phone's single column), each concentric with the card's corner. The tasty
// mark mirrors the star in the opposite top corner: same top, same height,
// same inset, wherever it shows: from md up, and on a phone's one column. A
// phone's two-column card, in the phone look below md, leaves it out. The
// sweep covers the phone widths itself.
for (const [look, storage, widths, diameter] of [
	["a phone's two columns", {}, [320, 360, 767], 24],
	['the desktop', {}, [768, 1280], 30],
	["the desktop's large cards", { 'rezepte-card-size': 'large' }, [768, 1280], 36],
	["a phone's one column", { 'rezepte-phone-columns': '1' }, [360, 767], 36]
] as [string, Record<string, string>, number[], number][]) {
	test(
		`the author circle mirrors the star down the right edge, on ${look}`,
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = uniqueToken();
			const photo = await createRecipe(page, { ...loadFixture(3), title: `Photo ${token}` });
			await uploadImage(page, photo.id, tinyPng([200, 120, 40], 400, 300));
			const text = await createRecipe(page, { ...loadFixture(3), title: `Text ${token}` });
			const bare = { ...loadFixture(2), prepMinutes: null, cookMinutes: null, tags: [] };
			const bareOne = await createRecipe(page, { ...bare, title: `Bare ${token}` });
			const barePlain = await createRecipe(page, {
				...bare,
				title: `Bare plain ${token}`,
				description: ''
			});
			// Edited by somebody else: two circles, the editor's overlapping the
			// author's. Open on purpose: editing-rights.test.ts flips the default.
			const pair = await createRecipe(page, {
				...loadFixture(3),
				title: `Pair ${token}`,
				editPolicy: 'open'
			});
			await uploadImage(page, pair.id, tinyPng([90, 140, 60], 300, 400));
			const [kim] = await newPeople(owner, 'kim');
			await signInAs(page, kim);
			await markTasty(page, photo.id);
			const edited = await page.request.put(`/api/v1/recipes/${pair.id}`, {
				data: { ...loadFixture(3), title: `Pair ${token} new` }
			});
			expect(edited.ok(), await edited.text()).toBe(true);
			// The star, the circles' reference, shows on a favorite only.
			for (const { id } of [photo, text, bareOne, barePlain, pair]) await starRecipe(page, id);

			await page.addInitScript((storage) => {
				for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value);
			}, storage);
			await page.setViewportSize({ width: widths[0], height: 900 });
			await visit(page, `/?q=${token}`, cards(page).first());
			await expect(cards(page)).toHaveCount(5);
			for (const width of widths) {
				await page.setViewportSize({ width, height: 900 });
				// The card settles after a resize: the tags line comes or goes, and
				// the marks follow it.
				const photoAt = `Photo ${token} at ${width}px`;
				if (diameter === 24) {
					await expect(
						page
							.getByRole('article', { name: `Photo ${token}` })
							.getByTitle(/finds this tasty/)
							.filter({ visible: true }),
						`the tasty mark, ${photoAt}`
					).toHaveCount(0);
				} else {
					await expect
						.poll(async () => {
							const { tops, heights, insets } = await corners(page, `Photo ${token}`);
							return off([
								['tasty mark height', heights[0], diameter],
								['star height', heights[1], diameter],
								['tasty mark top', tops[0], tops[1]],
								['tasty mark inset', insets[0], insets[1]]
							]);
						}, photoAt)
						.toEqual([]);
				}
				for (const title of [
					`Photo ${token}`,
					`Text ${token}`,
					`Bare ${token}`,
					`Bare plain ${token}`,
					`Pair ${token} new`
				]) {
					const at = `${title} at ${width}px`;
					await expect
						.poll(async () => {
							const m = await page.getByRole('article', { name: title }).evaluate((card) => {
								const c = card.getBoundingClientRect();
								const star = card.querySelector('[data-card-star]')!.getBoundingClientRect();
								const marks = card.querySelector('[data-marks] button')!;
								const circle = marks.firstElementChild!.getBoundingClientRect();
								const row = marks.getBoundingClientRect();
								return {
									radius: parseFloat(getComputedStyle(card).borderTopRightRadius),
									sizes: [circle.width, circle.height, star.height],
									sides: [c.right - row.right, c.right - star.right],
									ends: [c.bottom - row.bottom, star.top - c.top]
								};
							});
							return off([
								['diameter across', m.sizes[0], m.sizes[2]],
								['diameter down', m.sizes[1], m.sizes[2]],
								['side', m.sides[0], m.sides[1]],
								['foot', m.ends[0], m.ends[1]],
								['star', m.sizes[2], diameter],
								['corner', m.radius, m.sizes[2] / 2 + m.sides[1]]
							]);
						}, at)
						.toEqual([]);
				}
			}
		}
	);
}

// On a phone the recipe page is where both marks are set, so the star is
// thumb-sized there: 44px, the phone floor for an action. The heart's 44px
// hit is the byline's (recipe-head.test.ts).
// The desktop keeps its 36px pair.
test(
	'the star on the recipe page is thumb-sized on a phone',
	{ tag: '@mobile-only' },
	async ({ page, owner }) => {
		const token = uniqueToken();
		const [kai] = await newPeople(owner, 'kai');
		const recipe = await createRecipe(page, { ...loadFixture(4), title: `Thumb ${token}` });
		await signInAs(page, kai);
		await visit(page, `/recipes/${recipe.slug}`, page.getByRole('heading', { level: 1 }));

		const star = page.getByRole('button', { name: 'Favorite', exact: true });
		await expect
			.poll(async () => {
				const box = await star.boundingBox();
				return box ? Math.min(box.height, box.width) : 0;
			})
			.toBeGreaterThanOrEqual(44);
	}
);

test('a text card shows the tasty count in its top-left corner', async ({
	page,
	isMobile,
	owner,
	me
}) => {
	const token = uniqueToken();
	const [lu] = await newPeople(owner, 'lu');
	const recipe = await createRecipe(page, { ...loadFixture(2), title: `Plain ${token}` });
	await createRecipe(page, { ...loadFixture(2), title: `Unmarked ${token}` });

	await signInAs(page, lu);
	await markTasty(page, recipe.id);
	await signInAs(page, me.username);
	await starRecipe(page, recipe.id);

	// A phone's two-column card has no room for the count; one per row shows it.
	if (isMobile) await page.addInitScript(() => localStorage.setItem('rezepte-phone-columns', '1'));
	await visit(page, `/?q=${token}`, cards(page).first());
	await expect(cards(page)).toHaveCount(2);
	// The author's own recipe: the count, as tall as the star and as far in
	// from its corner.
	const size = isMobile ? 36 : 30;
	await expect
		.poll(async () => {
			const { tops, heights, insets } = await corners(page, `Plain ${token}`);
			return off([
				['tasty mark height', heights[0], size],
				['star height', heights[1], size],
				['tasty mark top', tops[0], tops[1]],
				['tasty mark inset', insets[0], insets[1]]
			]);
		})
		.toEqual([]);
	// Nobody finds the other one tasty yet: no mark.
	await expect(
		page
			.getByRole('article', { name: `Unmarked ${token}` })
			.getByTitle(/finds this tasty/)
			.filter({ visible: true })
	).toHaveCount(0);
});

/** The alpha of a computed color, `rgba(…)` or `color(srgb … / a)`. */
const alpha = (color: string) => {
	const m = color.match(/^rgba\(.*,\s*([\d.]+)\)$/) ?? color.match(/\/\s*([\d.]+)\s*\)$/);
	return m ? parseFloat(m[1]) : 1;
};

// On a photo the marks are made of the card's own scrim: translucent, with
// a cream hairline and no drop shadow. A text card keeps its opaque chips.
// One look covers both widths: the material does not change with the width.
test(
	'photo card marks are the scrim, translucent',
	{ tag: '@desktop-only' },
	async ({ page, owner, me }) => {
		const token = uniqueToken();
		const [ivo] = await newPeople(owner, 'ivo');
		const photo = await createRecipe(page, { ...loadFixture(3), title: `Scrim ${token}` });
		await uploadImage(page, photo.id, tinyPng([200, 120, 40], 400, 300));
		const text = await createRecipe(page, { ...loadFixture(2), title: `Cloth ${token}` });
		await signInAs(page, ivo);
		await markTasty(page, photo.id);
		await signInAs(page, me.username);
		await starRecipe(page, photo.id);
		await starRecipe(page, text.id);

		await visit(page, `/?q=${token}`, cards(page).first());
		await expect(cards(page)).toHaveCount(2);
		const ground = (title: string, mark: string) =>
			page
				.getByRole('article', { name: title })
				.locator(mark)
				.filter({ visible: true })
				.evaluate((el) => {
					const chip = getComputedStyle(el.closest('[data-cover-chip]')!);
					return { background: chip.backgroundColor, shadow: chip.boxShadow };
				});
		for (const mark of ['[data-card-star]', '[title="1 person finds this tasty"]']) {
			await expect
				.poll(async () => {
					const { background, shadow } = await ground(`Scrim ${token}`, mark);
					return {
						alpha: Math.round(alpha(background) * 100) / 100,
						inset: shadow.includes('inset'),
						// A comma outside parentheses would start a second one.
						shadows: shadow.split(/,(?![^(]*\))/).length
					};
				}, mark)
				// The light theme's `--photo-chip-alpha`, and the hairline alone.
				.toEqual({ alpha: 0.8, inset: true, shadows: 1 });
		}
		await expect
			.poll(async () => alpha((await ground(`Cloth ${token}`, '[data-card-star]')).background))
			.toBe(1);
	}
);
