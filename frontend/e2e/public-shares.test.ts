import type { Browser, Locator, Page } from '@playwright/test';
import type { Recipe, RecipeInput } from '../src/lib/api/recipes';
import {
	addDiaryEntry,
	addDiaryPhoto,
	type Caller,
	createCollection,
	createPublicShare,
	createRecipe,
	createUser,
	expect,
	holdToasts,
	loadFixture,
	openDialog,
	openFromPeopleList,
	openLinkTab,
	openRecipeMenu,
	patchSettings,
	type PublicShare,
	recipeEdges,
	type Refusal,
	setCanSharePublicly,
	setOwnAvatarViaApi,
	setPublicShares,
	SIGNED_OUT,
	signIn,
	test,
	tinyPng,
	uniqueToken,
	uploadImage
} from './helpers';
import {
	create,
	createDough,
	createTart,
	line,
	lineOf,
	photographDough,
	stepsOf
} from './linked-helpers';

// Public sharing is an instance-wide switch, like link previews: this file
// runs in the desktop project only (the mobile project ignores it), and
// every test that flips it turns it back off, whatever happens. They share
// one instance, so they run one after the other rather than in parallel.
// The tests that never flip it, and so run on a phone too, live in
// public-shares-stateless.test.ts.
test.describe.configure({ mode: 'serial' });

// Every test starts on the defaults it reads: the attribution footer on, the
// sharer's ribbon off, set rather than assumed.
test.beforeEach(async ({ page, owner }) => {
	await holdToasts(page);
	await patchSettings(owner, { publicShareAttribution: true, publicShareSharer: false });
});

// Clicks an owner control and returns once the service saved it: the control
// shows the new value at once, before the save.
async function saveBy(page: Page, control: Locator) {
	const saved = page.waitForResponse(
		(r) => r.request().method() === 'PATCH' && r.url().endsWith('/api/v1/settings')
	);
	await control.click();
	expect((await saved).ok()).toBe(true);
}

/** Whether two edges line up, to the rounding of a pixel or two. */
const level = (a = NaN, b = NaN) => Math.abs(a - b) <= 2;

/** The recipe shared, and a page of someone without an account, still blank. */
async function withStranger(
	page: Page,
	owner: Caller,
	browser: Browser,
	input: RecipeInput,
	see: (stranger: Page, share: PublicShare, recipe: Recipe) => Promise<void>
) {
	const recipe = await createRecipe(page, input);
	// A fresh context with no session cookie at all.
	const context = await browser.newContext({ storageState: SIGNED_OUT });
	try {
		await setPublicShares(owner, true);
		await see(await context.newPage(), await createPublicShare(page, recipe.id), recipe);
	} finally {
		await context.close();
		await setPublicShares(owner, false);
	}
}

test('a stranger reads a public link', async ({ page, browser, owner }) => {
	const title = `Public ${uniqueToken()}`;
	const input = {
		...loadFixture(0),
		title,
		sourceName: 'Aunt Erika',
		sourceUrl: 'https://www.example.test/pie'
	};
	await withStranger(page, owner, browser, input, async (stranger, share, recipe) => {
		await uploadImage(page, recipe.id, tinyPng());
		await stranger.goto(share.path);

		await stranger.getByRole('heading', { level: 1, name: title }).waitFor();
		await expect(stranger.getByRole('heading', { name: 'Ingredients' })).toBeVisible();
		await expect(stranger.getByRole('heading', { name: 'Method' })).toBeVisible();

		const photo = stranger.getByRole('img', { name: title }).first();
		await expect(photo).toBeVisible();
		await expect(photo).toHaveJSProperty('complete', true);
		await expect
			.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
			.toBeGreaterThan(0);

		const footer = stranger.getByRole('contentinfo');
		await expect(footer).toContainText('A cookbook like this one?');
		await expect(footer.getByRole('link', { name: /Get Rezepte/ })).toHaveAttribute(
			'href',
			'https://getrezepte.app/'
		);
		await expect(footer.getByRole('link', { name: /Source/ })).toHaveAttribute(
			'href',
			'https://github.com/s-frei/rezepte'
		);

		// The credit travels with a shared recipe: whoever it was adapted
		// from is part of the recipe, not of the instance that keeps it.
		const credit = stranger.getByRole('main').getByText(/^Adapted from /);
		await expect(credit.getByRole('link', { name: 'Aunt Erika' })).toHaveAttribute(
			'href',
			'https://www.example.test/pie'
		);

		// A fresh context reports a light device; the button flips what is
		// on screen, and back.
		await stranger.getByRole('button', { name: 'Switch to the dark theme' }).click();
		await expect(stranger.locator('html')).toHaveAttribute('data-theme', 'dark');
		await stranger.getByRole('button', { name: 'Switch to the light theme' }).click();
		await expect(stranger.locator('html')).toHaveAttribute('data-theme', 'light');
	});
});

test('a public link keeps the members’ side to themselves', async ({ page, browser, owner }) => {
	const title = `Private ${uniqueToken()}`;
	await withStranger(
		page,
		owner,
		browser,
		{ ...loadFixture(0), title },
		async (stranger, share, recipe) => {
			await addDiaryEntry(page, recipe.id, 'Only for the members.');
			const commentImageId = await addDiaryPhoto(page, recipe.id, 'A private photo', tinyPng());
			await stranger.goto(share.path);

			await stranger.getByRole('heading', { level: 1, name: title }).waitFor();
			await expect(stranger.getByText(recipe.createdBy.displayName)).toHaveCount(0);
			// The comments stay among the members.
			await expect(stranger.getByRole('tab', { name: /^Comments/ })).toHaveCount(0);
			await expect(stranger.getByText('Only for the members.')).toHaveCount(0);
			// ... and so do their photos, whichever way they are asked for.
			await expect(stranger.getByText('A private photo')).toHaveCount(0);
			const token = share.path.replace('/s/', '');
			const leaked = await stranger.request.get(
				`/public-images/${token}/${commentImageId}/thumb.jpg`
			);
			expect(leaked.status()).toBe(404);
			await expect(stranger.getByRole('link', { name: 'Edit' })).toHaveCount(0);
			await expect(stranger.getByRole('button', { name: 'Edit' })).toHaveCount(0);
			await expect(stranger.getByRole('button', { name: 'More actions' })).toHaveCount(0);
			await expect(stranger.getByRole('button', { name: 'Add to shopping list' })).toHaveCount(0);
		}
	);
});

test('a public link lays the photo out beside the title, and in the gutter on a phone', async ({
	page,
	browser,
	owner
}) => {
	const title = `Laid out ${uniqueToken()}`;
	await withStranger(
		page,
		owner,
		browser,
		{ ...loadFixture(0), title },
		async (stranger, share, recipe) => {
			await uploadImage(page, recipe.id, tinyPng());
			// From lg the photo stands beside the title.
			await stranger.setViewportSize({ width: 1280, height: 800 });
			await stranger.goto(share.path);
			await stranger.getByRole('heading', { level: 1, name: title }).waitFor();

			// The signed-in page's grid without its plan row and byline: the photo
			// over the ingredients, the card over the method, both ending level.
			await expect
				.poll(async () => {
					const e = await recipeEdges(stranger);
					return {
						coverLeft: level(e.cover?.left, e.ingredients?.left),
						coverRight: level(e.cover?.right, e.ingredients?.right),
						cardLeft: level(e.card?.left, e.method?.left),
						cardRight: level(e.card?.right, e.method?.right),
						bottom: level(e.cover?.bottom, e.card?.bottom),
						scrolls: e.scrollWidth > 1280
					};
				})
				.toEqual({
					coverLeft: true,
					coverRight: true,
					cardLeft: true,
					cardRight: true,
					bottom: true,
					scrolls: false
				});

			// Under its own header the share page keeps the phone's photo in the
			// gutter, rounded: no full-bleed sheet.
			await stranger.setViewportSize({ width: 390, height: 844 });
			await expect
				.poll(() =>
					stranger.locator('[data-recipe-band]').evaluate((el) => {
						const style = getComputedStyle(el);
						return {
							left: el.getBoundingClientRect().left,
							radius: style.borderTopLeftRadius,
							position: style.position
						};
					})
				)
				.toEqual({ left: 20, radius: '24px', position: 'static' });
		}
	);
});

// With the sharer switch off (the default) a public page shows nobody by
// photo, and the browser's bar is the app's, not theirs. The one face a
// public page may show is the sharer's, under that switch (below).
test('a public page shows no one by photo, signed in or not', async ({ page, browser, owner }) => {
	try {
		await setPublicShares(owner, true);
		await setOwnAvatarViaApi(page, tinyPng([30, 140, 90]));
		const title = `Faceless ${uniqueToken()}`;
		const recipe = await createRecipe(page, { ...loadFixture(1), title });
		await addDiaryEntry(page, recipe.id, 'With my face on it');
		const share = await createPublicShare(page, recipe.id);

		const stranger = await browser.newContext({ storageState: SIGNED_OUT });
		try {
			for (const viewer of [page, await stranger.newPage()]) {
				await viewer.goto(share.path);
				await viewer.getByRole('heading', { level: 1, name: title }).waitFor();
				await expect(viewer).toHaveURL(share.path);
				await expect(viewer.locator('img[src*="/avatars/"]')).toHaveCount(0);
				await expect(
					viewer.locator('meta[name="theme-color"][data-scheme="light"]')
				).toHaveAttribute('content', '#f4ede2');
				// A member sees the stranger's page: no app shell, no bottom nav
				// (a <nav> landmark), no account menu, nothing to add to a list.
				await expect(viewer.getByRole('navigation')).toHaveCount(0);
				await expect(viewer.getByRole('button', { name: 'Account menu' })).toHaveCount(0);
				await expect(viewer.getByRole('button', { name: 'Add to shopping list' })).toHaveCount(0);
				await expect(
					viewer.getByRole('contentinfo').getByRole('link', { name: /Get Rezepte/ })
				).toBeVisible();
			}
		} finally {
			await stranger.close();
		}
	} finally {
		await setPublicShares(owner, false);
	}
});

