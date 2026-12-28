import type { Page } from '@playwright/test';
import type { Collection } from '../src/lib/api/collections';
import type { Recipe } from '../src/lib/api/recipes';
import {
	comeDue,
	createCollection,
	createRecipe,
	expect,
	expectCollectionsScope,
	frames,
	holdFonts,
	holdTimer,
	holdToasts,
	installUntil,
	listOnly,
	loadFixture,
	openAccountMenu,
	pinLocale,
	plate,
	search,
	searchField,
	setCollectionPicture,
	stopClock,
	test,
	timerHeld,
	tinyPng,
	uniqueToken,
	uploadImage
} from './helpers';

test.beforeEach(async ({ page }) => {
	// The overview shows its plate only once something is stored.
	await createRecipe(page, loadFixture(0));
});

const scopeSwitch = (page: Page) => plate(page).getByRole('radiogroup', { name: 'Show' });
const collectionsField = (page: Page) =>
	plate(page).getByRole('textbox', { name: 'Search collections' });
/** The collection cards on screen. */
const cards = (page: Page) => page.locator('main article.collection-card');
const card = (page: Page, title: string) => cards(page).filter({ hasText: title });

/** The field's well: 42px tall in either scope. */
const well = (page: Page) =>
	plate(page)
		.locator('input')
		.first()
		.locator("xpath=ancestor::div[contains(@class, 'rounded-2xl')][1]");

test(
	'the switch shows the collections and keeps the search text',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const token = uniqueToken();
		await page.goto(`/?q=${token}`);
		await scopeSwitch(page).getByRole('radio', { name: 'Collections' }).click();
		await expect(page).toHaveURL(new RegExp(`scope=collections`));
		await expect(page).toHaveURL(new RegExp(`q=${token}`));
		await expect(collectionsField(page)).toHaveValue(token);
	}
);

test(
	'in the collections scope the plate shows only field, switch and card size',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const token = uniqueToken();
		await createRecipe(page, { ...loadFixture(1), tags: [token] });
		await page.goto(`/?tags=${token}`);
		await expect(plate(page).locator('[data-deck]')).toBeVisible();
		await expect.poll(async () => (await well(page).boundingBox())?.height).toBe(42);
		await scopeSwitch(page).getByRole('radio', { name: 'Collections' }).click();
		const region = plate(page);
		await expect(collectionsField(page)).toBeVisible();
		await expect(region.getByRole('button', { name: /^Filters/ })).toHaveCount(0);
		await expect(region.getByRole('button', { name: /^Sort by/ })).toHaveCount(0);
		await expect(region.locator('[data-deck]')).toHaveCount(0);
		await expect(region.locator('[data-slot]')).toHaveCount(0);
		await expect(region.getByRole('radiogroup', { name: 'Card size' })).toBeVisible();
		await expect(scopeSwitch(page)).toBeVisible();
		await expect.poll(async () => (await well(page).boundingBox())?.height).toBe(42);
	}
);

test(
	'the field suggests nothing in the collections scope',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const token = uniqueToken();
		await createRecipe(page, { ...loadFixture(1), tags: [token] });
		await page.goto('/?scope=collections');
		const field = collectionsField(page);
		await field.fill(token.slice(0, 6));
		// The search answers; a list of suggestions would have opened by then.
		await expect(page).toHaveURL(new RegExp(`q=${token.slice(0, 6)}`));
		await expect(page.getByRole('listbox')).toHaveCount(0);
		// Without a list the arrows are the text field's own.
		const kept = await field.evaluate((el) =>
			['ArrowDown', 'ArrowUp'].map((key) =>
				el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
			)
		);
		expect(kept).toEqual([true, true]);
	}
);

test(
	'filters set before the switch are back after it',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.goto('/?tags=a&maxMinutes=30&ingredients=Zwiebel&sort=title');
		await expect(plate(page).getByRole('button', { name: 'Remove Zwiebel' })).toBeVisible();
		await scopeSwitch(page).getByRole('radio', { name: 'Collections' }).click();
		await expect(page).toHaveURL(/scope=collections/);
		// The chip stays in the URL but not in the field.
		await expect(plate(page).getByRole('button', { name: 'Remove Zwiebel' })).toHaveCount(0);
		await scopeSwitch(page).getByRole('radio', { name: 'Recipes' }).click();
		await expect(page).not.toHaveURL(/scope=/);
		const url = new URL(page.url());
		expect(url.searchParams.get('tags')).toBe('a');
		expect(url.searchParams.get('maxMinutes')).toBe('30');
		expect(url.searchParams.getAll('ingredients')).toEqual(['Zwiebel']);
		expect(url.searchParams.get('sort')).toBe('title');
		await expect(plate(page).getByRole('button', { name: 'Remove Zwiebel' })).toBeVisible();
	}
);

test(
	'the scope survives a reload and leaves with the back button',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.goto('/?scope=collections&q=x');
		await page.reload();
		await expect(scopeSwitch(page).getByRole('radio', { name: 'Collections' })).toBeChecked();
		await expect(collectionsField(page)).toHaveValue('x');

		await page.goto('/');
		await scopeSwitch(page).getByRole('radio', { name: 'Collections' }).click();
		await expect(page).toHaveURL(/scope=collections/);
		await page.goBack();
		await expect(scopeSwitch(page).getByRole('radio', { name: 'Recipes' })).toBeChecked();
		await expect(plate(page).getByRole('combobox', { name: 'Search recipes' })).toBeVisible();
	}
);

test('collections are searched by title and description only', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await createRecipe(page, { ...loadFixture(0), title: `${token} Sonntag` });
	await createCollection(page, { title: `${token} Sonntagsbraten` });
	await createCollection(page, {
		title: `${token} Am Tisch`,
		description: `${token} sonntags am Tisch`
	});
	await createCollection(page, { title: `${token} Kuchen`, recipeIds: [recipe.id] });
	await page.goto(`/?scope=collections&q=${token}%20sonntag`);
	await expect(cards(page)).toHaveCount(2);
	await expect(card(page, 'Sonntagsbraten')).toBeVisible();
	await expect(card(page, 'Am Tisch')).toBeVisible();
	await expect(page.getByText('2 found', { exact: true })).toBeVisible();
});

test(
	'the cards lie in the masonry at their natural heights',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const token = uniqueToken();
		const long = await createCollection(page, {
			title: `${token} Lang`,
			description: 'Ein langer Text. '.repeat(118).slice(0, 2000)
		});
		await setCollectionPicture(page, long.id);
		for (let i = 0; i < 5; i++) await createCollection(page, { title: `${token} Kurz ${i}` });
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto(`/?scope=collections&q=${token}`);
		await expect(cards(page)).toHaveCount(6);
		const height = async (title: string) => (await card(page, title).boundingBox())?.height;
		await expect.poll(async () => (await height('Lang')) !== (await height('Kurz 0'))).toBe(true);

		const columns = () =>
			cards(page).evaluateAll(
				(all) => new Set(all.map((c) => Math.round(c.getBoundingClientRect().left))).size
			);
		const sizes = plate(page).getByRole('radiogroup', { name: 'Card size' });
		const medium = await columns();
		await sizes.getByRole('radio', { name: 'Large cards' }).click();
		await expect.poll(columns).toBeLessThan(medium);
		await sizes.getByRole('radio', { name: 'Small cards' }).click();
		await expect.poll(columns).toBeGreaterThan(medium);
	}
);

test('a card shows its picture or the shelf, its creator and its recipes', async ({ page }) => {
	const token = uniqueToken();
	const recipes: Recipe[] = [];
	for (let i = 0; i < 12; i++)
		recipes.push(await createRecipe(page, { ...loadFixture(i % 3), title: `${token} R${i}` }));
	const full = await createCollection(page, {
		title: `${token} Voll`,
		recipeIds: recipes.map((r) => r.id)
	});
	await setCollectionPicture(page, full.id);
	await createCollection(page, { title: `${token} Leer` });
	await page.goto(`/?scope=collections&q=${token}`);

	const withPicture = card(page, 'Voll');
	await expect(withPicture.locator('img').first()).toBeVisible();
	await expect(withPicture.getByRole('img', { name: /^Added by/ })).toBeVisible();
	await expect(withPicture.getByText('12 recipes')).toBeVisible();
	await expect(withPicture.getByText(/^\+\d+$/).filter({ visible: true })).toHaveCount(1);

	const empty = card(page, 'Leer');
	await expect(empty.locator('[data-motif="shelf"]')).toBeVisible();
	await expect(empty.getByText('No recipes yet')).toBeVisible();
	await expect(empty.locator('[data-band]')).toHaveCount(0);
});

// 640px: the caption shows (a phone's two columns leave it out). 320px: the
// longest title against the narrowest card.
for (const width of [320, 640]) {
	test(`long titles and descriptions stop at two lines and nothing overflows at ${width}px`, async ({
		page
	}) => {
		const token = uniqueToken();
		const recipes: Recipe[] = [];
		for (let i = 0; i < 6; i++)
			recipes.push(await createRecipe(page, { ...loadFixture(i % 3), title: `${token} R${i}` }));
		await createCollection(page, {
			title: `${token}${'Sonntagsbratenrezeptesammlung'.repeat(3)}`.slice(0, 90),
			description: 'Was am Sonntag auf den Tisch kommt, wenn alle da sind. '
				.repeat(36)
				.slice(0, 2000),
			recipeIds: recipes.map((r) => r.id)
		});
		await page.setViewportSize({ width, height: 780 });
		await page.goto(`/?scope=collections&q=${token}`);
		const one = cards(page).first();
		await expect(one.locator('[data-band]')).toBeVisible();
		if (width === 640) {
			await plate(page)
				.getByRole('radiogroup', { name: 'Cards per row' })
				.getByRole('radio', { name: 'One per row' })
				.click();
			await expect(one.locator('[data-caption] > p').first()).toBeVisible();
		}
		await expect
			.poll(() =>
				one.evaluate((el) => {
					const lines = (part: Element | null) => {
						if (!(part instanceof HTMLElement) || !part.offsetHeight) return 0;
						const style = getComputedStyle(part);
						const pad = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
						return Math.round((part.offsetHeight - pad) / parseFloat(style.lineHeight));
					};
					const band = el.querySelector('[data-band]')!;
					const tiles = band.querySelector('ul')!;
					const [card, foot, row] = [el, band, tiles].map((e) => e.getBoundingClientRect());
					return {
						overflow: el.scrollWidth - el.clientWidth,
						title: lines(el.querySelector('h3')),
						caption: lines(el.querySelector('[data-caption] > p')),
						// The band whole: it ends the card, and holds its tiles.
						bandEnds: Math.round(card.bottom - foot.bottom),
						tilesIn: row.height > 0 && row.top >= foot.top && row.bottom <= foot.bottom
					};
				})
			)
			.toEqual({
				overflow: 0,
				title: 2,
				caption: width === 640 ? 2 : 0,
				bandEnds: 0,
				tilesIn: true
			});
	});
}

test('neighboring titles have one size, a smaller one only to keep a word whole', async ({
	page
}) => {
	const token = uniqueToken();
	const long = await createCollection(page, { title: `Hüttenwochenende ${token}` });
	const short = await createCollection(page, { title: `Suppen ${token}` });
	const heading = (title: string) => card(page, title).locator('h3');
	const size = (title: string) =>
		heading(title).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
	/** On how many lines the title's first word stands. */
	const lines = () =>
		heading(long.title).evaluate((el) => {
			const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!;
			const word = document.createRange();
			word.setStart(text, 0);
			word.setEnd(text, 'Hüttenwochenende'.length);
			return new Set([...word.getClientRects()].map((r) => Math.round(r.top))).size;
		});
	await page.setViewportSize({ width: 390, height: 780 });
	await page.goto(`/?scope=collections&q=${token}`);
	await expect.poll(lines).toBe(1);
	// Both titles stand in the web font from here on.
	await page.evaluate(() => document.fonts.ready);
	await expect.poll(async () => (await size(long.title)) < (await size(short.title))).toBe(true);
	const full = await size(short.title);

	// Too long for this card at any size: at full size, broken.
	await page.setViewportSize({ width: 320, height: 780 });
	await expect.poll(lines).toBe(2);
	await expect.poll(() => size(long.title)).toBe(full);

	await page.setViewportSize({ width: 700, height: 780 });
	await expect.poll(lines).toBe(1);
	await expect.poll(async () => (await size(long.title)) === (await size(short.title))).toBe(true);
});

test('"Load more" brings the next collections', async ({ page }) => {
	const token = uniqueToken();
	for (let i = 0; i < 26; i++) await createCollection(page, { title: `${token} ${i}` });
	await page.goto(`/?scope=collections&q=${token}`);
	await expect(cards(page)).toHaveCount(24);
	await page.getByRole('button', { name: 'Load more', exact: true }).click();
	await expect(cards(page)).toHaveCount(26);
	await expect(page).toHaveURL(/page=2/);
	await page.reload();
	await expect(cards(page)).toHaveCount(26);
});

test("the phone's two columns show no description", async ({ page, isMobile }) => {
	const token = uniqueToken();
	await createCollection(page, { title: `${token} Mit Text`, description: 'Sonntags am Tisch' });
	await page.goto(`/?scope=collections&q=${token}`);
	const caption = card(page, 'Mit Text').getByText('Sonntags am Tisch').first();
	await expect(card(page, 'Mit Text')).toBeVisible();
	if (!isMobile) {
		await expect(caption).toBeVisible();
		return;
	}
	await expect(caption).toBeHidden();
	await plate(page)
		.getByRole('radiogroup', { name: 'Cards per row' })
		.getByRole('radio', { name: 'One per row' })
		.click();
	await expect(caption).toBeVisible();
});

test('the card opens its collection', async ({ page }) => {
	const token = uniqueToken();
	const collection = await createCollection(page, { title: `${token} Offen` });
	await page.goto(`/?scope=collections&q=${token}`);
	await card(page, 'Offen').getByRole('link').first().click();
	await expect(page).toHaveURL(new RegExp(`/collections/${collection.slug}$`));
});

/** Holds every answer of `url` until `release`: `asked` resolves once one is
 * on its way, `done` once the held ones were handed to the page (or refused,
 * where it gave the request up). */
async function hold(page: Page, url: string | RegExp) {
	let release = () => {};
	const held = new Promise<void>((done) => (release = done));
	let ask = () => {};
	const asked = new Promise<void>((done) => (ask = done));
	const handled: Promise<void>[] = [];
	await page.route(url, (route) => {
		const answer = (async () => {
			const response = await route.fetch();
			ask();
			await held;
			await route.fulfill({ response }).catch(() => {});
		})();
		handled.push(answer);
		return answer;
	});
	return { release, asked, done: () => Promise.all(handled) };
}
const RECIPES = /\/api\/v1\/recipes\?/;
const COLLECTIONS = /\/api\/v1\/collections\?/;
const radio = (page: Page, name: 'Recipes' | 'Collections') =>
	scopeSwitch(page).getByRole('radio', { name });