test('a recipe without photos, description or times', async ({ page, owner }) => {
	const title = `Bare ${uniqueToken()}`;
	const fixture = loadFixture(2);
	const recipe = await createRecipe(page, {
		...fixture,
		title,
		description: '',
		prepMinutes: null,
		cookMinutes: null,
		sourceUrl: null
	});

	try {
		await setPublicShares(owner, true);
		const share = await createPublicShare(page, recipe.id);
		const token = share.path.replace('/s/', '');

		await page.goto(`/s/${token}`);
		await page.getByRole('heading', { level: 1, name: title }).waitFor();
		await expect(page.getByRole('img', { name: title })).toHaveCount(0);
		await expect(page.getByText('Prep time', { exact: true })).toHaveCount(0);
		await expect(page.getByText('Cook time', { exact: true })).toHaveCount(0);
		await expect(page.getByRole('main').getByText(/^Adapted from/)).toHaveCount(0);
		// No photo: the drawn cover takes its column, and the servings alone
		// hug their content beside it.
		await expect
			.poll(async () => {
				const e = await recipeEdges(page);
				return {
					coverLeft: level(e.cover?.left, e.ingredients?.left),
					coverRight: level(e.cover?.right, e.ingredients?.right),
					cardLeft: level(e.card?.left, e.method?.left),
					cardHugs: !!e.card && !!e.method && e.card.right < e.method.right - 100
				};
			})
			.toEqual({ coverLeft: true, coverRight: true, cardLeft: true, cardHugs: true });
	} finally {
		await setPublicShares(owner, false);
	}
});

test('a public link opens a step photo from its own image route', async ({
	page,
	browser,
	owner
}) => {
	const input = { ...loadFixture(0), title: `Step photo ${uniqueToken()}` };
	const recipe = await createRecipe(page, input);
	const image = await uploadImage(page, recipe.id, tinyPng());
	const [first, ...rest] = input.steps;
	const phrase = first.text.split(' ').slice(0, 2).join(' ');
	const put = await page.request.put(`/api/v1/recipes/${recipe.id}`, {
		data: { ...input, steps: [{ ...first, photos: [{ phrase, imageId: image.id }] }, ...rest] }
	});
	expect(put.ok(), `PUT recipe failed: ${put.status()} ${await put.text()}`).toBeTruthy();

	const strangerContext = await browser.newContext({ storageState: SIGNED_OUT });
	try {
		await setPublicShares(owner, true);
		const share = await createPublicShare(page, recipe.id);
		const stranger = await strangerContext.newPage();
		await stranger.goto(share.path);
		await stranger.locator('[data-step-photo]').click();
		await expect(stranger.getByRole('dialog').locator('img')).toHaveAttribute(
			'src',
			new RegExp(`/public-images/${share.path.slice(3)}/${image.id}/detail`)
		);
	} finally {
		await strangerContext.close();
		await setPublicShares(owner, false);
	}
});