test("only the last scope's answer is shown", { tag: '@desktop-only' }, async ({ page }) => {
	// The late answer arrives as if the page had never given its request up:
	// the page's own check has to drop it.
	await page.addInitScript(() => {
		const real = window.fetch;
		window.fetch = (input, init) =>
			String(input instanceof Request ? input.url : input).includes('/api/v1/collections')
				? real(input, { ...init, signal: undefined })
				: real(input, init);
	});
	await createCollection(page, { title: `${uniqueToken()} Da` });
	await page.goto('/');
	await expect(recipeCards(page).first()).toBeVisible();
	const collections = await hold(page, '**/api/v1/collections*');
	await pick(page, 'Collections');
	await collections.asked;
	await pick(page, 'Recipes');
	await expect(page).not.toHaveURL(/scope=/);
	await expect(recipeCards(page).first()).toBeVisible();
	// The collections' answer arrives after the recipes' and must not paint.
	const answered = page.waitForEvent('requestfinished', (r) =>
		r.url().includes('/api/v1/collections')
	);
	collections.release();
	await collections.done();
	await answered;
	await frames(page, 4);
	await expect(cards(page)).toHaveCount(0);
	await expect(recipeCards(page).first()).toBeVisible();
	await expect(radio(page, 'Recipes')).toBeChecked();
});

test('Forward right after Back stays with the collections', async ({ page }) => {
	const token = uniqueToken();
	const made = await createCollection(page, { title: `${token} Da` });
	await listOnly(page, token);
	await page.goto('/');
	await expect(recipeCards(page).first()).toBeVisible();
	await pick(page, 'Collections');
	await expectCollectionsScope(page, made);
	const recipes = await hold(page, RECIPES);
	await page.goBack();
	await recipes.asked;
	await page.goForward();
	await expect(radio(page, 'Collections')).toBeChecked();
	recipes.release();
	await recipes.done();
	await frames(page, 4);
	await expectCollectionsScope(page, made);
	await expect(recipeCards(page)).toHaveCount(0);
	// The entry before is still the recipes'.
	await page.goBack();
	await expect(radio(page, 'Recipes')).toBeChecked();
});

test('a link whose list failed loads it when pressed again', async ({ page }) => {
	await page.goto('/?scope=collections');
	await expect(radio(page, 'Collections')).toBeChecked();
	await page.route(RECIPES, (route) => route.fulfill({ status: 500 }));
	const link = page.getByRole('navigation').getByRole('link', { name: 'Recipes', exact: true });
	await link.click();
	await expect(
		page.getByText('Recipes could not be loaded.', { exact: true }).first()
	).toBeVisible();
	await page.unroute(RECIPES);
	await link.click();
	await expect(recipeCards(page).first()).toBeVisible();
});

/** Holds the lists whose request holds `part` until the link pressed next is
 * on its way: they land in the middle of its navigation. */
async function landMidway(page: Page, part: string) {
	await page.addInitScript((part) => {
		const { promise: pressed, resolve: press } = Promise.withResolvers<void>();
		const real = window.fetch;
		window.fetch = async (input, init) => {
			const response = await real(input, init);
			if (!response.url.includes(part)) return response;
			const text = await response.text();
			response.text = () => pressed.then(() => text);
			document.documentElement.dataset.held = '';
			return response;
		};
		// Going to a bare address reads the remembered order.
		addEventListener('click', (event) => {
			if (!(event.target as Element).closest('nav')) return;
			const read = Storage.prototype.getItem;
			Storage.prototype.getItem = function (key) {
				if (key === 'rezepte-sort') press();
				return read.call(this, key);
			};
		});
	}, part);
	return () => expect(page.locator('html[data-held]')).toBeAttached();
}

/** "Recipes" pressed at the top, where a phone's leads to `/` too. Clicked in
 * the page: a pointer over the link would load its page ahead. */
const pressRecipes = (page: Page) =>
	page
		.getByRole('navigation')
		.getByRole('link', { name: 'Recipes', exact: true })
		.evaluate((el: HTMLElement) => {
			scrollTo(0, 0);
			el.click();
		});

test('a link pressed as the list lands still leads to the recipes', async ({ page }) => {
	const held = await landMidway(page, '/api/v1/collections?');
	await page.goto('/?scope=collections');
	await held();
	await pressRecipes(page);
	await expect(radio(page, 'Recipes')).toBeChecked();
	await expect(recipeCards(page).first()).toBeVisible();
	await expect(page).not.toHaveURL(/scope=/);
});

for (const order of ['remembered', 'default']) {
	const remember = async (page: Page) => {
		if (order === 'remembered')
			await page.addInitScript(() => localStorage.setItem('rezepte-sort', 'title'));
	};

	test(`"Recipes" pressed as a search lands leaves the search: ${order} order`, async ({
		page
	}) => {
		await remember(page);
		const token = uniqueToken();
		await createRecipe(page, { ...loadFixture(1), title: `${token} Da` });
		const held = await landMidway(page, `/api/v1/recipes?q=${token}`);
		await page.goto('/');
		await expect(recipeCards(page).first()).toBeVisible();
		await search(page, token);
		await held();
		const fresh = page.waitForResponse((r) => RECIPES.test(r.url()) && !r.url().includes('q='));
		await pressRecipes(page);
		await fresh;
		await expect(searchField(page)).toHaveValue('');
		await expect(page).not.toHaveURL(/q=/);
	});

	test(`"Recipes" pressed as "Load more" lands starts over: ${order} order`, async ({ page }) => {
		await remember(page);
		await manyRecipes(page, 26);
		const held = await landMidway(page, 'page=2');
		await page.goto('/');
		await expect(recipeCards(page)).toHaveCount(24);
		await loadMore(page).click();
		await held();
		const fresh = page.waitForResponse((r) => RECIPES.test(r.url()) && !r.url().includes('page=2'));
		await pressRecipes(page);
		await fresh;
		await expect(recipeCards(page)).toHaveCount(24);
		await expect(page).not.toHaveURL(/page=/);
	});
}

test('"Recipes" pressed while a search loads gives the search up', async ({ page }) => {
	const token = uniqueToken();
	await createRecipe(page, { ...loadFixture(1), title: `${token} Da` });
	await page.goto('/');
	await expect(recipeCards(page).first()).toBeVisible();
	const searched = await hold(page, `**/api/v1/recipes?q=${token}*`);
	await search(page, token);
	await searched.asked;
	await pressRecipes(page);
	await expect(searchField(page)).toHaveValue('');
	searched.release();
	await searched.done();
	await frames(page, 4);
	await expect(searchField(page)).toHaveValue('');
	await expect(page).not.toHaveURL(/q=/);
});

/** The field searches this long after the last key. */
const DEBOUNCE = 250;

/** Types `text` without Enter; its search waits for `comeDue(page, DEBOUNCE)`. */
async function typeOnly(page: Page, text: string, field = searchField(page)) {
	// The root layout starts a timer of that length too: only the field's is left to see.
	await comeDue(page, DEBOUNCE, { dropped: true });
	await field.fill(text);
	await expect(field).toHaveValue(text);
	await timerHeld(page, DEBOUNCE);
}

/** The lists the page asks for from here on, of recipes unless told otherwise. */
function listsAsked(page: Page, of = RECIPES) {
	const lists: string[] = [];
	page.on('request', (r) => {
		if (of.test(r.url())) lists.push(r.url());
	});
	return lists;
}

// Emptied, the field already holds the text that "Recipes" and the button put there.
for (const [how, text] of [
	['typing', uniqueToken()],
	['emptying the field', '']
] as const) {
	// Desktop: over a phone's keyboard there is neither of the two to press.
	test(
		`"Recipes" pressed right after ${how} asks for the list once`,
		{ tag: '@desktop-only' },
		async ({ page }) => {
			await installUntil(page);
			await holdTimer(page, DEBOUNCE);
			const token = await manyRecipes(page, 1);
			await page.goto(`/?q=${token}`);
			await expect(recipeCards(page)).toHaveCount(1);
			const lists = listsAsked(page);
			await typeOnly(page, text);
			const fresh = page.waitForResponse((r) => RECIPES.test(r.url()));
			await pressRecipes(page);
			await fresh;
			await expect(searchField(page)).toHaveValue('');
			await comeDue(page, DEBOUNCE, { dropped: true });
			await frames(page);
			expect(lists).toHaveLength(1);
		}
	);

	test(
		`"Clear search" pressed right after ${how} asks for the list once`,
		{ tag: '@desktop-only' },
		async ({ page }) => {
			await installUntil(page);
			await holdTimer(page, DEBOUNCE);
			await page.goto(`/?q=${uniqueToken()}`);
			const button = page.getByRole('button', { name: 'Clear search', exact: true });
			await expect(button).toBeVisible();
			const lists = listsAsked(page);
			await typeOnly(page, text);
			const fresh = page.waitForResponse((r) => RECIPES.test(r.url()));
			// By key: the suggestions under the field may lie over it.
			await button.press('Enter');
			await fresh;
			await expect(searchField(page)).toHaveValue('');
			await comeDue(page, DEBOUNCE, { dropped: true });
			await frames(page);
			expect(lists).toHaveLength(1);
		}
	);
}

test(
	'"Clear search" pressed right after typing asks for the collections once',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await installUntil(page);
		await holdTimer(page, DEBOUNCE);
		await page.goto(`/?scope=collections&q=${uniqueToken()}`);
		const button = page.getByRole('button', { name: 'Clear search', exact: true });
		await expect(button).toBeVisible();
		const lists = listsAsked(page, COLLECTIONS);
		await typeOnly(page, uniqueToken(), collectionsField(page));
		const fresh = page.waitForResponse((r) => COLLECTIONS.test(r.url()));
		// By key: the suggestions under the field may lie over it.
		await button.press('Enter');
		await fresh;
		await expect(collectionsField(page)).toHaveValue('');
		await comeDue(page, DEBOUNCE, { dropped: true });
		await frames(page);
		expect(lists).toHaveLength(1);
	}
);

test('Back right after typing keeps the pages it returns to', async ({ page }) => {
	await installUntil(page);
	await holdTimer(page, DEBOUNCE);
	const token = await manyRecipes(page, 26);
	await page.goto(`/?q=${token}&page=2`);
	await expect(recipeCards(page)).toHaveCount(26);
	await pressRecipes(page);
	await expect(searchField(page)).toHaveValue('');
	await expect(page).not.toHaveURL(/q=/);
	// The new list is in: 26 cards below can only be the ones returned to.
	await expect(recipeCards(page)).toHaveCount(24);
	await typeOnly(page, uniqueToken());
	await page.goBack();
	await expect(searchField(page)).toHaveValue(token);
	await expect(recipeCards(page)).toHaveCount(26);
	const lists = listsAsked(page);
	await comeDue(page, DEBOUNCE, { dropped: true });
	await frames(page);
	expect(lists).toEqual([]);
	await expect(page).toHaveURL(/page=2/);
});

test('a filter panel left open is closed on the way back to the recipes', async ({ page }) => {
	await page.goto('/?scope=collections');
	await pick(page, 'Recipes');
	await expect(recipeCards(page).first()).toBeVisible();
	await plate(page)
		.getByRole('button', { name: /^Filters/ })
		.click();
	const panel = page.getByRole('dialog');
	await expect(panel).toBeVisible();
	await page.goBack();
	await expect(radio(page, 'Collections')).toBeChecked();
	await expect(panel).toHaveCount(0);
	await pick(page, 'Recipes');
	await expect(plate(page).getByRole('button', { name: /^Filters/ })).toBeVisible();
	await frames(page, 4);
	await expect(panel).toHaveCount(0);
});

for (const scope of ['recipes', 'collections'] as const) {
	test(`a first list that failed says so and is tried again: ${scope}`, async ({ page }) => {
		await createCollection(page, { title: `${uniqueToken()} Da` });
		const url = scope === 'recipes' ? RECIPES : COLLECTIONS;
		await page.route(url, (route) => route.fulfill({ status: 500 }));
		await page.goto(`/?scope=${scope}`);
		const title = page.getByRole('heading', {
			name:
				scope === 'recipes'
					? 'Recipes could not be loaded.'
					: 'The collections could not be loaded.',
			exact: true
		});
		await expect(title).toBeVisible();
		await expect(page.getByText(/^No (recipes|collections) yet$/)).toHaveCount(0);
		await page.unroute(url);
		await page.getByRole('button', { name: 'Try again', exact: true }).click();
		await expect(
			scope === 'recipes' ? recipeCards(page).first() : cards(page).first()
		).toBeVisible();
		await expect(title).toHaveCount(0);
		await expect(radio(page, scope === 'recipes' ? 'Recipes' : 'Collections')).toBeFocused();
	});
}

test('Back to the collections hands the focus of a tool that goes to the switch', async ({
	page
}) => {
	await page.goto('/?scope=collections');
	await pick(page, 'Recipes');
	await expect(recipeCards(page).first()).toBeVisible();
	await plate(page)
		.getByRole('button', { name: /^Filters/ })
		.focus();
	await page.goBack();
	await expect(radio(page, 'Collections')).toBeChecked();
	await expect(radio(page, 'Collections')).toBeFocused();
});

test('a stamp does nothing on recipes that wait for the collections', async ({ page }) => {
	const token = uniqueToken();
	const recipe = loadFixture(1);
	recipe.ingredientGroups[0].ingredients.push({
		quantity: 1,
		unit: null,
		name: `${token}nut`,
		note: null
	});
	await createRecipe(page, { ...recipe, title: `${token} Held` });
	await page.clock.install();
	await page.goto(`/?ingredients=${token}nut`);
	const stamp = recipeCards(page)
		.first()
		.getByRole('button', { name: /missing/ });
	await expect(stamp).toBeVisible();
	const collections = await hold(page, '**/api/v1/collections*');
	// Paused, less than the 300 ms after which the skeleton takes the recipes' place.
	await stopClock(page);
	await pick(page, 'Collections');
	await page.clock.runFor(100);
	await collections.asked;
	await stamp.click();
	await page.clock.runFor(100);
	await expect(page.locator('main [data-results][style*="min-height"]')).toHaveCount(0);
	collections.release();
	await collections.done();
});

test(
	'leaving right after a switch asks for no collections',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.goto('/');
		await expect(recipeCards(page).first()).toBeVisible();
		const asked: string[] = [];
		page.on('request', (request) => {
			if (/api\/v1\/collections\?/.test(request.url())) asked.push(request.url());
		});
		// Both in one step of the page, the menu's entry while the switch still
		// navigates: it goes by `goto`, where a link's click waits for a frame.
		await openAccountMenu(page, false);
		await page.evaluate(() => {
			[...document.querySelectorAll<HTMLElement>('main [role="radio"]')]
				.find((el) => el.textContent!.includes('Collections'))!
				.click();
			[...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
				.find((el) => el.textContent!.includes('Settings'))!
				.click();
		});
		await expect(page).toHaveURL(/\/settings/);
		await expect(plate(page)).toHaveCount(0);
		await frames(page, 4);
		expect(asked).toEqual([]);
	}
);