test.describe('as the owner', () => {
	test.use({ account: 'owner' });

	test('the owner stops public pages from naming Rezepte', async ({ page, browser, owner }) => {
		const recipe = await createRecipe(page, { ...loadFixture(0), title: `Quiet ${uniqueToken()}` });

		try {
			await setPublicShares(owner, true);
			await patchSettings(owner, { publicShareAttribution: true });
			const share = await createPublicShare(page, recipe.id);

			await page.goto('/settings/users');
			const mention = page.getByRole('switch', { name: 'Name Rezepte when sharing' });
			await mention.waitFor();
			await expect(mention).toBeChecked();
			await saveBy(page, mention);
			await expect(mention).not.toBeChecked();

			const strangerContext = await browser.newContext({ storageState: SIGNED_OUT });
			try {
				const stranger = await strangerContext.newPage();
				await stranger.goto(share.path);
				await stranger.getByRole('heading', { level: 1, name: recipe.title }).waitFor();
				await expect(stranger.getByRole('contentinfo')).toHaveCount(0);
			} finally {
				await strangerContext.close();
			}
		} finally {
			await patchSettings(owner, { publicShareAttribution: true });
			await setPublicShares(owner, false);
		}
	});

	test('the owner lets public pages name who shared, with their photo', async ({
		page,
		browser,
		owner
	}) => {
		// The owner flips the switches; the sharer is a person of the test's own,
		// so the photo set here is nobody else's.
		const sharerContext = await browser.newContext({ storageState: SIGNED_OUT });
		const strangerContext = await browser.newContext({ storageState: SIGNED_OUT });
		try {
			await setPublicShares(owner, true);
			await patchSettings(owner, { publicShareSharer: false });
			const sharerPage = await sharerContext.newPage();
			await signIn(sharerPage, (await createUser(owner)).username);
			const recipe = await createRecipe(sharerPage, {
				...loadFixture(0),
				title: `Signed ${uniqueToken()}`
			});
			const me = (await (await sharerPage.request.get('/api/v1/auth/me')).json()) as {
				displayName: string;
			};
			// A photo the stranger sees only while the switch is on, and only at
			// the share's own address.
			await setOwnAvatarViaApi(sharerPage, tinyPng([30, 140, 90]));
			const share = await createPublicShare(sharerPage, recipe.id);
			const stranger = await strangerContext.newPage();
			await stranger.goto(share.path);
			await stranger.getByRole('heading', { level: 1, name: recipe.title }).waitFor();
			// Off: nobody is named, no face shown.
			await expect(stranger.getByText(/^Shared by /)).toHaveCount(0);
			await expect(stranger.locator('img[src$="/sharer.jpg"], img[src*="/avatars/"]')).toHaveCount(
				0
			);

			await page.goto('/settings/users');
			const sharer = page.getByRole('switch', { name: 'Name who shared it' });
			await sharer.waitFor();
			await expect(sharer).not.toBeChecked();
			await saveBy(page, sharer);
			await expect(sharer).toBeChecked();

			await stranger.reload();
			// The ribbon under the title block: the name in the line, the face
			// beside it from the share's own address.
			const ribbon = stranger
				.getByRole('main')
				.locator('p', { hasText: `Shared by ${me.displayName}` });
			await ribbon.waitFor();
			await expect(ribbon.locator('b')).toHaveText(me.displayName);
			const photo = ribbon.locator(`img[src="/public-images/${share.path.slice(3)}/sharer.jpg"]`);
			await expect(photo).toBeVisible();
			await expect
				.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
				.toBeGreaterThan(0);
			await expect(stranger.locator('img[src*="/avatars/"]')).toHaveCount(0);

			// Off again: name and photo go at once, the address with them.
			await patchSettings(owner, { publicShareSharer: false });
			await stranger.reload();
			await stranger.getByRole('heading', { level: 1, name: recipe.title }).waitFor();
			await expect(stranger.getByText(/^Shared by /)).toHaveCount(0);
			await expect(stranger.locator('img[src$="/sharer.jpg"], img[src*="/avatars/"]')).toHaveCount(
				0
			);
			expect(
				(await stranger.request.get(`/public-images/${share.path.slice(3)}/sharer.jpg`)).status()
			).toBe(404);
		} finally {
			await strangerContext.close();
			await sharerContext.close();
			await patchSettings(owner, { publicShareSharer: false });
			await setPublicShares(owner, false);
		}
	});

	// The same switch names Rezepte at the foot of a recipe card, and the owner
	// finds it whether public links are on or not (see share-image.test.ts).
	test('the credit on a recipe card follows the owner setting', async ({ page, owner }) => {
		const recipe = await createRecipe(page, {
			...loadFixture(0),
			title: `Credit ${uniqueToken()}`
		});
		const openCard = async () => {
			await page.getByRole('button', { name: 'Pass on', exact: true }).click();
			// The card the picture is drawn from, laid out with its foot or without.
			await expect(page.getByTestId('share-card')).toContainText(recipe.title);
		};

		try {
			await page.goto('/settings/users');
			await page.getByRole('switch', { name: 'Name Rezepte when sharing' }).waitFor();

			await patchSettings(owner, { publicShareAttribution: false });
			await page.goto(`/recipes/${recipe.slug}`);
			await openCard();
			await expect(page.locator('[data-testid="share-card"] footer')).toHaveCount(0);

			await patchSettings(owner, { publicShareAttribution: true });
			await page.reload();
			await openCard();
			await expect(page.locator('[data-testid="share-card"] footer')).toHaveCount(1);
		} finally {
			await patchSettings(owner, { publicShareAttribution: true });
		}
	});

	// The owner's sheet: it alone carries the way to the switch, the fuller one.
	for (const viewport of [
		{ width: 1280, height: 800 },
		{ width: 360, height: 780 },
		{ width: 320, height: 568 }
	])
		test(`with public sharing off the Link tab offers the just-for-us link only, ${viewport.width} px wide`, async ({
			page,
			owner
		}) => {
			const title = `No sharing ${uniqueToken()}`;
			const recipe = await createRecipe(page, { ...loadFixture(0), title });
			await uploadImage(page, recipe.id, tinyPng([60, 140, 70], 320, 240));
			await setPublicShares(owner, false);
			await page.setViewportSize(viewport);
			await page.goto(`/recipes/${recipe.slug}`);
			const sheet = await openLinkTab(page);
			// No choice to make: the just-for-us facts as one card, no radio.
			await expect(
				sheet.getByText('Opens for anyone with an account here. Never expires.')
			).toBeVisible();
			await expect(sheet.getByRole('radio', { name: /Just for us|For everyone/ })).toHaveCount(0);
			const primary = sheet.getByRole('button', { name: /^(Share|Copy) link$/ }).first();
			await expect(primary).toBeVisible();
			// Measured together until they hold: the fit runs a frame or two after
			// the sheet is up and moves every box.
			await expect
				.poll(async () => {
					const button = await primary.boundingBox();
					const ticket = await sheet.locator('[data-ticket]').boundingBox();
					const card = await sheet.getByText('Just for us', { exact: true }).boundingBox();
					if (!button || !ticket || !card) return null;
					const wide = viewport.width >= 768;
					return {
						buttonOnScreen: button.y + button.height <= viewport.height,
						// The ticket stays inside the sheet and clear of the card below it.
						ticketInside: ticket.x >= 0 && ticket.x + ticket.width <= viewport.width,
						ticketClear: wide || ticket.y + ticket.height <= card.y,
						// No hole: the ticket grows into the room the Image tab leaves, or
						// there was none to leave. The wide dialog has no such stage.
						roomy:
							wide ||
							(await sheet.locator('[data-stage]').evaluate((stage) => {
								const ticket = stage.querySelector<HTMLElement>('[data-ticket]')!;
								const zoom = Number(ticket.style.zoom || 1);
								return zoom > 1 || stage.clientHeight - ticket.offsetHeight * zoom <= 64;
							}))
					};
				})
				.toEqual({ buttonOnScreen: true, ticketInside: true, ticketClear: true, roomy: true });
		});

	// The owner learns where public links are switched on, and lands on that card.
	test('with public sharing off the owner is led to the switch', async ({ page, owner }) => {
		const recipe = await createRecipe(page, { ...loadFixture(0), title: `Led ${uniqueToken()}` });
		await setPublicShares(owner, false);
		await page.goto(`/recipes/${recipe.slug}`);
		const sheet = await openLinkTab(page);
		const off = sheet.getByRole('link', { name: 'Public: off' });
		await expect(off).toHaveAttribute('href', '/settings/users#public-sharing');
		await off.click();
		await expect(page).toHaveURL(/\/settings\/users#public-sharing$/);
		await expect(
			page.getByRole('heading', { name: 'Public sharing', exact: true })
		).toBeInViewport();
	});

	test('the owner switches public sharing and its lifetimes', async ({ page, owner }) => {
		await setPublicShares(owner, false);

		try {
			await page.goto('/settings/users');
			await page.getByRole('heading', { name: 'Public sharing', exact: true }).waitFor();

			// Turning it on asks first; canceling leaves it off.
			const sharingSwitch = page.getByRole('switch', {
				name: 'Members may share recipes publicly'
			});
			const confirm = page.getByRole('dialog', { name: 'Turn on public sharing?' });
			await sharingSwitch.click();
			await expect(confirm).toBeVisible();
			await confirm.getByRole('button', { name: 'Cancel' }).click();
			await expect(confirm).toBeHidden();
			await expect(sharingSwitch).not.toBeChecked();
			await expect(page.getByRole('button', { name: 'Maximum lifetime', exact: true })).toHaveCount(
				0
			);

			await sharingSwitch.click();
			await saveBy(page, confirm.getByRole('button', { name: 'Turn on' }));
			await expect(sharingSwitch).toBeChecked();

			const maxSelect = page.getByRole('button', { name: 'Maximum lifetime', exact: true });
			await maxSelect.click();
			await saveBy(page, page.getByRole('option', { name: '30 days', exact: true }));
			await expect(maxSelect).toContainText('30 days');
			// Its list gone first: both lists offer "30 days".
			await expect(page.getByRole('listbox')).toHaveCount(0);

			// The default is capped along with the maximum: neither "1 year" nor
			// "Permanent" is offered any more.
			const defaultSelect = page.getByRole('button', { name: 'Default lifetime', exact: true });
			await defaultSelect.click();
			await expect(page.getByRole('option', { name: '30 days', exact: true })).toBeVisible();
			await expect(page.getByRole('option', { name: '1 year', exact: true })).toHaveCount(0);
			await expect(page.getByRole('option', { name: 'Permanent', exact: true })).toHaveCount(0);
			await page.keyboard.press('Escape');

			await page.reload();
			await page.getByRole('button', { name: 'Maximum lifetime', exact: true }).waitFor();
			await expect(
				page.getByRole('button', { name: 'Maximum lifetime', exact: true })
			).toContainText('30 days');
			await page.getByRole('button', { name: 'Default lifetime', exact: true }).click();
			await expect(page.getByRole('option', { name: '1 year', exact: true })).toHaveCount(0);
			await page.keyboard.press('Escape');
		} finally {
			await setPublicShares(owner, false);
		}
	});

	test('shared links narrows by status and explains why links are off', async ({
		page,
		browser,
		owner
	}) => {
		const token = uniqueToken();
		const username = `status${token}`;
		const active = `Status active ${token}`;
		const paused = `Status paused ${token}`;
		const activeRecipe = await createRecipe(page, { ...loadFixture(0), title: active });
		const pausedRecipe = await createRecipe(page, { ...loadFixture(1), title: paused });
		const member = await createUser(owner, { username });

		try {
			await setPublicShares(owner, true);
			await createPublicShare(page, activeRecipe.id);
			const memberContext = await browser.newContext({ storageState: SIGNED_OUT });
			try {
				const memberPage = await memberContext.newPage();
				await signIn(memberPage, username);
				await createPublicShare(memberPage, pausedRecipe.id);
			} finally {
				await memberContext.close();
			}
			// Withdrawing the member's right pauses their link; the owner's stays active.
			await setCanSharePublicly(owner, member.id, false);

			await page.goto('/settings/shares?all=1');
			const list = page.getByRole('list', { name: 'Shared links', exact: true });
			await list.getByRole('listitem').filter({ hasText: paused }).waitFor();
			await expect(list.getByRole('listitem').filter({ hasText: active })).toBeVisible();

			await page.getByRole('button', { name: /^Paused/ }).click();
			await expect(page).toHaveURL('/settings/shares?all=1&status=paused');
			await expect(list.getByRole('listitem').filter({ hasText: paused })).toBeVisible();
			await expect(list.getByRole('listitem').filter({ hasText: active })).toHaveCount(0);
			await page.reload();
			await list.getByRole('listitem').filter({ hasText: paused }).waitFor();
			await expect(list.getByRole('listitem').filter({ hasText: active })).toHaveCount(0);

			// With the instance-wide switch off, the page says why nothing opens and
			// where the owner turns it back on.
			await setPublicShares(owner, false);
			await page.reload();
			const notice = page.getByRole('status').filter({ hasText: 'Public sharing is off' });
			await notice.waitFor();
			await expect(notice.getByRole('link', { name: 'Turn it on under People' })).toHaveAttribute(
				'href',
				'/settings/users'
			);
		} finally {
			await setCanSharePublicly(owner, member.id, true);
			await setPublicShares(owner, false);
		}
	});
});

// Stands in for the share sheet, recording each address it was handed.
async function recordShares(page: Page) {
	await page.addInitScript(() => {
		const shared: string[] = [];
		(window as unknown as { shared: string[] }).shared = shared;
		Object.defineProperty(Navigator.prototype, 'share', {
			value: (data: ShareData) => {
				shared.push(data.url ?? '');
				return Promise.resolve();
			}
		});
	});
}

const sharedUrls = (page: Page) =>
	page.evaluate(() => (window as unknown as { shared: string[] }).shared);

// The date the chip and the row show: day and short month, the year only
// when it is not this one. Built inside the page, on its clock and in its
// time zone, as the page builds it.
const shortDate = (page: Page, iso: string) =>
	page.evaluate((iso) => {
		const date = new Date(iso);
		const sameYear = date.getFullYear() === new Date().getFullYear();
		return date
			.toLocaleDateString('en', {
				day: 'numeric',
				month: 'short',
				year: sameYear ? undefined : 'numeric'
			})
			.replaceAll(' ', '\u00a0');
	}, iso);

/** Revokes the link from the open sheet, behind its confirmation. */
async function revokeIn(page: Page, sheet: Locator) {
	await sheet.getByRole('button', { name: 'Revoke' }).click();
	await page
		.getByRole('dialog', { name: 'Revoke public link?' })
		.getByRole('button', { name: 'Revoke' })
		.click();
}

test('the Link tab unfolds the audience picked, the lifetime with it', async ({ page, owner }) => {
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Picked ${uniqueToken()}` });
	try {
		await setPublicShares(owner, true, 7, null);
		await page.setViewportSize({ width: 360, height: 900 });
		await page.goto(`/recipes/${recipe.slug}`);

		const sheet = await openLinkTab(page);
		await expect(sheet.getByRole('radio', { name: 'Just for us' })).toBeChecked();
		// The just-for-us row unfolds its own detail: who opens it, and the way
		// to the people; picking the public row folds it away.
		const usDetail = sheet.getByText('Opens for anyone with an account here. Never expires.');
		await expect(usDetail).toBeVisible();
		await expect(sheet.getByRole('link', { name: 'People' })).toHaveAttribute(
			'href',
			'/settings/users'
		);
		await sheet.getByRole('radio', { name: 'For everyone with the link' }).click();
		await expect(usDetail).toHaveCount(0);
		// The arrow keys keep to the audience: the lifetime bar inside the
		// public row has radios of its own, which they once stepped into.
		await page.keyboard.press('ArrowDown');
		await expect(sheet.getByRole('radio', { name: 'Just for us' })).toBeFocused();
		await sheet.getByRole('radio', { name: 'For everyone with the link' }).click();
		// The instance's default lifetime (7 days) comes preselected.
		await expect(
			sheet.getByRole('radiogroup', { name: 'Lifetime' }).getByRole('radio', { name: '7 days' })
		).toBeChecked();
	} finally {
		await setPublicShares(owner, false);
	}
});

test('a member creates a public link, then hands it on', async ({ page, owner }) => {
	await recordShares(page);
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Handed ${uniqueToken()}` });
	try {
		await setPublicShares(owner, true);
		// The phone's sheet, where "Share link" hands the link to the share sheet.
		await page.setViewportSize({ width: 360, height: 900 });
		await page.goto(`/recipes/${recipe.slug}`);
		const sheet = await openLinkTab(page);
		let reads = 0;
		page.on('request', (request) => {
			if (request.url().includes('/api/v1/recipes/by-slug/')) reads++;
		});
		await sheet.getByRole('radio', { name: 'For everyone with the link' }).click();

		// Creating is its own tap and hands nothing on yet.
		await sheet.getByRole('button', { name: 'Create public link' }).click();
		const shareLink = sheet.getByRole('button', { name: 'Share link', exact: true });
		await expect(shareLink).toBeEnabled();
		// Focus stays on the primary, which now hands the link on.
		await expect(shareLink).toBeFocused();
		expect(await sharedUrls(page)).toEqual([]);
		await shareLink.click();
		await expect.poll(() => sharedUrls(page)).toEqual([expect.stringMatching(/\/s\/[^/]+$/)]);
		// The reader's own active link says the recipe is public: nothing to ask.
		// Counted before the sheet closes: the pointer may then rest on a link to
		// this recipe, which the app loads ahead.
		expect(reads).toBe(0);

		await page.keyboard.press('Escape');
		await expect(sheet).toBeHidden();
		await expect(page.getByRole('button', { name: 'Shared publicly', exact: true })).toBeVisible();
	} finally {
		await setPublicShares(owner, false);
	}
});