test('a search without a hit offers to clear it or search the recipes', async ({ page }) => {
	const token = uniqueToken();
	await createCollection(page, { title: `${token} Da` });
	await page.goto(`/?scope=collections&q=${token}-none`);
	await expect(
		page.getByRole('heading', { name: `No collection matches “${token}-none”` })
	).toBeVisible();
	await page.getByRole('button', { name: 'Search recipes', exact: true }).click();
	await expect(page).not.toHaveURL(/scope=/);
	await expect(page).toHaveURL(new RegExp(`q=${token}-none`));
	// Not the field, whose focus raises a phone's keyboard over the results.
	await expect(radio(page, 'Recipes')).toBeFocused();

	await scopeSwitch(page).getByRole('radio', { name: 'Collections' }).click();
	await page.getByRole('button', { name: 'Clear search', exact: true }).click();
	await expect(collectionsField(page)).toHaveValue('');
	await expect(collectionsField(page)).toBeFocused();
	await expect(cards(page).first()).toBeVisible();
});

test('a recipe search without a hit goes on in the collections', async ({ page }) => {
	const token = uniqueToken();
	await createCollection(page, { title: `${token} Sonntagsbraten` });
	await page.goto(`/?q=${token}`);
	const main = page.getByRole('main');
	await expect(main.getByRole('link', { name: 'Add as new recipe' })).toBeVisible();
	await main.getByRole('button', { name: 'Search collections' }).click();
	await expect(card(page, 'Sonntagsbraten')).toBeVisible();
	await expect(collectionsField(page)).toHaveValue(token);
	await expect(page).toHaveURL(new RegExp(`scope=collections&q=${token}`));
	await expect(radio(page, 'Collections')).toBeFocused();

	// Filters alone go nowhere there: only the text carries over.
	await page.goto(`/?tags=${token}`);
	await expect(page.getByRole('heading', { name: 'Nothing found', exact: true })).toBeVisible();
	await expect(main.getByRole('button', { name: 'Search collections' })).toHaveCount(0);
});

test('an instance without collections says how to start', async ({ page }) => {
	await page.route('**/api/v1/collections*', (route) =>
		route.fulfill({ json: { items: [], page: 1, limit: 24, total: 0 } })
	);
	await page.goto('/?scope=collections');
	await expect(
		page.getByRole('heading', { name: 'No collections yet', exact: true })
	).toBeVisible();
	await expect(page.locator('main ol > li')).toHaveCount(3);
	await page
		.getByRole('main')
		.getByRole('link', { name: 'Create collection', exact: true })
		.click();
	await expect(page).toHaveURL('/collections/new');
	await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toBeVisible();
});

for (const [locale, path, target] of [
	['en', '/?scope=collections', '/collections/new'],
	['en', '/', '/recipes/new'],
	['de', '/?scope=collections', '/collections/new'],
	['de', '/', '/recipes/new']
] as const) {
	test(`an empty overview keeps clear of the phone's bar and the mascot: ${path} in ${locale}`, async ({
		page
	}) => {
		await page.route('**/api/v1/auth/me', async (route) => {
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...(await response.json()), locale } });
		});
		await pinLocale(page, locale);
		await page.route(/\/api\/v1\/(collections|recipes)(\?|$)/, (route) =>
			route.fulfill({ json: { items: [], page: 1, limit: 24, total: 0 } })
		);
		await page.route(/\/api\/v1\/tags(\?|$)/, (route) => route.fulfill({ json: { items: [] } }));
		await page.setViewportSize({ width: 320, height: 780 });
		await page.goto(path);
		const note = page.locator('main [data-empty]');
		await expect(note.getByRole('heading')).toBeVisible();
		await expect(page.locator('html')).toHaveAttribute('lang', locale);
		// One load for all sizes: which one the page opened at changes nothing.
		for (const [width, height] of [
			[320, 780],
			[360, 780],
			[390, 844],
			[412, 915],
			[320, 568]
		]) {
			const at = `${path} at ${width}x${height}`;
			await page.setViewportSize({ width, height });
			await page.evaluate(() => scrollTo(0, 0));
			// The smallest phone scrolls to the button, the others show it at once.
			if (height === 568) await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
			const nav = page.locator('[data-bottom-nav]');
			await expect(note.locator(`a[href="${target}"]`)).toBeVisible();
			// Every action, where a second one stands under the first too.
			const actions = note.locator('.cta');
			await expect
				.poll(async () => {
					const box = (await actions.boundingBox())!;
					return (await nav.boundingBox())!.y - (box.y + box.height);
				}, at)
				.toBeGreaterThanOrEqual(8);

			// At the end of the page the whole note is clear, a second button too.
			await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
			await expect
				.poll(async () => {
					const box = (await note.locator('.note').boundingBox())!;
					return (await nav.boundingBox())!.y - (box.y + box.height);
				}, at)
				.toBeGreaterThanOrEqual(0);

			// The words, not the heading's box, against the mascot's photo.
			const gap = () =>
				note.evaluate((el) => {
					const words = document.createRange();
					words.selectNodeContents(el.querySelector('h2')!);
					const photo = el.querySelector('.art')!.getBoundingClientRect();
					const beside = [...words.getClientRects()].filter((r) => r.top < photo.bottom);
					return photo.left - Math.max(...beside.map((r) => r.right));
				});
			await expect.poll(gap, at).toBeGreaterThanOrEqual(8);
		}
	});
}

test(
	'the collections scope makes collections from the top bar',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.goto('/?scope=collections');
		const bar = page.getByRole('banner');
		await expect(bar.getByRole('button', { name: 'Import' })).toBeVisible();
		await expect(bar.getByRole('link', { name: 'New recipe' })).toHaveCount(0);
		await bar.getByRole('link', { name: 'New collection' }).click();
		await expect(page).toHaveURL(/\/collections\/new$/);
		await page.goBack();
		await scopeSwitch(page).getByRole('radio', { name: 'Recipes' }).click();
		await expect(bar.getByRole('link', { name: 'New recipe' })).toBeVisible();
		await expect(bar.getByRole('link', { name: 'New collection' })).toHaveCount(0);
	}
);

test(
	'the phone\'s "+" makes a collection in the collections scope',
	{ tag: '@mobile-only' },
	async ({ page }) => {
		await page.goto('/?scope=collections');
		const add = page.getByRole('button', { name: 'New collection', exact: true });
		await expect(add).toBeVisible();
		await expect(add).not.toHaveAttribute('aria-haspopup');
		await scopeSwitch(page).getByRole('radio', { name: 'Recipes' }).click();
		await expect(add).toHaveCount(0);
		await page.getByRole('button', { name: 'New', exact: true }).click();
		await expect(page.getByRole('dialog', { name: 'New recipe' })).toBeVisible();
	}
);

test('a new collection is made from the overview and leads back to it', async ({
	page,
	isMobile
}) => {
	const token = uniqueToken();
	const title = `Neu ${token}`;
	await page.goto('/');
	await pick(page, 'Collections');
	await page
		.getByRole(isMobile ? 'button' : 'link', { name: 'New collection', exact: true })
		.click();
	await expect(page).toHaveURL('/collections/new');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
	await page
		.getByRole('button', { name: 'Save', exact: true })
		.filter({ visible: true })
		.first()
		.click();
	await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
	await expect(page).toHaveURL(/\/collections\/neu-/);

	const made = { title } as Collection;
	await listOnly(page, token);
	await page.getByRole('link', { name: 'Back to collections', exact: true }).click();
	await expectCollectionsScope(page, made);
	await card(page, title).getByRole('link').first().click();
	await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
	await page.goBack();
	await expectCollectionsScope(page, made);
});

test('leaving the overview gives the top bar back', { tag: '@desktop-only' }, async ({ page }) => {
	const recipe = await createRecipe(page, loadFixture(0));
	await page.goto('/?scope=collections');
	const add = page.getByRole('banner').getByRole('link', { name: 'New collection' });
	await expect(add).toBeVisible();
	await page.getByRole('banner').getByRole('link', { name: 'Lists' }).click();
	await expect(page).not.toHaveURL(/scope=/);
	await expect(add).toHaveCount(0);
	await page.goto(`/recipes/${recipe.slug}`);
	await expect(page.getByRole('heading', { level: 1, name: recipe.title })).toBeVisible();
	await expect(add).toHaveCount(0);
});

/** `count` recipes found by the returned token. */
async function manyRecipes(page: Page, count: number): Promise<string> {
	const token = uniqueToken();
	for (let i = 0; i < count; i++) {
		await createRecipe(page, { ...loadFixture(i % 3), title: `${token} R${i}` });
	}
	return token;
}
const recipeCards = (page: Page) => page.locator('main article[data-card]:not(.collection-card)');
const pick = (page: Page, name: 'Recipes' | 'Collections') =>
	scopeSwitch(page).getByRole('radio', { name }).click();
const loadMore = (page: Page) => page.getByRole('button', { name: 'Load more', exact: true });

test('"Load more" after Back from the collections keeps the place', async ({ page }) => {
	const token = await manyRecipes(page, 26);
	await page.goto(`/?q=${token}`);
	await expect(recipeCards(page)).toHaveCount(24);
	await pick(page, 'Collections');
	await expect(recipeCards(page)).toHaveCount(0);
	await page.goBack();
	await expect(recipeCards(page)).toHaveCount(24);
	await loadMore(page).scrollIntoViewIfNeeded();
	const y = () => page.evaluate(() => scrollY);
	await expect.poll(y).toBeGreaterThan(200);
	await page.evaluate(() => document.fonts.ready);
	await frames(page);
	const place = await y();
	await loadMore(page).click();
	await expect(recipeCards(page)).toHaveCount(26);
	await frames(page, 4);
	expect(Math.abs((await y()) - place)).toBeLessThan(2);
});

// Back between two lists of the page, which stays mounted: the router puts
// the scroll back over the list being left, too short to hold it.
// Desktop: a phone's Recipes button scrolls to the top first.
test(
	'Back to a long list of collections lands where it was left',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const token = uniqueToken();
		for (let i = 0; i < 40; i++) await createCollection(page, { title: `${token} ${i}` });
		await page.goto(`/?scope=collections&q=${token}`);
		await loadMore(page).click();
		await expect(cards(page)).toHaveCount(40);
		const y = () => page.evaluate(() => scrollY);
		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
		await expect.poll(y).toBeGreaterThan(600);
		const place = await y();
		const link = page.getByRole('navigation').getByRole('link', { name: 'Recipes', exact: true });
		// Clicked in the page: the click scrolls nothing into view.
		await link.first().evaluate((el: HTMLElement) => el.click());
		await expect(recipeCards(page).first()).toBeVisible();
		await search(page, token);
		await expect(recipeCards(page)).toHaveCount(0);
		await page.goBack();
		await expect(cards(page)).toHaveCount(40);
		await expect.poll(async () => Math.abs((await y()) - place)).toBeLessThan(2);
	}
);

for (const way of ['"Load more"', 'the checked segment']) {
	test(`after a failed switch ${way} brings the first collections`, async ({ page }) => {
		const token = await manyRecipes(page, 26);
		await createCollection(page, { title: `${token} Da` });
		await page.goto(`/?q=${token}`);
		await expect(recipeCards(page)).toHaveCount(24);
		await page.route('**/api/v1/collections*', (route) => route.abort());
		await pick(page, 'Collections');
		await expect(page.getByText(/^The collections could not be loaded/).first()).toBeVisible();
		await page.unroute('**/api/v1/collections*');
		if (way === '"Load more"') await loadMore(page).click();
		else await pick(page, 'Collections');
		await expect(cards(page)).toHaveCount(1);
		await expect(recipeCards(page)).toHaveCount(0);
		await expect(page).not.toHaveURL(/page=/);
	});
}

for (const scope of ['recipes', 'collections'] as const) {
	for (const way of ['Load more', 'Try again']) {
		test(`after a failed search "${way}" brings its first page: ${scope}`, async ({ page }) => {
			const token = uniqueToken();
			const make = (title: string) =>
				scope === 'recipes'
					? createRecipe(page, { ...loadFixture(1), title })
					: createCollection(page, { title });
			for (let i = 0; i < 26; i++) await make(`${token} ${i}`);
			const shown = scope === 'recipes' ? recipeCards(page) : cards(page);
			const url = scope === 'recipes' ? RECIPES : COLLECTIONS;
			await page.goto(`/?scope=${scope}&q=${token}`);
			await expect(shown).toHaveCount(24);
			await page.route(url, (route) => route.fulfill({ status: 500 }));
			const field = plate(page).locator('input').first();
			await field.fill(`${token} 25`);
			await field.press('Enter');
			const alert = page.locator('main').getByRole('alert');
			await expect(alert).toContainText('could not be loaded');
			// The cards of the search before stay, under their own count.
			await expect(shown).toHaveCount(24);
			await expect(page.getByText('26 found', { exact: true }).first()).toBeVisible();
			await page.unroute(url);
			await page.getByRole('button', { name: way }).click();
			await expect(shown).toHaveCount(1);
			await expect(page.getByText('1 found', { exact: true }).first()).toBeVisible();
			await expect(alert).toHaveCount(0);
			await expect(page).not.toHaveURL(/page=/);
		});
	}
}

test('a search given up whose error arrives late says nothing', async ({ page }) => {
	const token = uniqueToken();
	await createRecipe(page, { ...loadFixture(1), title: `${token} Da` });
	// The refusal's body is still being read as the next search takes over.
	await page.addInitScript((late) => {
		const real = window.fetch;
		window.fetch = async (input, init) => {
			const url = String(input instanceof Request ? input.url : input);
			if (!url.includes('/api/v1/recipes?') || !url.includes(late)) return real(input, init);
			const refused = new Response(null, { status: 500 });
			refused.json = () =>
				new Promise((_, reject) =>
					Object.assign(window, { refuse: () => reject(new Error('body cut off')) })
				);
			return refused;
		};
	}, `${token}-late`);
	await page.goto('/');
	await expect(recipeCards(page).first()).toBeVisible();
	const field = plate(page).locator('input').first();
	await field.fill(`${token}-late`);
	await field.press('Enter');
	await page.waitForFunction(() => 'refuse' in window);
	await field.fill(token);
	await field.press('Enter');
	await expect(recipeCards(page)).toHaveCount(1);
	await page.evaluate(() => (window as unknown as { refuse: () => void }).refuse());
	await frames(page, 4);
	await expect(page.getByText(/^(Recipes|The collections) could not be loaded/)).toHaveCount(0);
});

test('an empty list whose switch failed leaves none of its buttons', async ({ page }) => {
	const token = uniqueToken();
	await page.goto(`/?q=${token}-none`);
	await expect(page.getByRole('heading', { name: 'Nothing found', exact: true })).toBeVisible();
	await page.route('**/api/v1/collections*', (route) => route.abort());
	await pick(page, 'Collections');
	await expect(
		page.getByRole('heading', { name: 'The collections could not be loaded.', exact: true })
	).toBeVisible();
	await expect(page.getByRole('button', { name: 'Clear search', exact: true })).toHaveCount(0);
	await page.unroute('**/api/v1/collections*');
	await page.getByRole('button', { name: 'Try again', exact: true }).click();
	await expect(page.getByRole('heading', { name: /^No collection matches/ })).toBeVisible();
});