test('focus stays on the dialog’s primary as the link is created', async ({ page, owner }) => {
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Focused ${uniqueToken()}` });
	try {
		await setPublicShares(owner, true);
		await page.goto(`/recipes/${recipe.slug}`);
		const dialog = await openLinkTab(page);
		await dialog.getByRole('radio', { name: 'For everyone with the link' }).click();
		await dialog.getByRole('button', { name: 'Create public link' }).click();
		await expect(dialog.getByRole('button', { name: 'Copy link', exact: true })).toBeFocused();
	} finally {
		await setPublicShares(owner, false);
	}
});

test('a new lifetime restarts the link at the same address', async ({ page, owner }) => {
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Longer ${uniqueToken()}` });
	try {
		await setPublicShares(owner, true);
		const share = await createPublicShare(page, recipe.id, 7);
		// Tall enough that the preview keeps its chip.
		await page.setViewportSize({ width: 360, height: 900 });
		await page.goto(`/recipes/${recipe.slug}`);
		await page.getByRole('button', { name: 'Shared publicly', exact: true }).click();
		const sheet = page.getByRole('dialog', { name: 'Pass on recipe' });

		const patched = page.waitForResponse(
			(response) =>
				response.request().method() === 'PATCH' && response.url().includes('/api/v1/shares/')
		);
		await sheet.getByRole('button', { name: '30 days' }).click();
		const retimed = (await (await patched).json()) as PublicShare;
		expect(retimed.path).toBe(share.path);
		await expect(sheet.getByRole('button', { name: '30 days' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		const until = await shortDate(page, retimed.expiresAt!);
		await expect(sheet.getByText(`Public until ${until}`)).toBeVisible();
		await expect(sheet.getByText(`Opens without an account, until ${until}`)).toBeVisible();
	} finally {
		await setPublicShares(owner, false);
	}
});

test('a member revokes a public link', async ({ page, owner }) => {
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Taken ${uniqueToken()}` });
	try {
		await setPublicShares(owner, true);
		const share = await createPublicShare(page, recipe.id);
		await page.setViewportSize({ width: 360, height: 900 });
		await page.goto(`/recipes/${recipe.slug}`);
		await page.getByRole('button', { name: 'Shared publicly', exact: true }).click();
		const sheet = page.getByRole('dialog', { name: 'Pass on recipe' });
		await expect(sheet.getByRole('radio', { name: 'For everyone with the link' })).toBeChecked();
		await expect(sheet.getByRole('link', { name: 'Shared links' })).toHaveAttribute(
			'href',
			'/settings/shares'
		);
		await revokeIn(page, sheet);
		await expect(page.getByText('Public link revoked', { exact: true })).toBeVisible();
		await expect(sheet.getByRole('radio', { name: 'Just for us' })).toBeChecked();
		// The Revoke button is gone: focus lands on the choice that is left.
		await expect(sheet.getByRole('radio', { name: 'Just for us' })).toBeFocused();
		await expect(sheet.getByText('Accessible after signing in')).toBeVisible();

		await page.keyboard.press('Escape');
		await expect(page.getByRole('button', { name: 'Shared publicly', exact: true })).toHaveCount(0);
		await expect(page.getByText(/^Shared publicly by you until/)).toHaveCount(0);

		await page.goto(share.path);
		await page.getByText('Whoever shared it can send you a new one.', { exact: true }).waitFor();
		// The tab says what the page says, not just the app's name.
		await expect(page).toHaveTitle('This link has expired · Rezepte');
	} finally {
		await setPublicShares(owner, false);
	}
});

test('the marker and the colophon open the Link tab', async ({ page, owner }) => {
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Marker ${uniqueToken()}` });

	try {
		await setPublicShares(owner, true);
		await createPublicShare(page, recipe.id, 30);
		await page.goto(`/recipes/${recipe.slug}`);

		// The menu has no public-link item of its own any more.
		await openRecipeMenu(page);
		await expect(page.getByRole('menuitem', { name: /publicly|Public link/ })).toHaveCount(0);
		await page.keyboard.press('Escape');

		const sheet = page.getByRole('dialog', { name: 'Pass on recipe' });
		await page.getByRole('button', { name: 'Shared publicly', exact: true }).click();
		await expect(sheet.getByRole('radio', { name: 'Link', exact: true })).toBeChecked();
		await expect(sheet.getByRole('radio', { name: 'For everyone with the link' })).toBeChecked();
		await page.keyboard.press('Escape');
		await expect(sheet).toBeHidden();

		await page.locator('footer').getByRole('button', { name: 'Manage link' }).click();
		await expect(sheet.getByRole('radio', { name: 'Link', exact: true })).toBeChecked();
		await page.keyboard.press('Escape');
		await expect(sheet).toBeHidden();

		// "Pass on" opens on the tab this device picked last, which is none yet.
		await page.getByRole('button', { name: 'Pass on', exact: true }).click();
		await expect(sheet.getByRole('radio', { name: 'Image', exact: true })).toBeChecked();
	} finally {
		await setPublicShares(owner, false);
	}
});

test('another member sees that the recipe is shared publicly, without a way to the link', async ({
	page,
	browser,
	owner
}) => {
	const title = `Seen by all ${uniqueToken()}`;
	const recipe = await createRecipe(page, { ...loadFixture(0), title });
	const memberContext = await browser.newContext({ storageState: SIGNED_OUT });
	try {
		await setPublicShares(owner, true);
		const share = await createPublicShare(page, recipe.id);
		const member = await memberContext.newPage();
		await signIn(member, (await createUser(owner)).username);
		await member.goto(`/recipes/${recipe.slug}`);
		await member.getByText('Shared publicly', { exact: true }).waitFor();
		await expect(member.getByRole('button', { name: 'Shared publicly' })).toHaveCount(0);
		await expect(member.getByRole('button', { name: 'Manage link' })).toHaveCount(0);
		const answer = await member.request.get(`/api/v1/recipes/${recipe.id}`);
		expect(await answer.text()).not.toContain(share.path.replace('/s/', ''));
		// Their own list of links stays their own.
		await member.goto('/settings/shares');
		await member.getByRole('heading', { name: 'Shared links' }).first().waitFor();
		await expect(member.getByText(title)).toHaveCount(0);
	} finally {
		await memberContext.close();
		await setPublicShares(owner, false);
	}
});

// Revoking takes it from the sharer's own page at once, but a second member's
// link keeps the recipe public, now as a bare fact for them too.
test('a recipe stays public through another member’s link', async ({ page, browser, owner }) => {
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Twice ${uniqueToken()}` });
	const memberContext = await browser.newContext({ storageState: SIGNED_OUT });
	try {
		await setPublicShares(owner, true);
		await createPublicShare(page, recipe.id);
		const member = await memberContext.newPage();
		await signIn(member, (await createUser(owner)).username);
		await createPublicShare(member, recipe.id);
		await page.goto(`/recipes/${recipe.slug}`);
		await page.getByRole('button', { name: 'Shared publicly', exact: true }).click();
		const sheet = page.getByRole('dialog', { name: 'Pass on recipe' });
		await revokeIn(page, sheet);
		await page.keyboard.press('Escape');
		await expect(page.getByRole('button', { name: 'Shared publicly', exact: true })).toHaveCount(0);
		await expect(page.getByText('Shared publicly', { exact: true })).toBeVisible();
	} finally {
		await memberContext.close();
		await setPublicShares(owner, false);
	}
});

// The sheet is opened while sharing is allowed and the refusal happens
// behind its back, the way a second tab or another admin would cause it.
async function refuse(on: Page, slug: string, change: () => Promise<unknown>, toast: string) {
	await on.goto(`/recipes/${slug}`);
	const sheet = await openLinkTab(on);
	await sheet.getByRole('radio', { name: 'For everyone with the link' }).click();
	await change();
	await sheet.getByRole('button', { name: 'Create public link' }).click();
	await expect(on.getByText(toast)).toBeVisible();
}

test('a refused link says that sharing is off', async ({ page, owner }) => {
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Off ${uniqueToken()}` });
	try {
		await setPublicShares(owner, true);
		await refuse(
			page,
			recipe.slug,
			() => setPublicShares(owner, false),
			'Public sharing is off for everyone.'
		);
	} finally {
		await setPublicShares(owner, false);
	}
});