test('picking the checked segment of a list on screen asks nothing', async ({ page }) => {
	await createCollection(page, { title: `${uniqueToken()} Da` });
	const asked: string[] = [];
	page.on('request', (request) => {
		if (/api\/v1\/collections\?/.test(request.url())) asked.push(request.url());
	});
	await page.goto('/');
	await pick(page, 'Collections');
	await expect(cards(page).first()).toBeVisible();
	await pick(page, 'Collections');
	await frames(page, 4);
	expect(asked).toHaveLength(1);
});

test('the room a held card kept does not follow into the collections', async ({ page }) => {
	const token = uniqueToken();
	const recipe = loadFixture(1);
	recipe.ingredientGroups[0].ingredients.push({
		quantity: 1,
		unit: null,
		name: `${token}nut`,
		note: null
	});
	await createRecipe(page, { ...recipe, title: `${token} Held` });
	await createCollection(page, { title: `${token} Da` });
	await page.goto(`/?ingredients=${token}nut`);
	await recipeCards(page)
		.first()
		.getByRole('button', { name: /missing/ })
		.click();
	const room = page.locator('main [data-results][style*="min-height"]');
	await expect(room).toHaveCount(1);
	await pick(page, 'Collections');
	await expect(cards(page).first()).toBeVisible();
	await expect(room).toHaveCount(0);
});

/** Every heading and note the results show from now on, each once. */
async function watchNotes(page: Page) {
	await page.evaluate(() => {
		const seen = new Set<string>();
		(window as unknown as { notes: Set<string> }).notes = seen;
		const read = () => {
			for (const el of document.querySelectorAll('main [data-results] :is(h2, h2 + p)')) {
				seen.add(el.textContent!.trim());
			}
		};
		read();
		new MutationObserver(read).observe(document.querySelector('main')!, {
			subtree: true,
			childList: true,
			characterData: true
		});
	});
}
const notes = (page: Page) =>
	page.evaluate(() => [...(window as unknown as { notes: Set<string> }).notes]);

for (const scope of ['recipes', 'collections'] as const) {
	test(`typing over a search without a hit rewrites nothing: ${scope}`, async ({ page }) => {
		const token = uniqueToken();
		await createCollection(page, { title: `${token} Da` });
		await page.goto(`/?scope=${scope}&q=${token}-none`);
		await expect(page.locator('main [data-results] h2')).toHaveCount(1);
		await watchNotes(page);
		const before = await notes(page);
		const field = plate(page).locator('input').first();
		await field.press('ControlOrMeta+a');
		await field.press('Backspace');
		await expect(
			scope === 'recipes' ? recipeCards(page).first() : cards(page).first()
		).toBeVisible();
		expect(await notes(page)).toEqual(before);
	});
}

test('a search of nothing but spaces counts and shows every collection', async ({ page }) => {
	await createCollection(page, { title: `${uniqueToken()} Da` });
	await page.goto('/?scope=collections');
	await expect(cards(page).first()).toBeVisible();
	const answer = page.waitForResponse(/api\/v1\/collections\?/);
	await collectionsField(page).fill('  ');
	await answer;
	await frames(page, 4);
	await expect(cards(page).first()).toBeVisible();
	await expect(page.getByText(/^\d+ collections?$/)).toBeVisible();
});

test('the switch is as wide in either scope', { tag: '@desktop-only' }, async ({ page }) => {
	await page.goto('/');
	const widths = () =>
		scopeSwitch(page)
			.getByRole('radio')
			.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().width));
	await expect(scopeSwitch(page).getByRole('radio', { name: 'Recipes' })).toBeChecked();
	await page.evaluate(() => document.fonts.ready.then(() => {}));
	const before = await widths();
	await pick(page, 'Collections');
	await expect(scopeSwitch(page).getByRole('radio', { name: 'Collections' })).toBeChecked();
	expect(await widths()).toEqual(before);
});

test("the author's band stays until the collections are here", async ({ page, me }) => {
	await page.goto(`/?author=${me.username}`);
	const band = page.locator('main [data-results] [data-author-band]');
	await expect(band).toBeVisible();
	let release = () => {};
	const held = new Promise<void>((done) => (release = done));
	await page.route('**/api/v1/collections*', async (route) => {
		await held;
		await route.continue();
	});
	await createCollection(page, { title: `${uniqueToken()} Da` });
	await pick(page, 'Collections');
	await expect(collectionsField(page)).toBeVisible();
	await expect(band).toBeVisible();
	// Its × (a phone's) would drop the author from the list asked for.
	await expect(band.getByRole('button')).toHaveCount(0);
	release();
	await expect(cards(page).first()).toBeVisible();
	await expect(band).toHaveCount(0);
});

for (const [width, height] of [
	[360, 780],
	[320, 640]
]) {
	test(
		`the ways out of an empty list clear the bottom bar at ${width}x${height}`,
		{ tag: '@mobile-only' },
		async ({ page }) => {
			await page.setViewportSize({ width, height });
			const token = uniqueToken();
			const main = page.getByRole('main');
			const clear = async (name: string) => {
				const last = main.locator('[data-empty]').getByText(name, { exact: true });
				await expect(last).toBeVisible();
				const bar = await page.getByRole('navigation').last().boundingBox();
				await expect
					.poll(async () => {
						const box = (await last.boundingBox())!;
						return box.y + box.height;
					})
					.toBeLessThanOrEqual(bar!.y);
			};
			await createCollection(page, { title: token });
			await page.goto(`/?q=${token}xyz`);
			await clear('Add as new recipe');
			await page.goto(`/?scope=collections&q=${token}xyz`);
			await clear('Search recipes');
			await page.route('**/api/v1/recipes?*', (route) => route.fulfill({ status: 500 }));
			await page.goto('/');
			await clear('Try again');
			await page.route('**/api/v1/collections?*', (route) => route.fulfill({ status: 500 }));
			await page.goto('/?scope=collections');
			await clear('Try again');
		}
	);
}

// The message is the failed list's own, not the scope's asked for next.
test('a failed search keeps its words while the other scope loads', async ({ page }) => {
	const token = uniqueToken();
	await createRecipe(page, { ...loadFixture(1), title: `${token} Da` });
	await page.goto(`/?q=${token}`);
	await expect(recipeCards(page)).toHaveCount(1);
	await page.route(RECIPES, (route) => route.fulfill({ status: 500 }));
	await search(page, `${token} x`);
	const alert = page.getByRole('main').getByRole('alert');
	await expect(alert).toContainText('Recipes could not be loaded.');
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	let asked = false;
	await page.route('**/api/v1/collections?*', async (route) => {
		asked = true;
		await held;
		await route.continue().catch(() => {});
	});
	// Until the skeleton covers it, so watched rather than looked for.
	const said = await page.evaluateHandle(() => {
		const said: string[] = [];
		const main = document.querySelector('main')!;
		new MutationObserver(() => {
			for (const el of main.querySelectorAll('[role="alert"]')) said.push(el.textContent!);
		}).observe(main, { subtree: true, childList: true, characterData: true });
		return said;
	});
	await pick(page, 'Collections');
	await expect.poll(() => asked).toBe(true);
	await frames(page, 4);
	expect((await said.jsonValue()).join()).not.toContain('The collections could not');
	release();
	await expect(page.getByRole('heading', { name: /^No collection matches/ })).toBeVisible();
	await expect(alert).toHaveCount(0);
});

// The notice stands over the first cards: out of sight behind the filters.
test('a failure out of sight is a toast as well', async ({ page }) => {
	await page.clock.install();
	await holdToasts(page);
	const token = uniqueToken();
	await createRecipe(page, { ...loadFixture(1), title: `${token} Da` });
	await page.goto(`/?q=${token}`);
	await expect(recipeCards(page)).toHaveCount(1);
	await page.route(RECIPES, (route) => route.fulfill({ status: 500 }));
	const toasts = page.locator('[data-sonner-toast]');
	// Typing asks after a pause of its own: with the clock standing only Enter
	// asks, and a second failure in a row would bring the toast.
	await stopClock(page);
	await search(page, `${token} x`);
	await page.clock.resume();
	await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
	await frames(page, 4);
	await expect(toasts).toHaveCount(0);
	await page.unroute(RECIPES);
	await page.getByRole('button', { name: 'Try again', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Nothing found', exact: true })).toBeVisible();
	await search(page, token);
	await expect(recipeCards(page)).toHaveCount(1);
	await page.route(RECIPES, (route) => route.fulfill({ status: 500 }));
	await plate(page)
		.getByRole('button', { name: /^Filters/ })
		.click();
	await page.getByRole('switch', { name: /favorites/i }).click();
	await expect(toasts.filter({ hasText: 'Recipes could not be loaded.' })).toBeVisible();
});

// WebKit fires no `loadingdone`, and a clamped title keeps its size.
test(
	'a long title is cut again once the web font is here',
	{ tag: ['@desktop-only', '@webkit-phone'] },
	async ({ page }) => {
		const token = uniqueToken();
		const title = `${token} ${'Qwrtzplkxv'.repeat(12)}`;
		await createCollection(page, { title });
		await page.setViewportSize({ width: 320, height: 800 });
		const release = await holdFonts(page);
		await page.goto(`/?scope=collections&q=${token}`, { waitUntil: 'commit' });
		const cut = card(page, title).locator('p[data-cut]');
		await expect(cut).toBeVisible();
		release();
		await page.evaluate(() => document.fonts.ready);
		await expect
			.poll(() =>
				cut.evaluate((el) => {
					const range = document.createRange();
					range.selectNodeContents(el);
					return new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size;
				})
			)
			.toBe(2);
	}
);

test('/collections leads to the collections and leaves no step in the history', async ({
	page
}) => {
	const token = uniqueToken();
	const collection = await createCollection(page, { title: `Short ${token}` });
	await listOnly(page, token);
	await page.goto('/lists');
	await page.goto('/collections');
	await expect(page).toHaveURL('/?scope=collections');
	await expectCollectionsScope(page, collection);
	await page.goBack();
	await expect(page).toHaveURL('/lists');
});

// The router scrolls before the recipes are back, on a page too short for the
// place: the overview scrolls there itself (`showAtOnce`).
test.describe('Back from the collections keeps the place in the recipes', () => {
	// Read only, so the places share them: in one worker, which makes them once.
	test.describe.configure({ mode: 'default' });
	let token: string;
	test.beforeAll(async ({ browser }) => {
		token = uniqueToken();
		const page = await browser.newPage();
		// One after the other: SQLite has one writer, and a burst waits past its patience.
		for (let i = 0; i < 24; i++)
			await createRecipe(page, {
				...loadFixture(i % 6),
				title: `${'Long title '.repeat(i % 4)}${token} ${i}`
			});
		for (let i = 0; i < 12; i++) await createCollection(page, { title: `${token} ${i}` });
		await page.close();
	});
	// Two in three wear a photo, upright or lying, so the cards differ in height.
	test.beforeEach(async ({ page }) => {
		await page.route(RECIPES, async (route) => {
			const response = await route.fetch();
			const list = (await response.json()) as { items: Recipe[] };
			list.items.forEach((recipe, i) => {
				if (i % 3 === 0) return;
				const [coverWidth, coverHeight] = i % 2 ? [300, 400] : [400, 300];
				Object.assign(recipe, { coverImageId: `photo${i % 2}`, coverWidth, coverHeight });
			});
			await route.fulfill({ response, json: list });
		});
		await page.route('**/images/*/photo*/**', (route) =>
			route.fulfill({
				contentType: 'image/png',
				body: route.request().url().includes('/photo1/')
					? tinyPng([200, 120, 40], 300, 400)
					: tinyPng([200, 120, 40], 400, 300)
			})
		);
	});

	for (const place of [500, 600, 700, 800]) {
		test(`left at ${place}`, { tag: '@desktop-only' }, async ({ page }) => {
			await page.setViewportSize({ width: 1440, height: 900 });
			await page.emulateMedia({ reducedMotion: 'no-preference' });
			await page.goto(`/?q=${token}`);
			await expect(recipeCards(page)).toHaveCount(24);
			await scopeSwitch(page).getByRole('radio', { name: 'Collections' }).click();
			await expect(card(page, `${token} 0`)).toBeVisible();
			// The recipes are gone once their dissolve ends: counted before, the
			// leaving cards pass for those Back brings.
			await expect(recipeCards(page)).toHaveCount(0);
			await page.goBack();
			await expect(recipeCards(page)).toHaveCount(24);
			const y = () => page.evaluate(() => scrollY);
			// The plate still folds open for the recipes and moves the page with it.
			await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
			await page.evaluate((to) => window.scrollTo(0, to), place);
			await expect.poll(y).toBe(place);
			await page.goForward();
			await expect(card(page, `${token} 0`)).toBeVisible();
			await expect(recipeCards(page)).toHaveCount(0);
			await page.goBack();
			await expect(recipeCards(page)).toHaveCount(24);
			await frames(page, 6);
			expect(await y()).toBe(place);
		});
	}
});

// Motion on, for the photo's fade: read before the card knew its photo was
// there, the style faded in once more what had just been on screen.
test(
	'back from the collections the photos are there at once',
	{ tag: '@webkit-phone' },
	async ({ page }) => {
		const token = uniqueToken();
		for (let i = 0; i < 6; i++) {
			const recipe = await createRecipe(page, {
				...loadFixture(i),
				title: `Seen ${i} ${token}`,
				tags: [token]
			});
			if (i % 2) await uploadImage(page, recipe.id, tinyPng([200, 120, 40], 400, 300));
		}
		await createCollection(page, { title: `${token} Seen` });
		await page.emulateMedia({ reducedMotion: 'no-preference' });
		await page.goto(`/?q=${token}`);
		const photos = recipeCards(page).locator('[data-cover] img');
		await expect(photos).toHaveCount(3);
		await expect
			.poll(() =>
				photos.evaluateAll((all) =>
					all.every(
						(img) => (img as HTMLImageElement).complete && getComputedStyle(img).opacity === '1'
					)
				)
			)
			.toBe(true);
		await scopeSwitch(page).getByRole('radio', { name: 'Collections' }).click();
		await expect(card(page, token)).toBeVisible();
		await expect(photos).toHaveCount(0);
		// A photo that fades in announces it, however briefly it does.
		await page.evaluate(() => {
			const w = window as unknown as { faded: number };
			w.faded = 0;
			document.addEventListener('transitionrun', (event) => {
				if ((event.target as Element).matches('main [data-cover] img')) w.faded++;
			});
		});
		await scopeSwitch(page).getByRole('radio', { name: 'Recipes' }).click();
		await expect(photos).toHaveCount(3);
		for (const photo of await photos.all()) await expect(photo).toHaveCSS('opacity', '1');
		await frames(page);
		const faded = await page.evaluate(() => (window as unknown as { faded: number }).faded);
		expect(faded).toBe(0);
	}
);