test('a refused link says that the right is withdrawn', async ({ page, browser, owner }) => {
	const token = uniqueToken();
	const username = `refused${token}`;
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Refused ${token}` });
	const member = await createUser(owner, { username });
	const memberContext = await browser.newContext({ storageState: SIGNED_OUT });
	try {
		await setPublicShares(owner, true);
		const memberPage = await memberContext.newPage();
		await holdToasts(memberPage);
		await signIn(memberPage, username);
		await refuse(
			memberPage,
			recipe.slug,
			() => setCanSharePublicly(owner, member.id, false),
			'You may not share recipes publicly.'
		);
	} finally {
		await memberContext.close();
		await setCanSharePublicly(owner, member.id, true);
		await setPublicShares(owner, false);
	}
});

test('a member without the right is offered the just-for-us link only', async ({
	page,
	browser,
	owner
}) => {
	const token = uniqueToken();
	const username = `withdrawn${token}`;
	const member = await createUser(owner, { username });
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Withdrawn ${token}` });

	try {
		await setPublicShares(owner, true);
		await setCanSharePublicly(owner, member.id, false);

		const memberContext = await browser.newContext({ storageState: SIGNED_OUT });
		try {
			const memberPage = await memberContext.newPage();
			await signIn(memberPage, username);
			await memberPage.goto(`/recipes/${recipe.slug}`);
			const sheet = await openLinkTab(memberPage);
			await expect(
				sheet.getByText('Opens for anyone with an account here. Never expires.')
			).toBeVisible();
			await expect(sheet.getByRole('radio', { name: /For everyone/ })).toHaveCount(0);
			// Sharing is on for everyone: nothing says it is off.
			await expect(sheet.getByRole('link', { name: 'Public: off' })).toHaveCount(0);
		} finally {
			await memberContext.close();
		}
	} finally {
		await setCanSharePublicly(owner, member.id, true);
		await setPublicShares(owner, false);
	}
});

// A member learns nothing of a switch only the owner can flip.
test('with public sharing off a member reads nothing of the switch', async ({
	page,
	browser,
	owner
}) => {
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Quiet ${uniqueToken()}` });
	await setPublicShares(owner, false);
	const quiet = `quiet${uniqueToken()}`;
	await createUser(owner, { username: quiet });
	const memberContext = await browser.newContext({ storageState: SIGNED_OUT });
	try {
		const memberPage = await memberContext.newPage();
		await signIn(memberPage, quiet);
		await memberPage.goto(`/recipes/${recipe.slug}`);
		const memberSheet = await openLinkTab(memberPage);
		await expect(
			memberSheet.getByText('Opens for anyone with an account here. Never expires.')
		).toBeVisible();
		await expect(memberSheet.getByRole('link', { name: 'Public: off' })).toHaveCount(0);
	} finally {
		await memberContext.close();
	}
});

test('a limited link starts again from the lifetime picked', async ({ page, owner }) => {
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Limited ${uniqueToken()}` });

	try {
		await setPublicShares(owner, true);
		await createPublicShare(page, recipe.id, 7);
		// A link is limited once the owner's maximum has run out since its
		// start, days from now: the page is told so instead.
		await page.route('**/api/v1/shares/by-recipe/*', async (route) => {
			const response = await route.fetch();
			const { share } = (await response.json()) as { share: PublicShare };
			await route.fulfill({ response, json: { share: { ...share, status: 'limited' } } });
		});
		await page.goto(`/recipes/${recipe.slug}`);

		await page.getByRole('button', { name: 'Shared publicly', exact: true }).click();
		const sheet = page.getByRole('dialog', { name: 'Pass on recipe' });
		await expect(sheet.getByRole('radio', { name: 'Just for us' })).toBeChecked();
		await sheet.getByRole('radio', { name: 'For everyone with the link' }).click();
		await expect(sheet.getByText('Your public link is limited by the maximum')).toBeVisible();
		await expect(sheet.getByText('Pick a lifetime to start it again.')).toBeVisible();
		const copy = sheet.getByRole('button', { name: 'Copy link', exact: true });
		await expect(copy).toBeDisabled();
		await expect(sheet.getByRole('group', { name: 'Lifetime' })).not.toHaveAttribute(
			'aria-disabled',
			'true'
		);

		await sheet.getByRole('button', { name: '30 days' }).click();
		await expect(copy).toBeEnabled();
		await expect(sheet.getByText(/^Opens without an account, until /)).toBeVisible();
	} finally {
		await setPublicShares(owner, false);
	}
});

/** The sheet of a 7-day link, asked for 30 days, which the service answers with `refusal`. */
async function refusedRetime(page: Page, refusal: { status: number; reason?: string } & Refusal) {
	const { status, reason, ...error } = refusal;
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Retime ${uniqueToken()}` });
	await createPublicShare(page, recipe.id, 7);
	await page.route('**/api/v1/shares/*', (route) =>
		route.request().method() === 'PATCH'
			? route.fulfill({ status, json: { title: 'Refused', status, reason, errors: [error] } })
			: route.fallback()
	);
	await page.goto(`/recipes/${recipe.slug}`);
	await page.getByRole('button', { name: 'Shared publicly', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Pass on recipe' });
	const everyone = sheet.getByRole('radio', { name: 'For everyone with the link' });
	await expect(everyone).toBeChecked();
	await sheet.getByRole('button', { name: '30 days' }).click();
	return { sheet, everyone };
}

test('a re-time above a maximum lowered meanwhile keeps the link', async ({ page, owner }) => {
	try {
		await setPublicShares(owner, true);
		const { sheet, everyone } = await refusedRetime(page, {
			status: 422,
			location: 'body.days',
			code: 'above_max',
			limit: 30
		});
		await expect(
			page.getByText(
				'Links may no longer live that long. Reload the page and pick a shorter lifetime.',
				{ exact: true }
			)
		).toBeVisible();
		await expect(everyone).toBeChecked();
		await expect(sheet.getByRole('button', { name: '7 days' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
	} finally {
		await setPublicShares(owner, false);
	}
});

test('a re-time of a link revoked meanwhile lets go of it', async ({ page, owner }) => {
	try {
		await setPublicShares(owner, true);
		const { sheet } = await refusedRetime(page, { status: 404, location: '', code: 'not_found' });
		await expect(
			page.getByText('The lifetime could not be changed.', { exact: true })
		).toBeVisible();
		await expect(sheet.getByRole('radio', { name: 'Just for us' })).toBeChecked();
		await expect(sheet.getByRole('radio', { name: 'Just for us' })).toBeFocused();
		await expect(sheet.getByText('Opens without an account', { exact: true })).toBeVisible();
	} finally {
		await setPublicShares(owner, false);
	}
});

test('a re-time without the right any more pauses the link', async ({ page, owner }) => {
	try {
		await setPublicShares(owner, true);
		const { sheet, everyone } = await refusedRetime(page, {
			status: 403,
			reason: 'not-allowed',
			location: '',
			code: 'sharing_not_allowed'
		});
		await expect(
			page.getByText('You may not share recipes publicly.', { exact: true })
		).toBeVisible();
		await expect(everyone).toBeChecked();
		await expect(sheet.getByText('Your public link is paused')).toBeVisible();
		await expect(sheet.getByRole('button', { name: 'Copy link', exact: true })).toBeDisabled();
		await expect(sheet.getByRole('group', { name: 'Lifetime' })).toHaveAttribute(
			'aria-disabled',
			'true'
		);
	} finally {
		await setPublicShares(owner, false);
	}
});

test('revoking a link that is already gone lets go of it', async ({ page, owner }) => {
	await recordShares(page);
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `Gone ${uniqueToken()}` });

	try {
		await setPublicShares(owner, true);
		await createPublicShare(page, recipe.id, 7);
		// Revoked meanwhile, in another tab: the service no longer knows it.
		await page.route('**/api/v1/shares/*', (route) =>
			route.request().method() === 'DELETE'
				? route.fulfill({
						status: 404,
						json: {
							title: 'Not Found',
							status: 404,
							errors: [{ location: '', code: 'not_found' }] satisfies Refusal[]
						}
					})
				: route.fallback()
		);
		await page.setViewportSize({ width: 360, height: 900 });
		await page.goto(`/recipes/${recipe.slug}`);

		await page.getByRole('button', { name: 'Shared publicly', exact: true }).click();
		const sheet = page.getByRole('dialog', { name: 'Pass on recipe' });
		await expect(sheet.getByRole('radio', { name: 'For everyone with the link' })).toBeChecked();
		await revokeIn(page, sheet);

		await expect(page.getByText('Public link revoked', { exact: true })).toBeVisible();
		await expect(sheet.getByRole('radio', { name: 'Just for us' })).toBeChecked();
		await expect(sheet.getByText('Opens without an account', { exact: true })).toBeVisible();
		// Nothing in the sheet shows or hands out the dead address any more.
		await expect(sheet.getByText(/\/s\//)).toHaveCount(0);
		await sheet.getByRole('button', { name: 'Share link', exact: true }).click();
		await expect.poll(() => sharedUrls(page)).toHaveLength(1);
		const [url] = await sharedUrls(page);
		expect(url).toContain(`/recipes/${recipe.slug}`);
		expect(url).not.toContain('/s/');
	} finally {
		await setPublicShares(owner, false);
	}
});

// The preview gives way on small phones: the buttons stay on screen, the
// sheet itself never scrolls, and the region above the buttons steps its
// preview down until it fits, shrinking the ticket rather than dropping it.
test('the sheet fits small screens', async ({ page, owner }) => {
	await recordShares(page);
	const recipe = await createRecipe(page, { ...loadFixture(0), title: 'Fit check' });
	await uploadImage(page, recipe.id, tinyPng([60, 140, 70], 320, 240));

	try {
		await setPublicShares(owner, true);
		await createPublicShare(page, recipe.id, null);
		await page.setViewportSize({ width: 360, height: 780 });
		await page.goto(`/recipes/${recipe.slug}`);
		let last = -1;
		for (const viewport of [
			{ width: 360, height: 780 },
			{ width: 360, height: 640 },
			{ width: 320, height: 568 },
			// 150 % zoom on a 360px phone.
			{ width: 240, height: 520 }
		]) {
			await page.setViewportSize(viewport);
			await page.getByRole('button', { name: 'Shared publicly', exact: true }).click();
			const sheet = page.getByRole('dialog', { name: 'Pass on recipe' });
			const shareLink = sheet.getByRole('button', { name: 'Share link', exact: true });
			await expect(shareLink).toBeVisible();
			const region = sheet.locator('[data-fit]');
			// The ticket shrinks at the last step but never goes, nor runs past
			// the sheet's sides.
			const ticket = sheet.locator('[data-ticket]');
			await expect(ticket).toBeVisible();
			const within = async () => {
				const box = await ticket.boundingBox();
				return !!box && box.x >= 0 && box.x + box.width <= viewport.width;
			};
			// The hidden ticket's recipe and address stay for screen readers.
			await expect(region.locator('p.sr-only', { hasText: 'Fit check' })).toHaveCount(1);
			// The fit runs a frame or two after the sheet is up and moves every
			// box: measured together until they hold.
			let step = 0;
			await expect
				.poll(async () => {
					const box = await shareLink.boundingBox();
					step = Number((await region.getAttribute('data-fit')) || 0);
					return {
						buttonOnScreen:
							!!box &&
							box.y >= 0 &&
							box.y + box.height <= viewport.height &&
							box.x + box.width <= viewport.width,
						scrolls: await sheet.evaluate((dialog) => dialog.scrollHeight - dialog.clientHeight),
						ticketInside: await within(),
						// Nothing clipped under the buttons - unless the ticket is down to
						// its smallest, where the region scrolls as the last resort
						// (320x568 in English, whose public row wraps to three lines).
						clear: await region.evaluate((r) => {
							const ticket = r.querySelector<HTMLElement>('[data-ticket]');
							const zoom = Number(ticket?.style.zoom || 1);
							return r.scrollHeight - r.clientHeight <= 1 || zoom <= 0.6;
						}),
						// Smaller screens take the same step or a later one. The roomiest
						// keeps its photo: a fit that over-steps fails here.
						stepFits: step >= last && (last >= 0 || step < 3)
					};
				})
				.toEqual({
					buttonOnScreen: true,
					scrolls: 0,
					ticketInside: true,
					clear: true,
					stepFits: true
				});
			last = step;
			// The just-for-us link shows the public one's ticket, within the sheet too.
			await sheet.getByRole('radio', { name: 'Just for us' }).click();
			await expect(sheet.getByRole('radio', { name: 'Just for us' })).toBeChecked();
			await expect.poll(within).toBe(true);
			await page.keyboard.press('Escape');
			await expect(sheet).toBeHidden();
		}
		// The smallest needs a step: the fit logic ran.
		expect(last).toBeGreaterThan(0);
	} finally {
		await setPublicShares(owner, false);
	}
});

test('shared links lists and revokes', async ({ page, owner }) => {
	const token = uniqueToken();
	const title = `Shared list ${token}`;
	const recipe = await createRecipe(page, { ...loadFixture(0), title });

	try {
		await setPublicShares(owner, true);

		await createPublicShare(page, recipe.id);

		await page.goto('/settings/shares');
		const list = page.getByRole('list', { name: 'Shared links', exact: true });
		const row = list.getByRole('listitem').filter({ hasText: title });
		await row.waitFor();
		// An active link carries no stamp; only a paused or limited one does.
		await expect(row).toContainText('Active');
		// The card's edge is neutral, not its creator's color.
		await expect
			.poll(() =>
				row.evaluate((el) => {
					const cs = getComputedStyle(el);
					return cs.borderLeftColor === cs.borderTopColor;
				})
			)
			.toBe(true);
		await expect(row.getByRole('button', { name: 'Copy link' })).toBeVisible();

		await row.getByRole('button', { name: 'Revoke' }).click();
		await page
			.getByRole('dialog', { name: 'Revoke public link?' })
			.getByRole('button', { name: 'Revoke' })
			.click();

		await expect(list.getByRole('listitem')).toHaveCount(0);
		await expect(page.getByText('No public links yet.', { exact: true })).toBeVisible();
	} finally {
		await setPublicShares(owner, false);
	}
});

test.describe('as an admin', () => {
	test.use({ account: 'admin' });

	test("an admin narrows everyone's links to one person", async ({ page, browser, owner }) => {
		const token = uniqueToken();
		const username = `narrow${token}`;
		const theirs = `Theirs ${token}`;
		const mine = `Mine ${token}`;
		const theirRecipe = await createRecipe(page, { ...loadFixture(0), title: theirs });
		const myRecipe = await createRecipe(page, { ...loadFixture(1), title: mine });
		const member = await createUser(owner, { username });

		try {
			await setPublicShares(owner, true);
			await createPublicShare(page, myRecipe.id);

			const memberContext = await browser.newContext({ storageState: SIGNED_OUT });
			try {
				const memberPage = await memberContext.newPage();
				await signIn(memberPage, username);
				await createPublicShare(memberPage, theirRecipe.id);
			} finally {
				await memberContext.close();
			}

			await page.goto('/settings/shares');
			// The person filter belongs to the everyone view alone; looked for once
			// the own list stands.
			await page
				.getByRole('list', { name: 'Shared links', exact: true })
				.getByRole('listitem')
				.filter({ hasText: mine })
				.waitFor();
			await expect(page.getByRole('heading', { name: 'Created by', exact: true })).toHaveCount(0);
			await page.getByRole('switch', { name: 'Everyone’s links' }).click();
			await expect(page).toHaveURL('/settings/shares?all=1');

			const list = page.getByRole('list', { name: 'Shared links', exact: true });
			await expect(list.getByRole('listitem').filter({ hasText: mine })).toBeVisible();
			await expect(list.getByRole('listitem').filter({ hasText: theirs })).toBeVisible();

			await page.getByRole('button', { name: new RegExp(`^${username}`) }).click();
			await expect(page).toHaveURL(`/settings/shares?all=1&user=${member.id}`);
			await expect(list.getByRole('listitem').filter({ hasText: theirs })).toBeVisible();
			await expect(list.getByRole('listitem').filter({ hasText: mine })).toHaveCount(0);

			// Both filters live in the URL, so a reload keeps them.
			await page.reload();
			await page.getByRole('switch', { name: 'Everyone’s links' }).waitFor();
			await expect(page.getByRole('switch', { name: 'Everyone’s links' })).toBeChecked();
			await expect(list.getByRole('listitem').filter({ hasText: theirs })).toBeVisible();
			await expect(list.getByRole('listitem').filter({ hasText: mine })).toHaveCount(0);

			// A second click on the chosen person shows everyone again.
			await page.getByRole('button', { name: new RegExp(`^${username}`) }).click();
			await expect(page).toHaveURL('/settings/shares?all=1');
			await expect(list.getByRole('listitem').filter({ hasText: mine })).toBeVisible();

			await page.getByRole('switch', { name: 'Everyone’s links' }).click();
			await expect(page).toHaveURL('/settings/shares');
			await expect(list.getByRole('listitem').filter({ hasText: theirs })).toHaveCount(0);
		} finally {
			await setPublicShares(owner, false);
		}
	});

	test('an admin revokes all links, everyone’s included', async ({ page, browser, owner }) => {
		const token = uniqueToken();
		const username = `revoked${token}`;
		const theirs = `Theirs ${token}`;
		const mine = `Mine ${token}`;
		const theirRecipe = await createRecipe(page, { ...loadFixture(0), title: theirs });
		const myRecipe = await createRecipe(page, { ...loadFixture(1), title: mine });
		await createUser(owner, { username });
		const memberContext = await browser.newContext({ storageState: SIGNED_OUT });
		try {
			await setPublicShares(owner, true);
			await createPublicShare(page, myRecipe.id);
			const memberPage = await memberContext.newPage();
			await signIn(memberPage, username);
			const theirShare = await createPublicShare(memberPage, theirRecipe.id);

			await page.goto('/settings/shares?all=1');
			const list = page.getByRole('list', { name: 'Shared links', exact: true });
			const row = list.getByRole('listitem').filter({ hasText: theirs });
			await row.waitFor();
			await expect(row).toContainText(username);
			await expect(list.getByRole('listitem').filter({ hasText: mine })).toBeVisible();

			await page.getByRole('button', { name: 'Revoke all', exact: true }).click();
			await page
				.getByRole('dialog', { name: 'Revoke every public link?' })
				.getByRole('button', { name: 'Revoke all' })
				.click();
			await expect(row).toHaveCount(0);
			await expect(list.getByRole('listitem').filter({ hasText: mine })).toHaveCount(0);

			await page.goto(theirShare.path);
			await page.getByText('Whoever shared it can send you a new one.', { exact: true }).waitFor();
		} finally {
			await memberContext.close();
			await setPublicShares(owner, false);
		}
	});

	test("withdrawing sharing pauses a member's links", async ({ page, browser, owner }) => {
		const token = uniqueToken();
		const username = `withdrawpause${token}`;
		const title = `Withdraw pause ${token}`;
		const recipe = await createRecipe(page, { ...loadFixture(0), title });
		const member = await createUser(owner, { username });

		try {
			await setPublicShares(owner, true);

			const memberContext = await browser.newContext({ storageState: SIGNED_OUT });
			let share: PublicShare;
			try {
				const memberPage = await memberContext.newPage();
				await signIn(memberPage, username);
				share = await createPublicShare(memberPage, recipe.id);
			} finally {
				await memberContext.close();
			}
			const shareToken = share.path.replace('/s/', '');

			await page.goto(`/s/${shareToken}`);
			await page.getByRole('heading', { level: 1, name: title }).waitFor();

			await page.goto('/settings/users');
			await openFromPeopleList(
				page
					.getByRole('list', { name: 'Members', exact: true })
					.getByRole('listitem')
					.filter({ hasText: username })
			);
			const may = page.getByRole('switch', { name: 'May share publicly' });
			await expect(may).toBeChecked();
			await may.click();
			await expect(page.getByText(`${username} can no longer share publicly`)).toBeVisible();
			await expect(may).not.toBeChecked();

			await page.goto('/settings/shares');
			await page.getByRole('switch', { name: 'Everyone’s links' }).click();
			const shareRow = page
				.getByRole('list', { name: 'Shared links', exact: true })
				.getByRole('listitem')
				.filter({ hasText: title });
			await expect(shareRow.getByText('This person may no longer share publicly.')).toBeVisible();

			await page.goto(`/s/${shareToken}`);
			await page.getByText('Whoever shared it can send you a new one.', { exact: true }).waitFor();

			await page.goto(`/settings/users/${username}`);
			await page.getByRole('switch', { name: 'May share publicly' }).click();
			await expect(page.getByText(`${username} can now share publicly`)).toBeVisible();

			await page.goto(`/s/${shareToken}`);
			await page.getByRole('heading', { level: 1, name: title }).waitFor();
		} finally {
			await setCanSharePublicly(owner, member.id, true);
			await setPublicShares(owner, false);
		}
	});
});

test('a paused link opens on the just-for-us link and cannot be shared', async ({
	page,
	browser,
	owner
}) => {
	const token = uniqueToken();
	const username = `withdrawn${token}`;
	const title = `Withdrawn ${token}`;
	const recipe = await createRecipe(page, { ...loadFixture(0), title });
	const member = await createUser(owner, { username });

	try {
		await setPublicShares(owner, true);
		const memberContext = await browser.newContext({ storageState: SIGNED_OUT });
		try {
			const memberPage = await memberContext.newPage();
			await signIn(memberPage, username);
			await createPublicShare(memberPage, recipe.id);

			await setCanSharePublicly(owner, member.id, false);

			// The recipe page keeps the marker and says in the colophon why the
			// link does not open.
			await memberPage.goto(`/recipes/${recipe.slug}`);
			await memberPage.getByRole('button', { name: 'Shared publicly', exact: true }).waitFor();
			await expect(
				memberPage.locator('footer').filter({ hasText: 'Your public link is paused' })
			).toBeVisible();

			// The sheet opens on the just-for-us link; the public row says why and
			// keeps Revoke and Shared links, while nothing hands the link on.
			await memberPage.getByRole('button', { name: 'Shared publicly', exact: true }).click();
			const sheet = memberPage.getByRole('dialog', { name: 'Pass on recipe' });
			await expect(sheet.getByRole('radio', { name: 'Just for us' })).toBeChecked();
			await sheet.getByRole('radio', { name: 'For everyone with the link' }).click();
			await expect(sheet.getByText('Your public link is paused')).toBeVisible();
			await expect(sheet.getByRole('group', { name: 'Lifetime' })).toHaveAttribute(
				'aria-disabled',
				'true'
			);
			await expect(sheet.getByRole('button', { name: 'Copy link', exact: true })).toBeDisabled();
			await expect(sheet.getByRole('button', { name: 'Revoke' })).toBeVisible();
			await expect(sheet.getByRole('link', { name: 'Shared links' })).toBeVisible();
			await memberPage.keyboard.press('Escape');

			// Shared links says it too, above the list.
			await memberPage.goto('/settings/shares');
			await memberPage
				.getByRole('status')
				.filter({ hasText: 'You may not create public links at the moment' })
				.waitFor();
			await expect(
				memberPage
					.getByRole('list', { name: 'Shared links', exact: true })
					.getByRole('listitem')
					.filter({ hasText: title })
					.getByText('This person may no longer share publicly.')
			).toBeVisible();
		} finally {
			await memberContext.close();
		}
	} finally {
		await setCanSharePublicly(owner, member.id, true);
		await setPublicShares(owner, false);
	}
});

// A recipe with only a title, on its public page: the drawn cover and a
// neutral line per card, nothing to click, no star, no Tasty. The members'
// view of the same recipe is in sparse-recipe.test.ts.
test('a title-only recipe on a public link', async ({ page, browser, owner }) => {
	const recipe = await createRecipe(page, {
		...loadFixture(0),
		title: `Shared bare ${uniqueToken()}`,
		ingredientGroups: [{ name: null, ingredients: [] }],
		steps: []
	});
	try {
		await setPublicShares(owner, true);
		const share = await createPublicShare(page, recipe.id);
		const context = await browser.newContext({ storageState: SIGNED_OUT });
		try {
			const stranger = await context.newPage();
			await stranger.goto(share.path);
			await stranger.getByRole('heading', { level: 1 }).waitFor();
			await expect(stranger.getByRole('heading', { level: 1 })).toHaveText(recipe.title);
			await expect(stranger.locator('[data-cover]:visible')).toBeVisible();
			const basket = stranger.locator('main [data-empty-list="basket"]');
			const note = stranger.locator('main [data-empty-list="note"]');
			await expect(basket.getByText('The ingredients haven’t been added yet.')).toBeVisible();
			await expect(note.getByText('The method hasn’t been written down yet.')).toBeVisible();
			await expect(stranger.locator('main [data-empty-list] a')).toHaveCount(0);
			await expect(stranger.getByRole('link', { name: 'Add a photo' })).toHaveCount(0);
			await expect(stranger.getByRole('button', { name: 'Favorite' })).toHaveCount(0);
			await expect(stranger.locator('main [data-byline-tasty]')).toHaveCount(0);
			await expect(stranger.getByRole('link', { name: /cook mode/i })).toHaveCount(0);
			// The sharer's ribbon stays off until the owner turns it on.
			await expect(stranger.getByText(/^Shared by /)).toHaveCount(0);
		} finally {
			await context.close();
		}
	} finally {
		await setPublicShares(owner, false);
	}
});

test('a public link shows the linked recipes folded in, with their photos', async ({
	page,
	browser,
	owner
}) => {
	const token = uniqueToken();
	const spice = await create(page, { title: `Spice mix ${token}` });
	const plain = await createDough(page, token);
	const image = await photographDough(page, plain, [
		line('Spices', 1, { linkedRecipeId: spice.id, linkedAs: 'recipes' })
	]);
	const tart = await createTart(page, token, plain);
	const stranger = await browser.newContext({ storageState: SIGNED_OUT });
	try {
		await setPublicShares(owner, true);
		const share = await createPublicShare(page, tart.id);
		const reader = await stranger.newPage();
		const refused: string[] = [];
		reader.on('response', (response) => {
			const path = new URL(response.url()).pathname;
			if (path.startsWith('/images/') || response.status() >= 400) refused.push(path);
		});
		await reader.goto(share.path);

		await reader.locator('[data-includes]').waitFor();
		await expect(reader.locator('[data-includes]')).toHaveText(
			new RegExp(`Includes the recipe\\s+${plain.title}`)
		);
		const dough = lineOf(reader, plain.title);
		await expect(dough).toHaveAttribute('aria-expanded', 'false');
		await dough.click();
		await expect(reader.getByRole('checkbox', { name: 'Yeast', exact: true })).toBeVisible();
		await expect(reader.getByText('1 of 3 servings').first()).toBeVisible();
		// What the dough links keeps its amount's word, and nothing leads into the app.
		await expect(reader.getByRole('checkbox', { name: 'Spices' })).toBeVisible();
		await expect(reader.getByText(/^×\s+Spices$/)).toBeVisible();
		await expect(reader.getByText('Recipe deleted')).toHaveCount(0);
		await stepsOf(reader, plain.title).click();
		await expect(reader.getByText('Let it rise.')).toBeVisible();
		await expect(reader.getByText('Open recipe')).toHaveCount(0);
		await expect(reader.locator('a[href*="/recipes/"]')).toHaveCount(0);

		// The dough's photo comes by the link's own address, small and large.
		await reader.getByRole('button', { name: /^Show photo: Knead/ }).click();
		await reader.getByRole('button', { name: 'View large' }).click();
		const photo = reader
			.getByRole('dialog', { name: plain.title })
			.locator(`img[src*="${image.id}"]`)
			.first();
		await expect(photo).toBeVisible();
		await expect
			.poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
			.toBe(true);
		await expect(photo).toHaveAttribute('src', /^\/public-images\//);
		expect(refused).toEqual([]);

		// The dough deleted: a stranger reads the line and not that it is gone.
		await page.request.delete(`/api/v1/recipes/${plain.id}`);
		await reader.goto(share.path);
		await reader.getByText(new RegExp(`serving\\s+${plain.title}`)).waitFor();
		await expect(reader.getByText('Recipe deleted')).toHaveCount(0);
		await expect(reader.locator('[aria-expanded]')).toHaveCount(0);
	} finally {
		await stranger.close();
		await setPublicShares(owner, false);
	}
});

test('a public link says how many servings a whole linked recipe makes', async ({
	page,
	browser,
	owner
}) => {
	const token = uniqueToken();
	const dough = await createDough(page, token);
	const tart = await create(page, {
		title: `Tart ${token}`,
		ingredientGroups: [
			{
				name: null,
				ingredients: [line('Dough', 3, { linkedRecipeId: dough.id, linkedAs: 'servings' })]
			}
		]
	});
	const stranger = await browser.newContext({ storageState: SIGNED_OUT });
	try {
		await setPublicShares(owner, true);
		const share = await createPublicShare(page, tart.id);
		const reader = await stranger.newPage();
		await reader.goto(share.path);
		await lineOf(reader, dough.title).click();
		// The line says it already; without a way to the recipe it stands beside the ring too.
		await expect(reader.locator('[data-thread-ring] ~ * [data-thread-through]')).toHaveText(
			/3\sservings/
		);
	} finally {
		await stranger.close();
		await setPublicShares(owner, false);
	}
});

test('a public link keeps a typed amount and a long name in its box', async ({
	page,
	browser,
	owner
}) => {
	const word = `Donaudampfschifffahrtsgesellschaftskapitänsmützenguss${uniqueToken()}`;
	const glaze = await create(page, {
		title: word,
		servings: 3,
		steps: [{ text: 'Stir.', references: [], times: [] }]
	});
	const cake = await create(page, {
		title: `Cake ${uniqueToken()}`,
		ingredientGroups: [
			{
				name: null,
				ingredients: [line(word, 3.05, { linkedRecipeId: glaze.id, linkedAs: 'servings' })]
			}
		],
		steps: [
			{
				text: `Pour the ${word} over it.`,
				references: [{ word, groupName: null, ingredientName: word }],
				times: []
			}
		]
	});
	const stranger = await browser.newContext({
		storageState: SIGNED_OUT,
		viewport: { width: 320, height: 800 }
	});
	try {
		await setPublicShares(owner, true);
		const share = await createPublicShare(page, cake.id);
		const reader = await stranger.newPage();
		await reader.goto(share.path);
		await lineOf(reader, word).click();
		// Beside the ring stands the line's own amount, not another way to write it.
		await expect(reader.locator('[data-thread-ring] ~ * [data-thread-through]').first()).toHaveText(
			/^\s*3\.05\sservings/
		);
		const past = () =>
			reader.locator('[data-recipe-chip]').evaluate((chip) => {
				const text = document.createRange();
				text.selectNodeContents(chip);
				const right = Math.max(...[...text.getClientRects()].map((r) => r.right));
				return right - chip.getBoundingClientRect().right;
			});
		await expect.poll(past).toBeLessThanOrEqual(0);
	} finally {
		await stranger.close();
		await setPublicShares(owner, false);
	}
});

// Said before the link exists, and only for the public one.
test('the share dialog says which recipes a public link shows too', async ({ page, owner }) => {
	const token = uniqueToken();
	const dough = await createDough(page, token);
	const tart = await createTart(page, token, dough);
	try {
		await setPublicShares(owner, true);
		await page.goto(`/recipes/${tart.slug}`);
		const sheet = await openLinkTab(page);
		const also = sheet.locator('[data-also]');
		await expect(sheet.getByRole('radio', { name: 'Just for us' })).toBeChecked();
		await expect(also).toHaveCount(0);
		await sheet.getByRole('radio', { name: 'For everyone with the link' }).click();
		await expect(also).toHaveText(
			new RegExp(`The link also shows the recipe\\s+${dough.title}\\.`)
		);
	} finally {
		await setPublicShares(owner, false);
	}
});

test('the editor says that a recipe added is shown by the public link', async ({ page, owner }) => {
	const token = uniqueToken();
	const tart = await createTart(page, token, await createDough(page, token));
	const notice = page.getByText('This recipe is shared publicly.', { exact: true });
	const addRecipe = async () => {
		await page.goto(`/recipes/${tart.slug}/edit`);
		await openDialog(
			page,
			page.getByRole('button', { name: 'Add recipe', exact: true }).first(),
			'Add recipe'
		);
	};
	try {
		await setPublicShares(owner, true);
		await addRecipe();
		await expect(page.getByRole('combobox', { name: 'Search recipes' })).toBeVisible();
		await expect(notice).toHaveCount(0);

		await createPublicShare(page, tart.id);
		await addRecipe();
		await expect(notice).toBeVisible();
	} finally {
		await setPublicShares(owner, false);
	}
});

test('the dough says which recipes it is public through', async ({ page, owner }) => {
	const token = uniqueToken();
	const dough = await createDough(page, token);
	const tart = await createTart(page, token, dough);
	const other = await createTart(page, `2 ${token}`, dough);
	try {
		await setPublicShares(owner, true);
		await createPublicShare(page, tart.id);

		// One recipe the dough is public through is a way to it, two are a list.
		await page.goto(`/recipes/${dough.slug}`);
		const marker = page.locator('[data-public]');
		await marker.waitFor();
		await expect(marker).toHaveText(new RegExp(`Public through\\s+${tart.title}`));
		await expect(marker).toHaveAttribute('href', `/recipes/${tart.slug}`);
		await createPublicShare(page, other.id);
		await page.reload();
		await marker.waitFor();
		await expect(marker).toHaveText(/Public through\s+2\srecipes/);
		const list = await openDialog(page, marker, 'Public through 2 recipes');
		await expect(list.getByRole('listitem').getByRole('link')).toHaveText([
			new RegExp(other.title),
			new RegExp(tart.title)
		]);
	} finally {
		await setPublicShares(owner, false);
	}
});

test('a link of the dough’s own takes the place, while it serves', async ({ page, owner }) => {
	const token = uniqueToken();
	const dough = await createDough(page, token);
	const tart = await createTart(page, token, dough);
	try {
		await setPublicShares(owner, true);
		await createPublicShare(page, tart.id);
		// The plainer fact.
		await createPublicShare(page, dough.id);
		await page.goto(`/recipes/${dough.slug}`);
		const marker = page.locator('[data-public]');
		await page.getByRole('button', { name: 'Shared publicly', exact: true }).waitFor();
		await expect(marker).toHaveCount(0);

		// One that serves nothing is not: the dough is still public through the tart.
		await page.route('**/api/v1/recipes/by-slug/*', async (route) => {
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...(await response.json()), public: false } });
		});
		await page.route('**/api/v1/shares/by-recipe/*', async (route) => {
			const response = await route.fetch();
			const { share } = (await response.json()) as { share: PublicShare };
			await route.fulfill({ response, json: { share: { ...share, status: 'limited' } } });
		});
		await page.reload();
		await page.getByRole('button', { name: 'Shared publicly', exact: true }).waitFor();
		await expect(marker).toContainText('Public through');
	} finally {
		await setPublicShares(owner, false);
	}
});

test('the share dialog and the public page fold a long list of linked recipes', async ({
	page,
	owner
}) => {
	const token = uniqueToken();
	const parts = [];
	for (let i = 1; i <= 9; i++) parts.push(await create(page, { title: `Part ${i} ${token}` }));
	const buffet = await create(page, {
		title: `Buffet ${token}`,
		ingredientGroups: [
			{
				name: null,
				ingredients: parts.map((part) =>
					line(part.title, 1, { linkedRecipeId: part.id, linkedAs: 'recipes' })
				)
			}
		]
	});
	try {
		await setPublicShares(owner, true);
		await page.goto(`/recipes/${buffet.slug}`);
		const sheet = await openLinkTab(page);
		await sheet.getByRole('radio', { name: 'For everyone with the link' }).click();
		const also = sheet.locator('[data-also]');
		await expect(also).toContainText(`${parts[5].title}, and 3 more.`);
		await expect(also).not.toContainText(parts[6].title);
		await also.getByRole('button', { name: '3 more' }).click();
		await expect(also).toContainText(`${parts[7].title}, and ${parts[8].title}.`);
		await expect(also.getByRole('button')).toHaveCount(0);

		const share = await createPublicShare(page, buffet.id);
		await page.goto(share.path);
		const includes = page.locator('[data-includes]');
		await includes.waitFor();
		await expect(includes).toContainText(`${parts[5].title}, and 3 more`);
		await expect(includes).not.toContainText(parts[6].title);
		await includes.getByRole('button', { name: '3 more' }).click();
		await expect(includes).toContainText(`${parts[7].title}, and ${parts[8].title}`);
		await expect(includes.getByRole('button')).toHaveCount(0);
		await expect(includes.locator('[tabindex="-1"]')).toBeFocused();
	} finally {
		await setPublicShares(owner, false);
	}
});

async function addPhoto(page: Page) {
	await page.getByRole('tab', { name: /^Comments/ }).click();
	await page.getByRole('button', { name: 'Open photo 1 of 1', exact: true }).click();
	const photo = page.getByRole('dialog');
	await photo.getByRole('button', { name: 'Add to recipe photos' }).click();
	await expect(photo.getByRole('button', { name: 'In the recipe photos' })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(photo).toBeHidden();
}

async function addToCollection(page: Page, title: string) {
	// The toast of the revoked link lies over the menu, so no pointer; and no key
	// on the item: an opening menu may put the focus on its first item once more.
	await page.getByRole('button', { name: 'More actions', exact: true }).press('Enter');
	await page.getByRole('menuitem', { name: 'Add to collection' }).dispatchEvent('click');
	const picker = page.getByRole('dialog', { name: 'Add to collection' });
	await picker.getByRole('checkbox', { name: title }).click();
	await page.keyboard.press('Escape');
	await expect(picker).toBeHidden();
	await expect(page.getByRole('link', { name: `In ${title}` })).toBeVisible();
}

// Each on its own: what the page loads for one would set right what the other missed.
for (const [what, add] of [
	['a photo', addPhoto],
	['a collection', addToCollection]
] as const)
	test(`${what} added after revoking the link does not call the recipe public again`, async ({
		page,
		owner
	}) => {
		const recipe = await createRecipe(page, {
			...loadFixture(0),
			title: `Revoked ${uniqueToken()}`,
			editPolicy: 'open'
		});
		const collection = await createCollection(page, { title: `Shelf ${uniqueToken()}` });
		await addDiaryPhoto(page, recipe.id, 'Look at this', tinyPng());
		try {
			await setPublicShares(owner, true);
			await createPublicShare(page, recipe.id);
			await page.goto(`/recipes/${recipe.slug}`);
			await page.getByRole('button', { name: 'Shared publicly', exact: true }).click();
			const sheet = page.getByRole('dialog', { name: 'Pass on recipe' });
			await revokeIn(page, sheet);
			await expect(sheet.getByRole('radio', { name: 'Just for us' })).toBeChecked();
			await page.keyboard.press('Escape');
			await expect(sheet).toBeHidden();
			await expect(page.getByText('Shared publicly', { exact: true })).toHaveCount(0);

			await add(page, collection.title);
			await expect(page.getByText('Shared publicly', { exact: true })).toHaveCount(0);
		} finally {
			await setPublicShares(owner, false);
		}
	});
