import type { Locator, Page } from '@playwright/test';
import {
	type Caller,
	cards,
	columnCount,
	createRecipe,
	createUser,
	expect,
	fixtureCount,
	frames,
	isPhone,
	loadFixture,
	openList,
	plate,
	searchField,
	sideways,
	signInAs,
	starRecipe,
	stopClock,
	test,
	tinyPng,
	uniqueToken,
	uploadImage
} from './helpers';

/** Opens the overview with one card of everybody's list, for a test about the
 * search field alone: a full page of cards costs a busy machine seconds. */
async function openField(page: Page, query = '') {
	await page.route('**/api/v1/recipes?*', (route) => {
		const url = new URL(route.request().url());
		url.searchParams.set('limit', '1');
		return route.continue({ url: url.href });
	});
	await openList(page, '', query);
}

test.describe('ingredient search', () => {
	// Each letter dropped the answer to the one before, so on a slow connection
	// no name came in until the typing stopped. The empty text's names, which
	// stand in for the first letters, came too late asked as the field opened.
	test('names come in while someone types, however late', async ({ page }) => {
		const names: Record<string, string[]> = {
			'': ['Mehl', 'Karotte'],
			k: ['Kakao', 'Karotte'],
			ka: ['Karotte', 'Kapern'],
			kar: ['Karotte', 'Karamell'],
			m: ['Mehl']
		};
		const answer: Record<string, () => void> = {};
		const first = page.waitForResponse(
			(r) => r.url().includes('/api/v1/ingredients?') && !new URL(r.url()).searchParams.get('q')
		);
		await page.route('**/api/v1/ingredients?*', async (route) => {
			const q = new URL(route.request().url()).searchParams.get('q')!;
			if (q) await new Promise<void>((done) => (answer[q] = done));
			const items = names[q].map((name) => ({ name, key: name, count: 1, also: [] }));
			await route.fulfill({ json: { items } }).catch(() => {});
		});
		await openField(page);
		await (await first).finished();
		const field = searchField(page);
		await field.click();
		const add = page
			.getByRole('listbox', { name: 'Suggestions' })
			.getByRole('group', { name: 'Add ingredient' })
			.getByRole('option');
		const answered = async (q: string) => {
			const done = page.waitForResponse((r) => {
				const { pathname, searchParams } = new URL(r.url());
				return pathname === '/api/v1/ingredients' && searchParams.get('q') === q;
			});
			answer[q]();
			await (await done).finished();
			await frames(page);
		};
		// A pause after each letter on the page's clock, so each is asked for:
		// a run of keys asks for its end.
		await page.clock.install();
		await stopClock(page);
		for (const key of 'kar') {
			await field.press(key);
			await page.clock.runFor(1000);
		}
		await page.clock.resume();
		await expect.poll(() => Object.keys(answer)).toEqual(['k', 'ka', 'kar']);
		await expect(add).toHaveText([/Karotte/]);
		// Of an earlier letter's names, those that hold the text.
		await answered('k');
		await expect(add).toHaveText([/Karotte/]);
		await answered('kar');
		await expect(add).toHaveText([/Karotte/, /Karamell/]);
		// An earlier letter's answer comes last and changes nothing.
		await answered('ka');
		await expect(add).toHaveText([/Karotte/, /Karamell/]);
		// Another word keeps none of them, and its late answer changes nothing.
		await field.fill('m');
		await expect(add).toHaveText([/Mehl/]);
		await expect.poll(() => 'm' in answer).toBe(true);
		await field.fill('kar');
		await answered('m');
		await expect(add).toHaveText([/Karotte/, /Karamell/]);
	});

	// Every key asked the server: "karotte" was seven requests for one list.
	test('a run of keys asks for the text it ends on', async ({ page }) => {
		const asked: string[] = [];
		await page.route('**/api/v1/ingredients?*', (route) => {
			const q = new URL(route.request().url()).searchParams.get('q')!;
			if (q) asked.push(q);
			const items = [{ name: 'Karotte', key: 'karotte', count: 1, also: [] }];
			return route.fulfill({ json: { items } });
		});
		await openField(page);
		const field = searchField(page);
		await field.click();
		// The page's clock stands still, so the keys are one run under any load.
		await page.clock.install();
		await stopClock(page);
		await field.pressSequentially('karotte');
		await page.clock.runFor(150);
		await expect.poll(() => asked).toEqual(['karotte']);
		// After a pause the next text is asked at once.
		await page.clock.runFor(1000);
		await field.press('n');
		await page.clock.runFor(10);
		await expect.poll(() => asked).toEqual(['karotte', 'karotten']);
	});

	// A reload asked once per chip for what the most used names already say.
	test(
		'chips among the most used names ask for nothing of their own',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			const asked: string[] = [];
			await page.route('**/api/v1/ingredients?*', (route) => {
				asked.push(new URL(route.request().url()).searchParams.get('q')!);
				return route.fulfill({
					json: {
						items: [
							{ name: 'Zwiebel', key: 'zwiebel', count: 7, also: ['Frühlingszwiebeln'] },
							{ name: 'Gurke', key: 'gurke', count: 5, also: ['Salatgurke'] }
						]
					}
				});
			});
			await openField(page, 'ingredients=Zwiebel&ingredients=Gurke');
			for (const [name, also] of [
				['Zwiebel', 'Frühlingszwiebeln'],
				['Gurke', 'Salatgurke']
			])
				await expect(
					page.getByRole('button', { name: `Remove ${name}` })
				).toHaveAccessibleDescription(`Also covers: ${also}`);
			expect(asked).toEqual(['']);
		}
	);

	// The empty text's names cost the server the most, and the overview needs
	// them on every visit.
	test('the most used names are asked for once', async ({ page }) => {
		const name = uniqueToken();
		const { slug } = await createRecipe(page, { ...loadFixture(1), title: `Pie ${name}` });
		let asked = 0;
		page.on('request', (r) => {
			const { pathname, searchParams } = new URL(r.url());
			if (pathname === '/api/v1/ingredients' && !searchParams.get('q')) asked++;
		});
		await openList(page, name);
		await cards(page).first().click();
		await expect(page).toHaveURL(new RegExp(`/recipes/${slug}`));
		await page.goBack();
		await expect(cards(page)).toHaveCount(1);
		for (const scope of ['Collections', 'Recipes'])
			await plate(page)
				.getByRole('radiogroup', { name: 'Show' })
				.getByRole('radio', { name: scope })
				.click();
		await expect(cards(page)).toHaveCount(1);
		// The names are there: one stands in before its own answer can come.
		await page.route('**/api/v1/ingredients?*', () => {});
		await searchField(page).fill('s');
		await expect(
			page
				.getByRole('listbox', { name: 'Suggestions' })
				.getByRole('group', { name: 'Add ingredient' })
		).toBeVisible();
		expect(asked).toBe(1);
	});

	// The suggestions come from every recipe in the suite's shared database,
	// so they are pinned here; the server's own matching has its Go tests.
	const zwie = (page: Page) =>
		page.route('**/api/v1/ingredients?*', (route) =>
			route.fulfill({
				json: {
					items: [
						{ name: 'Zwiebel', key: 'zwiebel', count: 7, also: ['Frühlingszwiebeln'] },
						{ name: 'Zwieback', key: 'zwieback', count: 2, also: [] }
					]
				}
			})
		);
	test(
		'picks ingredients as chips in the search field',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			await zwie(page);
			await openField(page);
			const field = searchField(page);
			await field.fill('zwie');
			const list = page.getByRole('listbox', { name: 'Suggestions' });
			const add = list.getByRole('group', { name: 'Add ingredient' });
			await expect(add.getByRole('option').first()).toHaveText(
				/^\s*Zwiebel\s*also: Frühlingszwiebeln\s*7$/
			);
			// Nothing is highlighted until an arrow key is pressed.
			await expect(field).not.toHaveAttribute('aria-activedescendant');
			await expect(list.getByRole('option', { selected: true })).toHaveCount(0);

			// The dropdown hangs from the plate's field line, at exactly the
			// plate's width.
			await expect
				.poll(async () => {
					const frame = (await list.locator('../..').boundingBox())!;
					const box = (await plate(page).boundingBox())!;
					return Math.max(Math.abs(frame.width - box.width), Math.abs(frame.x - box.x));
				})
				.toBeLessThanOrEqual(1);

			// The text row comes first, Zwiebel second.
			await field.press('ArrowDown');
			await field.press('ArrowDown');
			await field.press('Enter');
			await expect(page).toHaveURL(/ingredients=zwiebel/i);
			await expect(field).toHaveValue('');
			const chip = page.getByRole('button', { name: 'Remove Zwiebel', exact: true });
			await expect(chip).toBeVisible();
			await expect(chip).toHaveAccessibleDescription('Also covers: Frühlingszwiebeln');
		}
	);

	test(
		'a chip is not suggested again, and Backspace or its ✕ takes it out',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			await zwie(page);
			await openField(page, 'ingredients=Zwiebel');
			const field = searchField(page);
			const list = page.getByRole('listbox', { name: 'Suggestions' });
			const add = list.getByRole('group', { name: 'Add ingredient' });
			const chip = page.getByRole('button', { name: 'Remove Zwiebel', exact: true });
			await expect(chip).toBeVisible();
			await field.fill('zwie');
			await expect(add.getByRole('option')).toHaveText([/^\s*Zwieback/]);

			await field.fill('');
			await field.press('Backspace');
			await expect(chip).toHaveCount(0);
			await expect(page).not.toHaveURL(/ingredients=/);

			// A chip's ✕ hands the focus to the field, without opening the list.
			await field.fill('zwie');
			await field.press('ArrowDown');
			await field.press('ArrowDown');
			await field.press('Enter');
			await chip.click();
			await expect(chip).toHaveCount(0);
			await expect(field).toBeFocused();
			await expect(list).toHaveCount(0);
		}
	);

	// Ingredient suggestions land late, between the text row and the tags.
	// A highlight the arrow keys put on a tag stays on that tag, and an
	// earlier word's suggestions never stand under a later one.
	test(
		'keeps the highlight and drops stale suggestions as ingredients land',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			const token = uniqueToken();
			const tag = `${token}tag`;
			await createRecipe(page, { ...loadFixture(1), title: `Late ${token}`, tags: [tag] });
			let release = () => {};
			const released = new Promise<void>((resolve) => (release = resolve));
			// A later word's answer never comes while the test runs.
			let releaseLater = () => {};
			const later = new Promise<void>((resolve) => (releaseLater = resolve));
			await page.route('**/api/v1/ingredients?*', async (route) => {
				const q = new URL(route.request().url()).searchParams.get('q');
				// The first word waits for the test.
				await (q === token ? released : later);
				await route
					.fulfill({
						json: { items: [{ name: `${token}onion`, key: `${token}onion`, count: 1, also: [] }] }
					})
					.catch(() => {});
			});
			await openField(page);
			const field = searchField(page);
			const list = page.getByRole('listbox', { name: 'Suggestions' });
			const add = list.getByRole('group', { name: 'Add ingredient' });

			await field.fill(token);
			await expect(list.getByRole('option')).toHaveCount(2);
			await field.press('ArrowDown');
			await field.press('ArrowDown');
			release();
			await expect(add.getByRole('option')).toHaveCount(1);
			await field.press('Enter');
			await expect(page).toHaveURL(new RegExp(`tags=${tag}`));
			await expect(page).not.toHaveURL(/ingredients=/);

			await field.fill(token);
			await expect(add.getByRole('option')).toHaveCount(1);
			await field.fill(`${token}x`);
			await expect(add).toHaveCount(0);
			releaseLater();
		}
	);
	// Every German sample recipe, the demo's own, behind a tag of the test's
	// own so other tests' recipes stay out of the grid, read by an account
	// that reads German; more than the set repeats it. A test about a few
	// cards names their samples: WebKit draws every card of a full kitchen on
	// the CPU, up to a second a frame. Returns the tag.
	async function kitchen(
		page: Page,
		owner: Caller,
		samples: number | number[] = fixtureCount('de'),
		extra: string[] = [],
		photo?: Buffer
	): Promise<string> {
		const token = uniqueToken();
		const chosen = typeof samples === 'number' ? [...Array(samples).keys()] : samples;
		for (const [i, sample] of chosen.entries()) {
			const recipe = loadFixture(sample % fixtureCount('de'), 'de');
			const made = await createRecipe(
				page,
				{
					...recipe,
					tags: [token, ...extra]
				},
				{ verbatim: true }
			);
			// Every other one, so the grid holds photo and text cards.
			if (photo && i % 2) await uploadImage(page, made.id, photo);
		}
		const username = `koch${token}`;
		await createUser(owner, { username, locale: 'de' });
		await signInAs(page, username);
		return token;
	}
	const LONG_NAME = 'Alter dunkler Balsamico-Rotweinessig aus dem Steinkrug vom Wochenmarkt';
	/** A recipe with Zwiebel that misses `names` once Zwiebel is searched for. */
	const missing = (page: Page, title: string, tag: string, names: string[]) =>
		createRecipe(
			page,
			{
				...loadFixture(12, 'de'),
				title,
				tags: [tag],
				ingredientGroups: [
					{
						name: null,
						ingredients: ['Zwiebel', ...names].map((name) => ({
							quantity: 1,
							unit: 'EL',
							name,
							note: null
						}))
					}
				],
				steps: []
			},
			{ verbatim: true }
		);
	// The page clock of the tests that drive the app's timers: installed
	// at START, paused at PAUSED once the page has loaded.
	const START = new Date('2026-03-02T09:00:00Z');
	const PAUSED = new Date('2026-03-02T09:05:00Z');
	// A tick's re-sort waits 0.9 s for the next tick.
	const RESORT_WAIT = 1_000;
	const card = (page: Page, title: string) =>
		page.getByRole('main').getByRole('article', { name: title, exact: true });
	const general = (page: Page) => page.getByRole('group', { name: 'Schon zu Hause', exact: true });
	const field = (page: Page) => page.getByRole('combobox', { name: 'Rezepte durchsuchen' });
	async function addChip(page: Page, typed: string, name: string) {
		await field(page).fill(typed);
		const add = page
			.getByRole('listbox', { name: 'Vorschläge' })
			.getByRole('group', { name: 'Zutat hinzufügen' });
		await add
			.getByRole('option', { name: new RegExp(`^${name}`) })
			.first()
			.click();
	}
	// The row's label: what it is for, and the ticks to clear, open from it.
	const label = (page: Page) =>
		page.locator('[data-tick-row]').getByRole('button', { name: /^Schon zu Hause/ });
	const popup = (page: Page) => page.getByRole('dialog', { name: 'Was ist das?' });
	/** A pill of the resting row by its name. */
	const pill = (page: Page, name: string) =>
		general(page).getByRole('button', { name, exact: true });
	/** Opens the resting row, which the fixture's many items always crowd. */
	async function openRow(page: Page) {
		await page
			.locator('[data-tick-row]')
			.getByRole('button', { name: /^\+\d+ weitere/ })
			.click();
	}
	/** "Clear ticks", reached through the label's popup. */
	async function clearTicks(page: Page) {
		await label(page).click();
		await popup(page).getByRole('button', { name: 'Haken entfernen' }).click();
	}
	const haveParam = (page: Page) => new URL(page.url()).searchParams.getAll('have').join(',');
	// "Done", over once the cards let go of the heights the focus froze.
	async function done(page: Page) {
		await page.getByRole('button', { name: 'Fertig', exact: true }).click();
		await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toHaveCount(0);
		await expect
			.poll(() =>
				page
					.locator('main [data-card]')
					.evaluateAll((all) => all.filter((el) => (el as HTMLElement).style.minHeight).length)
			)
			.toBe(0);
	}
	// Ticks a focused card's pill and waits until the tick shows and the
	// page has drawn it. The pointer stays on the pill, in the sheet over
	// the cards, so it lifts no card.
	async function tickPill(page: Page, pill: Locator) {
		await pill.click();
		await expect(pill).toHaveAttribute('aria-pressed', 'true');
		await frames(page);
	}
	// How far the page runs on under its last card.
	const tail = (page: Page) =>
		page.evaluate(() => {
			const cards = [...document.querySelectorAll('main [data-card]')];
			const last = Math.max(...cards.map((el) => el.getBoundingClientRect().bottom));
			return Math.round(document.documentElement.scrollHeight - scrollY - last);
		});
	// Scrolls to the page's end and names the card lowest on it.
	const lastCard = (page: Page) =>
		page.evaluate(() => {
			window.scrollTo(0, document.documentElement.scrollHeight);
			const cards = [...document.querySelectorAll('main [data-card]')];
			const bottom = (el: Element) => el.getBoundingClientRect().bottom;
			const last = cards.reduce((a, b) => (bottom(b) > bottom(a) ? b : a));
			return last.querySelector('h3')!.textContent!.trim();
		});
	// The missing line drops the names it has no room for, which changes the
	// height of its card and of the list in the pass that measures it: either
	// one watched there is a "ResizeObserver loop" in WebKit.
	for (const held of [false, true])
		test(
			`a new card width${held ? ' under a held card' : ''} fits the missing lines without a ResizeObserver loop`,
			{ tag: ['@webkit-phone', '@mobile-only'] },
			async ({ page, owner }) => {
				const token = await kitchen(page, owner, [12]);
				// Its second name takes two lines on a wide card and four on a
				// narrow one, so it goes and the line is one line high: only a
				// name that long makes the line shorter than the layout had it.
				await missing(page, 'Essigzwiebeln', token, ['Salz', LONG_NAME]);
				await page.addInitScript(() => {
					const w = window as unknown as { loops: number };
					w.loops = 0;
					window.addEventListener('error', (event) => {
						if (event.message.includes('ResizeObserver loop')) w.loops++;
					});
				});
				await openList(page, token, `tags=${token}&ingredients=Zwiebel`);
				await expect.poll(() => columnCount(page)).toBe(2);
				// Held, the page watches the card's place too.
				if (held) {
					await card(page, 'Kartoffelsalat').getByRole('button', { name: /fehl/ }).click();
					await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toBeVisible();
				}
				for (const [name, columns] of [
					['Eine pro Reihe', 1],
					['Zwei pro Reihe', 2]
				] as const) {
					await page.getByRole('radio', { name }).filter({ visible: true }).click();
					await expect.poll(() => columnCount(page), name).toBe(columns);
					await frames(page, 3);
				}
				const loops = await page.evaluate(() => (window as unknown as { loops: number }).loops);
				expect(loops).toBe(0);
			}
		);

	// A held card keeps its column only as long as the columns are the same:
	// kept over a new card size, the old columns left the new ones empty.
	test(
		'a card size picked while a card is held fills every column',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await page.setViewportSize({ width: 1440, height: 900 });
			await openList(page, token, `tags=${token}&ingredients=Zwiebel`);
			await card(page, 'Kartoffelsalat').getByRole('button', { name: /fehl/ }).click();
			await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toBeVisible();
			for (const [size, columns] of [
				['Große Karten', 3],
				['Kleine Karten', 5],
				['Große Karten', 3]
			] as const) {
				await page.getByRole('radio', { name: size }).click();
				await expect.poll(() => columnCount(page), size).toBe(columns);
				// Held at a height of their own: taken before their lines had
				// broken anew, it left a gap at their foot.
				const spare = () =>
					page.locator('main [data-card][style*="min-height"]').evaluateAll((all) =>
						(all as HTMLElement[]).map((el) => {
							const held = el.style.minHeight;
							const { height } = el.getBoundingClientRect();
							el.style.minHeight = '';
							const own = el.getBoundingClientRect().height;
							el.style.minHeight = held;
							return Math.round(height - own);
						})
					);
				await expect.poll(async () => (await spare()).length, size).toBeGreaterThan(0);
				expect(Math.max(...(await spare())), size).toBeLessThanOrEqual(1);
			}
		}
	);

	// Ticking shortens the focused card and the ones around it; the masonry
	// would move it to another column, a section above it would shrink. The
	// layout is frozen while a card is focused, so nothing moves under the
	// reader's eye. A missing line still rewraps inside its frozen card,
	// and Chromium's scroll anchoring, anchored in such a card, would
	// scroll the page by a line. WebKit holds the card on
	// the native `grid-lanes` path.
	// Focuses a card on the list on screen and ticks its pills, checking
	// after each that the card has not moved. A narrow screen folds the row
	// to two lines behind "+N more", which shows three pills, ticked ones
	// first; there the test ticks the three that show, each picked once the
	// last tick has drawn, and six in a wide row. Every pill shrinks the same
	// missing line: the rest would prove nothing new.
	async function tickHolding(page: Page, title: string) {
		const box = card(page, title);
		// Mid-screen: the page can scroll both ways to hold it, and the stamp
		// is clear of the sticky search row.
		await box.evaluate((el) => el.scrollIntoView({ block: 'center' }));
		await box.getByRole('button', { name: /fehl/ }).click();
		const group = page.getByRole('group', { name: `Fehlt bei ${title}` });
		const pills = group.locator('button[aria-pressed]');
		await expect(pills.first()).toBeVisible();
		const narrow = page.viewportSize()!.width < 768;
		// A folded row has hidden what it cannot show once "+N more" is up.
		if (narrow) {
			await expect(
				page.locator('[data-tick-row]').getByRole('button', { name: /^\+\d+ weitere/ })
			).toBeVisible();
		}
		// Off the card, whose hover lift would move its box.
		await page.mouse.move(0, 0);
		await frames(page);
		const ticks = narrow ? 3 : 6;
		const next = group.locator('button[aria-pressed="false"]').filter({ visible: true }).first();
		// The card's place once the last change is drawn.
		const place = async () => {
			await frames(page);
			return (await box.boundingBox())!;
		};
		const at = await place();
		const moves: string[] = [];
		for (let i = 0; i < ticks; i++) {
			const key = (await next.getAttribute('data-key'))!;
			const pill = group.locator(`button[data-key="${key}"]`);
			await pill.click();
			await expect(pill).toHaveAttribute('aria-pressed', 'true');
			const now = await place();
			if (Math.abs(now.x - at.x) > 1 || Math.abs(now.y - at.y) > 1) {
				moves.push(`${key}: ${at.x},${at.y} -> ${now.x},${now.y}`);
			}
		}
		expect(moves).toEqual([]);
	}

	test(
		'ticking all a recipe misses says so and adds no history entry',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner, [12, 10]);
			await openList(page, token, `tags=${token}`);
			await addChip(page, 'kartoff', 'Kartoffel');
			await addChip(page, 'zwieb', 'Zwiebel');
			// Both chips used reads "with all", not "2 of 2".
			await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText([
				'Mit allen 2 Zutaten · 1 Treffer',
				'Mit 1 von 2 Zutaten · 1 Treffer'
			]);
			const salad = card(page, 'Kartoffelsalat');
			await salad.getByRole('button', { name: '6 fehlen' }).click();
			const pills = page
				.getByRole('group', { name: 'Fehlt bei Kartoffelsalat', exact: true })
				.locator('button[aria-pressed]');
			await expect(pills).toHaveCount(6);
			for (const pill of await pills.all()) {
				await pill.click();
				await expect(pill).toHaveAttribute('aria-pressed', 'true');
			}
			await expect(salad.getByRole('button', { name: 'Alles da' })).toBeVisible();
			await page.getByRole('button', { name: 'Fertig', exact: true }).click();
			await expect(general(page)).toBeVisible();
			await expect(salad.getByRole('button', { name: 'Alles da' })).toBeVisible();
			await expect.poll(() => haveParam(page).split(',')).toHaveLength(6);
			// The ticks replaced the history entry instead of adding one each.
			await page.goBack();
			await expect(page).not.toHaveURL(/have=/);
		}
	);

	// Wide, the whole kitchen: with fewer cards none was moved even without the
	// hold. A phone's two columns move with four.
	for (const [width, title, samples] of [
		[1440, 'Rinderrouladen', undefined],
		[360, 'Rinderrouladen', [12, 1, 3, 10]],
		[360, 'Sauerbraten', [12, 1, 3, 10]]
	] as const) {
		test(
			`a focused card holds still, x and y, through the ticks: ${title} at ${width}px`,
			{ tag: width < 768 ? ['@desktop-only', '@webkit-phone'] : '@desktop-only' },
			async ({ page, owner }) => {
				const token = await kitchen(page, owner, samples && [...samples]);
				await page.setViewportSize({ width, height: width < 768 ? 780 : 900 });
				await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
				await tickHolding(page, title);
			}
		);
	}

	// A stamp at the top of the page, where the page cannot scroll up to
	// make up for it: the focused sheet is shorter than the general row,
	// so the list closes up under it to the section rhythm (`md:mt-9`)
	// and the card never sinks.
	test(
		'a stamp at the top never sinks the card',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await page.setViewportSize({ width: 1440, height: 900 });
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			const articles = page.getByRole('main').getByRole('article');
			await expect(articles).toHaveCount(14);
			await page.evaluate(() => document.fonts.ready);
			await frames(page);
			const first = articles.first();
			const before = (await first.boundingBox())!.y;
			await first.getByRole('button', { name: /fehl/ }).click();
			await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toBeVisible();
			await page.mouse.move(0, 0);
			await frames(page);
			expect((await first.boundingBox())!.y).toBeLessThanOrEqual(before + 1);
			await expect
				.poll(() =>
					page.evaluate(() => {
						const row = document.querySelector('[data-tick-row]')!;
						const gap =
							row.nextElementSibling!.getBoundingClientRect().top -
							row.getBoundingClientRect().bottom;
						return Math.abs(gap - 36);
					})
				)
				.toBeLessThanOrEqual(1);
		}
	);

	// The room a focus keeps under the list comes from the screen: taken
	// from the results' height, which holds that room already, every stamp
	// stacked it again. "Done" lets go of it in the re-sort's glide, also
	// where the screen shows it, so no band of nothing stays at the end.
	test(
		'focused cards never stretch the page past the list',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner, [12, 3, 1, 10, 6, 8]);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			await expect(page.getByRole('main').getByRole('article')).toHaveCount(6);
			const margin = await tail(page);
			for (const title of ['Kartoffelsalat', 'Sauerbraten', 'Rinderrouladen', 'Frikadellen']) {
				await card(page, title).getByRole('button', { name: /fehl/ }).click();
				await page
					.getByRole('group', { name: `Fehlt bei ${title}` })
					.getByRole('button')
					.first()
					.click();
			}
			// Down to the page's end, into the room the stamps keep, and "Done".
			await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
			await done(page);
			await expect.poll(() => tail(page)).toBeLessThanOrEqual(margin + 1);
		}
	);

	// A re-sort that fails brings no list to let go in, so the held layout
	// and the room go on their own: the card let go of at the page's end
	// stays in view. How it glides there is the `motion` project's.
	test('a card let go of with Done stays in view when its re-sort fails', async ({
		page,
		owner
	}) => {
		const token = await kitchen(page, owner);
		await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
		await expect(page.getByRole('main').getByRole('article')).toHaveCount(14);
		const margin = await tail(page);
		const name = await lastCard(page);
		const box = card(page, name);
		await box.getByRole('button', { name: /fehl/ }).click();
		await tickPill(
			page,
			page
				.getByRole('group', { name: `Fehlt bei ${name}` })
				.getByRole('button')
				.first()
		);
		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
		await page.route(/\/api\/v1\/recipes\?.*\bhave=/, (route) =>
			route.fulfill({ status: 500, body: '{}' })
		);
		await done(page);
		await expect(
			page.getByText('Rezepte konnten nicht geladen werden.', { exact: true })
		).toBeVisible();
		await expect.poll(() => tail(page)).toBeLessThanOrEqual(margin + 1);
		await expect(box).toBeInViewport();
	});

	// Over a search that failed, "Done" asks for that search's list, not for
	// a re-sort: the room under the held card still stays until it is here.
	test('a card let go of with Done holds its place over a failed search', async ({
		page,
		owner
	}) => {
		const token = await kitchen(page, owner);
		await page.clock.install({ time: START });
		await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
		await expect(page.getByRole('main').getByRole('article')).toHaveCount(14);
		const lists = '**/api/v1/recipes?*';
		await page.route(lists, (route) => route.fulfill({ status: 500, body: '{}' }));
		await field(page).fill('Kartoffelsalat');
		await field(page).press('Enter');
		await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
		await page.unroute(lists);
		const name = await lastCard(page);
		const box = card(page, name);
		await box.getByRole('button', { name: /fehl/ }).click();
		await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toBeVisible();
		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
		await page.mouse.move(0, 0);
		await frames(page);
		// The paused clock keeps the old cards up: the skeleton comes after 0.3 s.
		await page.clock.pauseAt(PAUSED);
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		await page.route(lists, async (route) => {
			await held;
			await route.continue().catch(() => {});
		});
		const from = (await box.boundingBox())!.y;
		const asked = page.waitForRequest(lists);
		await page.getByRole('button', { name: 'Fertig', exact: true }).press('Enter');
		await asked;
		await page.clock.runFor(100);
		expect(Math.abs((await box.boundingBox())!.y - from)).toBeLessThanOrEqual(2);
		release();
	});

	// "Done" keeps the card it lets go of where it is on screen, unless that
	// takes room below the last card: the room goes with the re-sort, and the
	// card moves down with the page's end. Anchored to a card, Chromium's
	// scroll anchoring would make up for the row's new height a second time
	// (Sauerbraten, Maultaschen). The last card is let go of from the page's
	// end, inside the room its focus kept. The glide is the `motion` project's.
	// One test per card: three page loads in one test outran its time.
	for (const title of ['Sauerbraten', 'Maultaschen in der Brühe', '']) {
		test(`a card let go of with Done holds its place, or moves down with the end: ${title || 'the last card'}`, async ({
			page,
			isMobile,
			owner
		}) => {
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			await expect(page.getByRole('main').getByRole('article')).toHaveCount(14);
			const margin = await tail(page);
			const atEnd = title === '';
			const name = atEnd ? await lastCard(page) : title;
			const box = card(page, name);
			await box.scrollIntoViewIfNeeded();
			if (!isMobile && !atEnd) await page.evaluate(() => window.scrollBy(0, 150));
			await box.getByRole('button', { name: /fehl/ }).click();
			await tickPill(
				page,
				page
					.getByRole('group', { name: `Fehlt bei ${name}` })
					.getByRole('button')
					.first()
			);
			if (atEnd) {
				await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
			}
			// Off the card, whose hover lift would move its box.
			await page.mouse.move(0, 0);
			await frames(page);
			const from = (await box.boundingBox())!;
			await done(page);
			await expect.poll(() => tail(page)).toBeLessThanOrEqual(margin + 1);
			// Where it held, or lower with the page's end. Safari scrolls by
			// whole pixels, and "Done" corrects twice (the row's new height,
			// then the re-sort), each up to a pixel off.
			await expect
				.poll(async () => {
					const to = (await box.boundingBox())!;
					const end = await page.evaluate(
						() => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1
					);
					return (end && to.y > from.y) || Math.abs(to.y - from.y) <= 2
						? 'held'
						: `${from.y} -> ${to.y}`;
				})
				.toBe('held');
		});
	}

	// "Done" while "Load more" still loads: the re-sort cut that answer off
	// and fetched only the pages already shown, so the reader's next page
	// never came.
	test(
		'Done while more cards load keeps the page Load more asked for',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner, 33);
			await openList(page, token, `tags=${token}&ingredients=Zwiebel`);
			const cards = page.getByRole('main').getByRole('article');
			await expect(cards).toHaveCount(24);
			// The next page answers once "Done" has started its re-sort.
			let release = () => {};
			const held = new Promise<void>((resolve) => (release = resolve));
			const asked = page.waitForRequest(
				(r) =>
					new URL(r.url()).pathname === '/api/v1/recipes' &&
					new URL(r.url()).searchParams.get('page') === '2'
			);
			await page.route(/\/api\/v1\/recipes\?.*\bpage=2\b/, async (route) => {
				await held;
				await route.continue().catch(() => {});
			});
			await cards.first().getByRole('button', { name: /fehl/ }).click();
			await tickPill(
				page,
				page
					.getByRole('group', { name: /^Fehlt bei / })
					.getByRole('button')
					.first()
			);
			await page.getByRole('button', { name: 'Mehr laden', exact: true }).click();
			await asked;
			await page.getByRole('button', { name: 'Fertig', exact: true }).click();
			await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toHaveCount(0);
			release();
			await expect(cards).toHaveCount(25);
			await expect(page).toHaveURL(/[?&]page=2(&|$)/);
		}
	);

	// "Load more" counts its page when it is asked for, but the address
	// names the pages on screen: a tick meanwhile wrote the next one, and a
	// reload after a failed load showed a page more than there was.
	test(
		'the address names only the pages on screen while more load',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner, 33);
			await openList(page, token, `tags=${token}&ingredients=Zwiebel`);
			await expect(page.getByRole('main').getByRole('article')).toHaveCount(24);
			let fail = () => {};
			const failing = new Promise<void>((resolve) => (fail = resolve));
			await page.route(/\/api\/v1\/recipes\?.*\bpage=2\b/, async (route) => {
				await failing;
				await route.fulfill({ status: 500, body: '{}' }).catch(() => {});
			});
			const more = page.getByRole('button', { name: 'Mehr laden', exact: true });
			await more.click();
			await pill(page, 'Salz').click();
			await expect(page).toHaveURL(/have=Salz/);
			expect(new URL(page.url()).searchParams.get('page')).toBeNull();
			fail();
			await expect(
				page.getByText('Rezepte konnten nicht geladen werden.', { exact: true })
			).toBeVisible();
			await expect(more).toBeEnabled();
			expect(new URL(page.url()).searchParams.get('page')).toBeNull();
		}
	);

	test(
		'the focus flow works from the keyboard and tells a screen reader',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			const stamp = page.getByRole('button', { name: 'Kartoffelsalat: 6 fehlen', exact: true });
			await stamp.focus();
			await page.keyboard.press('Enter');
			const pills = page
				.getByRole('group', { name: 'Fehlt bei Kartoffelsalat', exact: true })
				.getByRole('button');
			await expect(pills.first()).toBeFocused();
			await expect(
				page.locator('[aria-live="polite"]').filter({ hasText: /Fehlt bei/ })
			).toHaveText('Fehlt bei Kartoffelsalat, 6 Zutaten');
			// "Done" comes after the pills.
			await pills.last().focus();
			await page.keyboard.press('Tab');
			await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toBeFocused();

			await page.keyboard.press('Escape');
			await expect(general(page)).toBeVisible();
			await expect(stamp).toBeFocused();

			// "Done" hands the focus back to the stamp too, though it goes
			// with the row.
			await page.keyboard.press('Enter');
			await expect(pills.first()).toBeFocused();
			await page.getByRole('button', { name: 'Fertig', exact: true }).focus();
			await page.keyboard.press('Enter');
			await expect(general(page)).toBeVisible();
			await expect(stamp).toBeFocused();
		}
	);

	// A new search still under way, a re-sort is that search's list: ended by
	// the next tick or by an error, it left the old cards under the new query,
	// and "Load more" added that query's second page to them.
	for (const end of ['the next tick', 'an error']) {
		test(`a re-sort over a slow search does not pass for its list: ${end}`, async ({
			page,
			owner
		}) => {
			const token = await kitchen(page, owner, 2 * fixtureCount('de'));
			await page.clock.install({ time: START });
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			const more = page.getByRole('button', { name: 'Mehr laden', exact: true, disabled: false });
			await expect(more).toHaveCount(1);
			await openRow(page);
			// The re-sorts come when the test says so, not 0.9 s of a machine's later.
			await page.clock.pauseAt(PAUSED);
			let asked = 0;
			let release = () => {};
			const held = new Promise<void>((resolve) => (release = resolve));
			await page.route('**/api/v1/recipes?*', async (route) => {
				asked++;
				if (end === 'an error' && asked > 1) return route.fulfill({ status: 500, body: '{}' });
				await held;
				await route.continue().catch(() => {});
			});
			// Text and Enter in one task: apart, a slow machine lets the pause
			// between them send a search of its own.
			await field(page).evaluate((input: HTMLInputElement) => {
				input.value = 'Kartoffelsalat';
				input.dispatchEvent(new InputEvent('input', { bubbles: true }));
				input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
			});
			await expect.poll(() => asked).toBe(1);
			const tick = async (name: string) => {
				await pill(page, name).click();
				await expect(pill(page, name)).toHaveAttribute('aria-pressed', 'true');
			};
			await tick('Salz');
			await page.clock.runFor(RESORT_WAIT);
			await expect.poll(() => asked).toBe(2);
			if (end === 'the next tick') {
				await tick('Senf');
				// Between the tick, which ended the re-sort, and its own.
				await page.clock.runFor(100);
				await expect(more).toHaveCount(0);
				expect(asked).toBe(2);
				await page.clock.runFor(RESORT_WAIT);
				await expect.poll(() => asked).toBe(3);
				await page.clock.resume();
				release();
			} else {
				await page.clock.resume();
				await expect(page.getByRole('main').getByRole('alert')).toContainText(
					'Rezepte konnten nicht geladen werden.'
				);
				await page.unrouteAll({ behavior: 'ignoreErrors' });
				await more.click();
			}
			const titles = page.getByRole('main').getByRole('article');
			await expect(titles.first()).toHaveAccessibleName('Kartoffelsalat');
			await expect(page).toHaveURL(/q=Kartoffelsalat/);
			await expect(page).not.toHaveURL(/page=/);
			await expect(card(page, 'Sauerbraten')).toHaveCount(0);
			release();
		});
	}

	test('a tick in the general row reaches every card at once', async ({ page, owner }) => {
		const token = await kitchen(page, owner);
		await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
		const missing = page.getByRole('main').locator('[data-missing]');
		await expect(missing.filter({ hasText: 'Salz' }).first()).toBeVisible();
		// The label asks what the row is for until the first tick.
		await expect(label(page)).toHaveAccessibleName('Schon zu Hause, Was ist das?');
		// A phone folds Salz away: the row stands open.
		await openRow(page);
		const salz = pill(page, 'Salz');
		const row = page.locator('[data-tick-row]');
		// The row's height, and where its label and first pill sit.
		const place = async () => [
			(await row.boundingBox())!.height,
			(await label(page).boundingBox())!.y,
			(await general(page).locator('button[aria-pressed]').first().boundingBox())!.x
		];
		const before = await place();
		// A tick re-sorts through the list after 0.9 s; the cards change
		// before, with the list held unanswered.
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		await page.route('**/api/v1/recipes?*', async (route) => {
			await held;
			await route.continue().catch(() => {});
		});
		await salz.click();
		await expect(missing.filter({ hasText: /\bSalz\b/ })).toHaveCount(0);
		await expect(label(page)).toHaveAccessibleName('Schon zu Hause, 1 abgehakt');
		// The count takes the icon's place, the same width, so nothing in
		// the row or under it moves.
		await expect.poll(place).toEqual(before);
		await expect(page).toHaveURL(/have=Salz/);
		release();
	});

	test(
		'a tick aborts the re-sort the last one started',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await page.clock.install({ time: START });
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			await expect(general(page).getByRole('button').first()).toBeVisible();
			await page.clock.pauseAt(PAUSED);
			// The re-sort for the first tick hangs until the test ends.
			let release = () => {};
			const held = new Promise<void>((resolve) => (release = resolve));
			await page.route(/\/api\/v1\/recipes\?(?!.*\bhave=.*\bhave=).*\bhave=/, async (route) => {
				await held;
				await route.continue().catch(() => {});
			});
			const first = page.waitForRequest(
				(request) => new URL(request.url()).searchParams.getAll('have').length === 1
			);
			await pill(page, 'Salz').click();
			await page.clock.runFor(RESORT_WAIT);
			const hanging = await first;
			// At once, with the page clock standing still, not with the next
			// re-sort 0.9 s later: an answer landing in between would glide the
			// cards under the reader's next tick.
			const failed = page.waitForEvent('requestfailed', (r) => r === hanging);
			await pill(page, 'Senf').click();
			await failed;
			release();
		}
	);

	test(
		'picking a ticked ingredient makes it a chip and drops the tick',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&have=Salz&have=Senf`);
			await expect(
				general(page).getByRole('button', { name: 'Salz', exact: true })
			).toHaveAttribute('aria-pressed', 'true');
			await field(page).fill('salz');
			const option = page
				.getByRole('listbox', { name: 'Vorschläge' })
				.getByRole('option', { name: /^Salz\b/ });
			await expect(option).toContainText('abgehakt – wird zur Zutat');
			await option.click();
			await expect(page.getByRole('button', { name: 'Salz entfernen', exact: true })).toBeVisible();
			await expect(page).toHaveURL(/ingredients=Kartoffel&ingredients=Salz/);
			expect(haveParam(page)).toBe('Senf');
		}
	);

	test('clearing the ticks can be undone, and the row keeps its order', async ({ page, owner }) => {
		const token = await kitchen(page, owner);
		await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
		const pills = general(page).locator('button[aria-pressed]');
		await expect(label(page)).toBeVisible();
		// Two of the pills the folded row shows.
		const shown = pills.filter({ visible: true });
		await shown.nth(0).click();
		await shown.nth(2).click();
		await expect(pills.and(page.locator('[aria-pressed="true"]'))).toHaveCount(2);
		const before = await pills.allTextContents();
		const pressed = () =>
			pills.evaluateAll((all) => all.map((el) => el.getAttribute('aria-pressed')));
		const was = await pressed();

		await label(page).click();
		// What the row is for, and the hint, stand in the popup.
		await expect(popup(page)).toContainText('Für ein Rezept: auf der Karte');
		await popup(page).getByRole('button', { name: 'Haken entfernen' }).click();
		await expect(pills.and(page.locator('[aria-pressed="true"]'))).toHaveCount(0);
		// The popup goes with the ticks; the focus goes back to the label.
		await expect(label(page)).toBeFocused();
		// The undo is a finger's 44px tall, and a phone's toast clears the
		// nav, once it has slid in.
		const undo = page.getByRole('button', { name: 'Rückgängig', exact: true });
		const reach = () =>
			undo.evaluate((el) => {
				const box = el.getBoundingClientRect();
				const x = box.left + box.width / 2;
				const y = box.top + box.height / 2;
				return [y - 21, y + 21].every((at) => el.contains(document.elementFromPoint(x, at)));
			});
		await expect.poll(reach).toBe(true);
		if (isPhone(test.info())) {
			const nav = page.locator('[data-bottom-nav]');
			await expect(nav).toBeVisible();
			const bottom = async () => {
				const toast = (await page.locator('[data-sonner-toast]').boundingBox())!;
				return toast.y + toast.height;
			};
			await expect.poll(bottom).toBeLessThanOrEqual((await nav.boundingBox())!.y);
		}
		// The undo's re-sort: "Clear ticks" stopped the ticks' own. Its answer
		// marks its first title at the start, which a cut title keeps, so the
		// test sees the page apply it.
		await page.route(
			/\/api\/v1\/recipes\?.*\bhave=.*\bhave=/,
			async (route) => {
				const response = await route.fetch();
				const body = await response.json();
				body.items[0].title = `Resorted ${body.items[0].title}`;
				await route.fulfill({ response, json: body });
			},
			{ times: 1 }
		);
		await undo.click();
		await expect.poll(pressed).toEqual(was);
		// The undo goes with its toast; the focus goes back to the row.
		await expect(general(page).getByRole('button').first()).toBeFocused();
		// The re-sort never moves a pill.
		await expect(page.getByRole('main').locator('article', { hasText: 'Resorted ' })).toBeVisible();
		await expect(pills).toHaveText(before);
	});

	// "Clear ticks" stands only in the label's popup, a finger's height.
	test('"Clear ticks" in the popup is 44px tall', async ({ page, owner }) => {
		const token = await kitchen(page, owner);
		await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
		await label(page).click();
		await expect(popup(page)).toContainText('Hake ab, was du schon hast');
		await expect(popup(page).getByRole('button', { name: 'Haken entfernen' })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await general(page).locator('button[aria-pressed]').filter({ visible: true }).first().click();
		await expect(page.getByRole('button', { name: 'Haken entfernen', exact: true })).toHaveCount(0);
		await label(page).click();
		const clear = popup(page).getByRole('button', { name: 'Haken entfernen' });
		await expect.poll(async () => (await clear.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	});

	// The nav is sized in rem, so the toast's room above it must be too: at
	// a doubled root font a px offset left the toast over the nav.
	test(
		'the undo toast clears the phone nav at a large font',
		{ tag: '@mobile-only' },
		async ({ page, owner }) => {
			await page.addInitScript(() =>
				document.addEventListener(
					'DOMContentLoaded',
					() => (document.documentElement.style.fontSize = '32px')
				)
			);
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			// Any pill: at this font the cards on screen, and so the row, are few.
			await general(page).locator('button[aria-pressed]').filter({ visible: true }).first().click();
			await clearTicks(page);
			await expect(page.getByRole('button', { name: 'Rückgängig', exact: true })).toBeVisible();
			const nav = (await page.locator('[data-bottom-nav]').boundingBox())!;
			await expect
				.poll(async () => {
					const toast = (await page.locator('[data-sonner-toast]').boundingBox())!;
					return toast.y + toast.height;
				})
				.toBeLessThanOrEqual(nav.y);
		}
	);

	// The grid holds every card's height while one is focused, and ticking
	// shortens the missing lines: what stands last in a card grows to its
	// foot, or a photo card's dark ground showed below as a black bar.
	test(
		'no card shows its ground under its last block while ticks shorten it',
		{ tag: ['@desktop-only', '@webkit-desktop'] },
		async ({ page, owner }) => {
			// A card of each kind misses the same long name: one tick shortens both.
			const token = await kitchen(page, owner, []);
			await missing(page, 'Textkarte', token, ['Salz', LONG_NAME]);
			const { id } = await missing(page, 'Fotokarte', token, ['Salz', LONG_NAME]);
			await uploadImage(page, id, tinyPng());
			await page.setViewportSize({ width: 800, height: 600 });
			await openList(page, token, `tags=${token}&ingredients=Zwiebel`);
			await card(page, 'Textkarte').getByRole('button', { name: /fehl/ }).click();
			const tick = page
				.getByRole('group', { name: 'Fehlt bei Textkarte', exact: true })
				.getByRole('button', { name: LONG_NAME });
			await tick.click();
			await expect(tick).toHaveAttribute('aria-pressed', 'true');
			await frames(page);
			const seen = await page.locator('main article[data-card]').evaluateAll((all) =>
				all.map((el) => {
					const article = el as HTMLElement;
					const last = [...article.children]
						.filter((child) => getComputedStyle(child).position !== 'absolute')
						.at(-1) as HTMLElement;
					// Not by the offsets, whose three roundings add up to a pixel.
					const bare = article.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
					const held = article.style.minHeight;
					article.style.minHeight = '';
					const own = article.offsetHeight;
					article.style.minHeight = held;
					return {
						photo: article.classList.contains('photo-card'),
						bare,
						shorter: parseFloat(held) - own
					};
				})
			);
			// Both kinds have a card at least a line shorter than it is held.
			for (const photo of [true, false]) {
				expect(seen.some((c) => c.photo === photo && c.shorter > 10)).toBe(true);
			}
			expect(seen.filter((c) => Math.abs(c.bare) >= 0.5)).toEqual([]);
		}
	);

	// A rounded corner blends the card's ground into its edge: the photo's
	// near-black one drew a line round the light block a search ends in.
	test(
		'no dark line runs round the corners under the finds of a photo card',
		{ tag: ['@desktop-only', '@webkit-desktop'] },
		async ({ page }) => {
			const token = uniqueToken();
			const recipe = await createRecipe(page, {
				...loadFixture(1),
				title: `Corner ${token}`,
				tags: [token]
			});
			await uploadImage(page, recipe.id, tinyPng());
			await page.emulateMedia({ colorScheme: 'light' });
			await openList(page, token, `tags=${token}&ingredients=Salt`);
			const box = card(page, `Corner ${token}`);
			await expect(box.locator('[data-missing]')).toBeVisible();
			const shot = await box.screenshot();
			// The darkest pixel of the bottom-left corner, 0 to 255.
			const darkest = await page.evaluate(
				async (png) => {
					const image = await createImageBitmap(await (await fetch(png)).blob());
					const canvas = new OffscreenCanvas(12, 12);
					const pen = canvas.getContext('2d')!;
					pen.drawImage(image, 0, 12 - image.height);
					const { data } = pen.getImageData(0, 0, 12, 12);
					return Math.min(...data.filter((_, i) => i % 4 === 1));
				},
				`data:image/png;base64,${shot.toString('base64')}`
			);
			expect(darkest).toBeGreaterThan(200);
		}
	);

	// The re-sort's glide would move the cards under a reader on the way
	// down to them.
	test(
		'a re-sort the ticks started waits for a scroll to rest',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await page.clock.install({ time: START });
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			await expect(general(page).getByRole('button').first()).toBeVisible();
			await page.clock.pauseAt(PAUSED);
			let asked = 0;
			page.on('request', (request) => {
				if (new URL(request.url()).pathname === '/api/v1/recipes') asked++;
			});
			await pill(page, 'Salz').click();
			await page.clock.runFor(850);
			await page.evaluate(
				() =>
					new Promise<void>((done) => {
						window.addEventListener('scroll', () => done(), { once: true });
						window.scrollBy(0, 100);
					})
			);
			await page.clock.runFor(100);
			// Not `frames`: the paused clock holds those too. A request sent by
			// now is reported before this answer.
			await page.evaluate(() => {});
			expect(asked).toBe(0);
			await page.clock.runFor(400);
			await expect.poll(() => asked).toBe(1);
		}
	);

	// Asked for at rest, answered into a scroll that set in since.
	test(
		'a re-sort whose answer comes into a scroll waits for it to rest',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await page.clock.install({ time: START });
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			await expect(general(page).getByRole('button').first()).toBeVisible();
			await page.clock.pauseAt(PAUSED);
			let release = () => {};
			const held = new Promise<void>((resolve) => (release = resolve));
			await page.route(/\/api\/v1\/recipes\?.*\bhave=/, async (route) => {
				// Turned round, so the answer moves the cards whatever was ticked.
				const body = await (await route.fetch()).json();
				body.items.reverse();
				await held;
				await route.fulfill({ json: body });
			});
			const asked = page.waitForRequest((r) => r.url().includes('have='));
			await pill(page, 'Salz').click();
			await page.clock.runFor(RESORT_WAIT);
			const answered = (await asked).response();
			const order = () =>
				page
					.locator('main [data-card]')
					.evaluateAll((all) => all.map((el) => (el as HTMLElement).dataset.card).join());
			const before = await order();
			await page.evaluate(
				() =>
					new Promise<void>((done) => {
						window.addEventListener('scroll', () => done(), { once: true });
						window.scrollBy(0, 100);
					})
			);
			release();
			await (await answered)!.finished();
			// The clock stands 150 ms after the scroll, which rests after 200.
			await page.clock.runFor(150);
			expect(await order()).toBe(before);
			await page.clock.resume();
			await expect.poll(order).not.toBe(before);
		}
	);

	test(
		'a re-sort the ticks started waits while a card is focused',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await page.clock.install({ time: START });
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			await expect(general(page).getByRole('button').first()).toBeVisible();
			await page.clock.pauseAt(PAUSED);
			// Counted inside the page from the tick on, so a read sees every
			// list request a timer that ran has sent.
			await page.evaluate(() => {
				const w = window as unknown as { lists: number };
				w.lists = 0;
				const send = window.fetch.bind(window);
				window.fetch = (input, init) => {
					const url = new URL(input instanceof Request ? input.url : String(input), location.href);
					if (url.pathname === '/api/v1/recipes') w.lists++;
					return send(input, init);
				};
			});
			const lists = () => page.evaluate(() => (window as unknown as { lists: number }).lists);
			await pill(page, 'Salz').click();
			await card(page, 'Kartoffelsalat').getByRole('button', { name: '5 fehlen' }).click();
			await expect(
				page.getByRole('group', { name: 'Fehlt bei Kartoffelsalat', exact: true })
			).toBeVisible();
			// Past the 0.9 s the tick's re-sort would have waited.
			await page.clock.runFor(2 * RESORT_WAIT);
			expect(await lists()).toBe(0);
			// "Done" sends it.
			await page.getByRole('button', { name: 'Fertig', exact: true }).click();
			await expect.poll(lists).toBe(1);
		}
	);

	// On a phone the sort control sits in the filter panel.
	test(
		'a new order lets go of the focused card, and ticks re-sort again',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner, [12, 8, 10]);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			await card(page, 'Kartoffelsalat').getByRole('button', { name: '6 fehlen' }).click();
			await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toBeVisible();
			await page.getByRole('button', { name: /^Sortierung/ }).click();
			await page.getByRole('option', { name: 'A–Z', exact: true }).click();
			await expect(general(page)).toBeVisible();
			await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toHaveCount(0);
			const lists = page.waitForRequest(
				(request) => new URL(request.url()).searchParams.get('have') === 'Salz'
			);
			await pill(page, 'Salz').click();
			await lists;
		}
	);

	// The row lists what the cards on screen miss, so any filter that
	// changes the cards builds it anew, the time, favorites and author too.
	test(
		'a filter beside the chips rebuilds the tick row',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(
				page,
				token,
				`tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel&maxMinutes=30`
			);
			const pills = general(page).locator('button[aria-pressed]');
			// What the cards up to 30 minutes miss, then what all of them miss.
			await expect(pills).toHaveCount(20);
			await page.getByRole('button', { name: /^Filter bis 30 Min.* entfernen$/ }).click();
			await expect(page).not.toHaveURL(/maxMinutes=/);
			await expect(pills).toHaveCount(66);
		}
	);

	// A stamp tapped on the old cards while a new list loads: the list
	// arrives unfrozen, so it lets go of that card too.
	test(
		'a new list lets go of a card focused while it loaded',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await page.clock.install({ time: START });
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			await expect(general(page)).toBeVisible();
			// A list still loading after 0.3 s swaps the old cards for its
			// skeleton, which takes the stamp along; the paused clock keeps
			// the old cards up for as long as the list is held.
			await page.clock.pauseAt(PAUSED);
			let release = () => {};
			const held = new Promise<void>((resolve) => (release = resolve));
			await page.route(
				/\/api\/v1\/recipes\?(?!.*\bingredients=.*\bingredients=).*\bingredients=/,
				async (route) => {
					await held;
					await route.continue();
				}
			);
			await page.getByRole('button', { name: 'Zwiebel entfernen', exact: true }).click();
			// From the keyboard, which the row's first pill takes.
			const stamp = card(page, 'Kartoffelsalat').locator('[data-stamp]');
			await stamp.focus();
			await page.keyboard.press('Enter');
			await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toBeVisible();
			release();
			await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toHaveCount(0);
			await expect(general(page)).toBeVisible();
			// The focus goes back to the stamp, as from "Done".
			await expect(card(page, 'Kartoffelsalat').locator('[data-stamp]')).toBeFocused();
		}
	);

	test(
		'changing the chips lets go of the focused card',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			await card(page, 'Kartoffelsalat').getByRole('button', { name: '6 fehlen' }).click();
			await expect(
				page.getByRole('group', { name: 'Fehlt bei Kartoffelsalat', exact: true })
			).toBeVisible();
			await page.getByRole('button', { name: 'Zwiebel entfernen', exact: true }).click();
			await expect(general(page)).toBeVisible();
			await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toHaveCount(0);
		}
	);

	test(
		'chips rank by their own order and give the remembered one back',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(page);
			await page.evaluate(() => localStorage.setItem('rezepte-sort', 'title'));
			await openList(page, token, `tags=${token}`);
			const main = page.getByRole('main');
			await expect(main.getByRole('article').first()).toHaveAccessibleName(
				'Ackersalat mit Kracherle'
			);
			await expect(main.getByRole('heading', { level: 2 })).toHaveCount(0);

			await addChip(page, 'zwieb', 'Zwiebel');
			await expect(main.getByRole('heading', { level: 2 })).toHaveText([
				/^Mit Zwiebeln? · 13 Treffer$/
			]);
			await expect(page).not.toHaveURL(/sort=/);

			await page.getByRole('button', { name: /^Zwiebeln? entfernen$/ }).click();
			await expect(main.getByRole('heading', { level: 2 })).toHaveCount(0);
			await expect(main.getByRole('article').first()).toHaveAccessibleName(
				'Ackersalat mit Kracherle'
			);
			await expect
				.poll(() => page.evaluate(() => localStorage.getItem('rezepte-sort')))
				.toBe('title');
		}
	);

	test(
		'an empty result offers to reset the filters and keeps the chips',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token},vegetarisch&ingredients=Speck`);
			await expect(
				page.getByText('Kein Rezept mit Speck passt zu den gesetzten Filtern.', { exact: true })
			).toBeVisible();
			const actions = page.locator('[data-empty]').getByRole('button');
			await expect(actions).toHaveText(['Filter zurücksetzen', 'Zutaten entfernen']);
			await actions.first().click();
			await expect(page).toHaveURL(/ingredients=Speck/);
			await expect(page).not.toHaveURL(/tags=/);
		}
	);

	test(
		'a chip that matches nothing offers only to remove the chips',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			const chip = uniqueToken();
			await openList(page, chip, `ingredients=${chip}`);
			await expect(page.getByText(`No recipe contains ${chip}.`)).toBeVisible();
			const actions = page.locator('[data-empty]').getByRole('button');
			await expect(actions).toHaveText(['Remove ingredients']);
			await actions.click();
			await expect(page).not.toHaveURL(/ingredients=/);
		}
	);

	test(
		'an empty result names the text it was searched for',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&q=zzzz&ingredients=Kartoffel`);
			await expect(
				page.getByText('Kein Rezept mit Kartoffel für „zzzz“ gefunden.', { exact: true })
			).toBeVisible();
		}
	);

	test(
		'picking an ingredient a broader tick covers keeps that tick',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&have=Essig`);
			await addChip(page, 'rotwein', 'Rotweinessig');
			await expect(
				page.getByRole('button', { name: 'Rotweinessig entfernen', exact: true })
			).toBeVisible();
			expect(haveParam(page)).toBe('Essig');
		}
	);

	test(
		'the missing line drops whole names, never ending in a comma',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			const lines = page.getByRole('main').locator('[data-missing]');
			await expect(lines).toHaveCount(14);
			for (const width of [1440, 360]) {
				await page.setViewportSize({ width, height: 900 });
				await expect
					.poll(() =>
						lines.evaluateAll(
							(all) =>
								all.filter(
									(el) =>
										el.scrollHeight > el.clientHeight + 1 || /,\s*$/.test(el.textContent ?? '')
								).length
						)
					)
					.toBe(0);
			}
		}
	);

	// The stamp and the star sit concentric with the card's corners: the
	// star disc's center and the pill's rounded end are the corner's center,
	// on text cards and on a photo card alike.
	test('the stamp mirrors the star, both concentric with the corners', async ({ page, owner }) => {
		const token = await kitchen(page, owner);
		// The star shows on a favorite only: every recipe is one here.
		const listed = await page.request.get(`/api/v1/recipes?tags=${token}&limit=50`);
		const { items } = (await listed.json()) as { items: { id: string }[] };
		expect(items).toHaveLength(fixtureCount('de'));
		for (const { id } of items) await starRecipe(page, id);
		await openList(page, token, `tags=${token}&ingredients=Zwiebel`);
		const main = page.getByRole('main');
		await expect(main.locator('[data-stamp]')).toHaveCount(13);
		const id = await main.locator('[data-card]').first().getAttribute('data-card');
		await uploadImage(page, id!, tinyPng([200, 120, 40], 400, 300));
		await page.reload();
		await expect(main.locator('[data-stamp]')).toHaveCount(13);
		await expect(main.locator(`[data-card="${id}"] img`).first()).toBeVisible();
		// Every card whose stamp or star is off its corner's center.
		const off = () =>
			main.locator('[data-card]').evaluateAll((all) =>
				all.flatMap((card) => {
					const c = card.getBoundingClientRect();
					const round = (n: number) => Math.round(n * 2) / 2;
					const corner = round(parseFloat(getComputedStyle(card).borderTopLeftRadius));
					const s = card.querySelector('[data-stamp]')!.getBoundingClientRect();
					const t = card.querySelector('[data-card-star]')!.getBoundingClientRect();
					const stamp = [
						round(s.left - c.left + s.height / 2),
						round(s.top - c.top + s.height / 2)
					];
					const star = [
						round(c.right - t.right + t.width / 2),
						round(t.top - c.top + t.height / 2)
					];
					return [...stamp, ...star].every((at) => at === corner)
						? []
						: [`${card.getAttribute('data-card')}: corner ${corner}, stamp ${stamp}, star ${star}`];
				})
			);
		await expect.poll(off).toEqual([]);
	});

	// A hovered pill sets its name bold in the cards, which is wider: the
	// clamp measures again, or the line ran past its last one, cut off. Each
	// line is narrowed and the bold name spaced out, so the push is certain.
	// The hover is desktop-only.
	test(
		'a name the hover sets bold never pushes the missing line past its clamp',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			const lines = page.getByRole('main').locator('[data-missing]');
			await expect(lines).toHaveCount(14);
			await page.addStyleTag({
				content: '[data-missing] { width: 9rem } [data-missing] b { letter-spacing: 0.4em }'
			});
			await pill(page, 'Salz').hover();
			await expect(lines.locator('b', { hasText: 'Salz' }).first()).toBeVisible();
			await expect
				.poll(() =>
					lines.evaluateAll(
						(all) => all.filter((el) => el.scrollHeight > el.clientHeight + 1).length
					)
				)
				.toBe(0);
		}
	);

	// The reader's own ingredients wrap like the missing line, so a phone
	// card shows every one of them; a tooltip never opens on touch.
	test(
		'your ingredients wrap on the small phone card',
		{ tag: '@mobile-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			const lines = page.getByRole('main').locator('[data-used]');
			await expect(lines).toHaveCount(14);
			for (const width of [320, 360]) {
				await page.setViewportSize({ width, height: 800 });
				await expect(card(page, 'Kartoffelsalat').locator('[data-used]')).toHaveText(
					/^Kartoffeln, Zwiebeln?$/
				);
				await expect
					.poll(() =>
						lines.evaluateAll(
							(all) =>
								all.filter(
									(el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth
								).length
						)
					)
					.toBe(0);
			}
		}
	);

	test(
		'a name too long for the small phone card hyphenates instead of running out',
		{ tag: '@mobile-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await page.setViewportSize({ width: 320, height: 800 });
			await openList(page, token, `tags=${token}&ingredients=Zwiebel&have=Mehl`);
			const line = card(page, 'Schweineschnitzel mit Bratkartoffeln').locator('[data-missing]');
			await expect(line).toContainText('Schweineschnitzel');
			await expect.poll(() => line.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		}
	);

	// A narrow row wraps like a wide one: two lines, the rest behind "+N more".
	test('the narrow row rests on two lines', { tag: '@desktop-only' }, async ({ page, owner }) => {
		await page.setViewportSize({ width: 400, height: 800 });
		const token = await kitchen(page, owner);
		await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
		const pills = general(page).locator('button[aria-pressed]');
		await expect(label(page)).toBeVisible();
		await expect
			.poll(() =>
				pills.evaluateAll(
					(all) =>
						new Set(
							all
								.filter((el) => el.checkVisibility({ visibilityProperty: true }))
								.map((el) => Math.round(el.getBoundingClientRect().top))
						).size
				)
			)
			.toBe(2);
		await expect(
			page.locator('[data-tick-row]').getByRole('button', { name: /^\+\d+ weitere/ })
		).toBeVisible();
	});

	// The hover is desktop-only.
	test(
		'the row opens past its two lines and marks a hovered item in the cards',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			const pills = general(page).locator('button[aria-pressed]');
			await expect(label(page)).toBeVisible();
			const visible = () =>
				pills.evaluateAll(
					(all) => all.filter((el) => el.checkVisibility({ visibilityProperty: true })).length
				);
			const total = await pills.count();
			await expect.poll(visible).toBeLessThan(total);
			const folded = await visible();
			const toggle = page.locator('[data-tick-row] button[aria-expanded]:not([data-lead])');
			await expect(toggle).toHaveText(/^\+\d+ weitere$/);
			await expect(toggle).toHaveAttribute('aria-expanded', 'false');
			await toggle.click();
			await expect.poll(visible).toBe(total);

			// The same button folds the row back and keeps the focus.
			await expect(toggle).toHaveText('Weniger');
			await expect(toggle).toHaveAttribute('aria-expanded', 'true');
			await expect(toggle).toBeFocused();
			await toggle.click();
			await expect.poll(visible).toBe(folded);
			await expect(toggle).toBeFocused();
			await toggle.press('Enter');
			await expect.poll(visible).toBe(total);

			await pill(page, 'Senf').hover();
			await expect(
				card(page, 'Kartoffelsalat').locator('[data-missing] b', { hasText: 'Senf' })
			).toBeVisible();
		}
	);

	/** The line tops of a row's visible pills, and how many hide. */
	const lines = (pills: Locator) =>
		pills.evaluateAll((all) => {
			const shown = all.filter((el) => el.checkVisibility({ visibilityProperty: true }));
			return {
				tops: new Set(shown.map((el) => Math.round(el.getBoundingClientRect().top))).size,
				hidden: all.length - shown.length
			};
		});

	test('the row rests on two lines and opens to all', async ({ page, owner }) => {
		const token = await kitchen(page, owner);
		await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
		const pills = general(page).locator('button[aria-pressed]');
		await expect(label(page)).toBeVisible();
		await expect.poll(async () => (await lines(pills)).hidden).toBeGreaterThan(0);
		expect((await lines(pills)).tops).toBeLessThanOrEqual(2);
		const toggle = page.locator('[data-tick-row] button[aria-expanded]:not([data-lead])');
		await expect(toggle).toHaveText(/^\+\d+ weitere$/);
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await toggle.click();
		await expect.poll(async () => (await lines(pills)).hidden).toBe(0);
		await expect(toggle).toHaveText('Weniger');
	});

	// The row moves from the plate's slot into its foot and back; opened
	// before, it is opened again after "Done".
	test('the opened row stays open across a focused card', async ({ page, owner }) => {
		const token = await kitchen(page, owner);
		await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
		await expect(label(page)).toBeVisible();
		await openRow(page);
		const toggle = page.locator('[data-tick-row] button[aria-expanded]:not([data-lead])');
		await expect(toggle).toHaveText('Weniger');
		await page
			.getByRole('main')
			.getByRole('article')
			.first()
			.getByRole('button', { name: /fehl/ })
			.click();
		await done(page);
		await expect(toggle).toHaveText('Weniger');
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	});

	test(
		'the row skips a pill that does not fit and takes shorter ones',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			const pills = general(page).locator('button[aria-pressed]');
			await expect(label(page)).toBeVisible();
			// Somewhere across these widths a pill too wide for the second line
			// stays behind "+N more" while a shorter one after it shows.
			const skipped = () =>
				pills.evaluateAll((all) => {
					const shown = all.map((el) => el.checkVisibility({ visibilityProperty: true }));
					return shown.some((on, i) => !on && shown.slice(i + 1).some(Boolean));
				});
			let seen = false;
			for (let width = 360; width <= 1280 && !seen; width += 24) {
				await page.setViewportSize({ width, height: 800 });
				await frames(page, 2);
				seen = await skipped();
			}
			expect(seen).toBe(true);
		}
	);

	test('the label opens what the row is for and clears the ticks', async ({ page, owner }) => {
		const token = await kitchen(page, owner);
		await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
		await expect(label(page)).toHaveAccessibleName('Schon zu Hause, Was ist das?');
		await label(page).click();
		await expect(popup(page)).toContainText('Hake ab, was du schon hast');
		await expect(popup(page)).toContainText('Für ein Rezept: auf der Karte');
		await expect(popup(page).getByRole('button', { name: 'Haken entfernen' })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(popup(page)).toHaveCount(0);

		await openRow(page);
		await pill(page, 'Salz').click();
		await pill(page, 'Senf').click();
		await expect(label(page)).toHaveAccessibleName('Schon zu Hause, 2 abgehakt');
		await clearTicks(page);
		await expect(page.getByRole('button', { name: 'Rückgängig', exact: true })).toBeVisible();
		await expect(label(page)).toBeFocused();
		await expect(label(page)).toHaveAccessibleName('Schon zu Hause, Was ist das?');
	});

	test(
		'the popup is reachable and left by keyboard',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			await label(page).focus();
			await page.keyboard.press('Enter');
			await expect(popup(page)).toBeVisible();
			await expect
				.poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')))
				.toBe(true);
			await page.keyboard.press('Escape');
			await expect(popup(page)).toHaveCount(0);
			await expect(label(page)).toBeFocused();
		}
	);

	test(
		'every pill is reachable by Tab once the row is open',
		{ tag: ['@desktop-only', '@webkit-desktop'] },
		async ({ page, browserName, owner }) => {
			// Narrow, two recipes miss enough to crowd the row past its cap,
			// where the pills scroll inside and a focus has to scroll them.
			await page.setViewportSize({ width: 360, height: 700 });
			const token = await kitchen(page, owner, [6, 8]);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			const pills = general(page).locator('button[aria-pressed]');
			await expect(label(page)).toBeVisible();
			await page.locator('[data-tick-row] button[aria-expanded]:not([data-lead])').click();
			await expect.poll(async () => (await lines(pills)).hidden).toBe(0);
			// Safari's Tab skips buttons unless Option is held.
			const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
			await pills.first().focus();
			const count = await pills.count();
			for (let i = 1; i < count; i++) {
				await page.keyboard.press(tab);
				await expect(pills.nth(i)).toBeFocused();
			}
		}
	);

	test(
		'the chips and the at-home row fold alike',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await page.setViewportSize({ width: 360, height: 780 });
			const extra = [0, 1, 2, 3].map(() => uniqueToken().slice(0, 14));
			const token = await kitchen(page, owner, fixtureCount('de'), extra);
			await openList(
				page,
				token,
				`tags=${[token, ...extra].join(',')}&ingredients=Kartoffel&ingredients=Zwiebel`
			);
			const deck = page.getByRole('search').locator('[data-deck]');
			const row = page.locator('[data-tick-row]');
			const deckToggle = deck.getByRole('button', { name: /^\+\d+ weitere/ });
			const rowToggle = row.getByRole('button', { name: /^\+\d+ weitere/ });
			await expect(deckToggle).toHaveCount(1);
			await expect(rowToggle).toHaveCount(1);
			await expect(deckToggle).toBeVisible();
			await expect(rowToggle).toBeVisible();
			expect((await deckToggle.boundingBox())!.height).toBe(
				(await rowToggle.boundingBox())!.height
			);
			expect((await lines(deck.locator('[data-key]'))).tops).toBeLessThanOrEqual(2);
			expect((await lines(general(page).locator('button[aria-pressed]'))).tops).toBeLessThanOrEqual(
				2
			);
		}
	);

	// Two crowded rows must not read as two identical "+N more": each toggle
	// names its row and points at the pills it opens.
	test('each fold toggle names its row and controls its pills', async ({ page, owner }) => {
		await page.setViewportSize({ width: 360, height: 780 });
		const extra = [0, 1, 2, 3].map(() => uniqueToken().slice(0, 14));
		const token = await kitchen(page, owner, fixtureCount('de'), extra);
		await openList(
			page,
			token,
			`tags=${[token, ...extra].join(',')}&ingredients=Kartoffel&ingredients=Zwiebel`
		);
		const search = page.getByRole('search');
		await expect(
			search.getByRole('button', { name: /^\+\d+ weitere Gewählte Filter und Tags$/ })
		).toBeVisible();
		const rowToggle = search.getByRole('button', { name: /^\+\d+ weitere Schon zu Hause$/ });
		await expect(rowToggle).toBeVisible();
		const pills = page.locator(`#${await rowToggle.getAttribute('aria-controls')}`);
		await expect(pills).toHaveRole('group');
		await expect(pills).toHaveAccessibleName('Schon zu Hause');
		await expect(
			search.getByRole('group', { name: 'Gewählte Filter und Tags' }).getByRole('button').first()
		).toBeVisible();
	});

	test(
		'no row of the plate scrolls sideways, the at-home row included',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			// A 36-character name, and one more covered by a tick, which
			// names its tick beside it.
			const recipe = loadFixture(0, 'de');
			recipe.ingredientGroups[0].ingredients.push(
				{ quantity: 1, unit: 'EL', name: 'Alter dunkler Balsamico-Rotweinessig', note: null },
				{ quantity: 1, unit: 'EL', name: 'Hausgemachte Gemüsebrühe vom Markt', note: null }
			);
			await createRecipe(page, { ...recipe, tags: [token] });
			for (const width of [320, 360]) {
				await page.setViewportSize({ width, height: 780 });
				await openList(
					page,
					token,
					`tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel&have=Rotweinessig`
				);
				const pills = general(page).locator('button[aria-pressed]');
				await expect(label(page)).toBeVisible();
				await expect.poll(() => pills.count()).toBeGreaterThanOrEqual(30);
				for (const state of ['folded', 'open']) {
					if (state === 'open')
						await page.locator('[data-tick-row] button[aria-expanded]:not([data-lead])').click();
					await frames(page, 2);
					await expect
						.poll(() => sideways(page.getByRole('search')), `${width}px ${state}`)
						.toEqual([]);
				}
			}
		}
	);

	// The hint's height the row keeps after the first tick is the folded
	// row's: taken while "+N more" stood open, it stayed after "Less" as an
	// empty band and the focused sheet carried it along.
	// The cap is desktop-only.
	test(
		'"Less" after a tick folds the row back, and the focused sheet ends at its pills',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			// A tablet's width, where the folded row takes more lines than the
			// focused card's pills.
			await page.setViewportSize({ width: 900, height: 900 });
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			const row = page.locator('[data-tick-row]');
			await expect(general(page).getByRole('button').first()).toBeVisible();
			// The folded height once the row has rested: fonts in, laid out.
			const height = async () => (await row.boundingBox())!.height;
			await page.evaluate(() => document.fonts.ready);
			await frames(page);
			const folded = await height();
			await row.getByRole('button', { name: /^\+\d+ weitere/ }).click();
			await expect.poll(async () => (await row.boundingBox())!.height).toBeGreaterThan(folded);
			await general(page).getByRole('button', { name: 'Salz', exact: true }).click();
			await row.getByRole('button', { name: /^Weniger/ }).click();
			await expect.poll(async () => (await row.boundingBox())!.height).toBe(folded);

			// The focused sheet ends under its own pills, whatever room the
			// sticky box keeps; past it the page shows and takes the pointer.
			await card(page, 'Kartoffelsalat')
				.getByRole('button', { name: /fehlen$/ })
				.click();
			const pills = page.getByRole('group', { name: 'Fehlt bei Kartoffelsalat', exact: true });
			await expect(pills).toBeVisible();
			await expect
				.poll(async () => {
					const box = (await pills.boundingBox())!;
					return page.evaluate(
						([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-tick-row]'),
						[box.x + 8, box.y + box.height + 20]
					);
				})
				.toBe(false);
		}
	);

	// The opened group scrolls inside; folded, it kept that scroll and showed
	// an empty band with neither a pill nor "+N more".
	test(
		'"Less" on a focused card scrolls its pills back to the top',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await page.setViewportSize({ width: 390, height: 500 });
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			await card(page, 'Sauerbraten').getByRole('button', { name: /fehl/ }).click();
			const group = page.getByRole('group', { name: 'Fehlt bei Sauerbraten', exact: true });
			// The fold's toggle stands beside the group, not in it (FoldRow).
			const row = page.locator('[data-tick-row]');
			await row.getByRole('button', { name: /^\+\d+ weitere/ }).click();
			await expect
				.poll(() => group.evaluate((el) => (el.scrollTop = el.scrollHeight) && el.scrollTop))
				.toBeGreaterThan(0);
			await row.getByRole('button', { name: /^Weniger/ }).click();
			await expect.poll(() => group.evaluate((el) => el.scrollTop)).toBe(0);
			await expect(group.locator('button[data-key]').first()).toBeInViewport();
			await expect(row.getByRole('button', { name: /^\+\d+ weitere/ })).toBeInViewport();
		}
	);

	test(
		'a chip from the link says what else it covers, also on focus',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			await page.route('**/api/v1/ingredients?*', (route) =>
				route.fulfill({
					json: {
						items: [{ name: 'Zwiebel', key: 'zwiebel', count: 7, also: ['Frühlingszwiebeln'] }]
					}
				})
			);
			await openField(page, 'ingredients=Zwiebel');
			const remove = page.getByRole('button', { name: 'Remove Zwiebel', exact: true });
			await expect(remove).toHaveAccessibleDescription('Also covers: Frühlingszwiebeln');
			await remove.focus();
			await expect(page.getByRole('tooltip')).toHaveText('Also covers: Frühlingszwiebeln');
		}
	);

	// The server ranks names by use, so a rare chip sits behind the common
	// names its word starts; the lookup still finds it.
	test(
		'a rare chip from the link still says what it covers',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			await page.route('**/api/v1/ingredients?*', (route) => {
				const limit = Number(new URL(route.request().url()).searchParams.get('limit'));
				const common = ['Eier', 'Eigelb', 'Eiweiß', 'Eisbergsalat'].map((name) => ({
					name,
					key: name.toLowerCase(),
					count: 9,
					also: []
				}));
				const rare = { name: 'Eis', key: 'eis', count: 1, also: ['Vanilleeis'] };
				return route.fulfill({ json: { items: [...common, rare].slice(0, limit) } });
			});
			await openField(page, 'ingredients=Eis');
			await expect(
				page.getByRole('button', { name: 'Remove Eis', exact: true })
			).toHaveAccessibleDescription('Also covers: Vanilleeis');
		}
	);

	// From md the tooltip stands above the chip: below it covered the tags.
	test(
		'a desktop chip tooltip leaves the row under the field free',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			await page.route('**/api/v1/ingredients?*', (route) =>
				route.fulfill({
					json: {
						items: [{ name: 'Zwiebel', key: 'zwiebel', count: 7, also: ['Frühlingszwiebeln'] }]
					}
				})
			);
			await openField(page, 'ingredients=Zwiebel');
			const remove = page.getByRole('button', { name: 'Remove Zwiebel', exact: true });
			await remove.focus();
			const tooltip = page.getByRole('tooltip');
			await expect(tooltip).toBeVisible();
			await expect
				.poll(async () => {
					const tip = (await tooltip.boundingBox())!;
					const field = (await searchField(page).locator('..').boundingBox())!;
					return tip.y + tip.height - field.y;
				})
				.toBeLessThanOrEqual(0);

			// Hovered while the suggestions are open, it stays clear of them too.
			await searchField(page).fill('zw');
			const list = page.getByRole('listbox', { name: 'Suggestions' });
			await expect(list).toBeVisible();
			await remove.locator('..').hover({ position: { x: 12, y: 16 } });
			await expect(tooltip).toBeVisible();
			await expect
				.poll(async () => {
					const hovered = (await tooltip.boundingBox())!;
					const frame = (await list.locator('../..').boundingBox())!;
					return hovered.y + hovered.height - frame.y;
				})
				.toBeLessThanOrEqual(0);
		}
	);

	// A link holds what a hand wrote: the client keeps one chip per key and
	// at most the server's 20, and at 20 the field says why it offers none.
	test(
		'chips keep to one per ingredient and the server cap',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			// The page clock moves past the search's debounce without waiting it out.
			await page.clock.install();
			await openField(page, 'ingredients=Zwiebel&ingredients=Zwiebeln');
			await expect(page.getByRole('button', { name: /^Remove Zwiebel/ })).toHaveCount(1);

			const asked: string[] = [];
			page.on('request', (r) => {
				if (new URL(r.url()).pathname === '/api/v1/ingredients') asked.push(r.url());
			});
			const many = Array.from({ length: 22 }, (_, i) => `ingredients=Item${i}x`).join('&');
			await openField(page, many);
			await expect(page.getByRole('button', { name: /^Remove Item/ })).toHaveCount(20);
			const field = searchField(page);
			await field.fill('zw');
			// Past the search's debounce; the names are asked for at once.
			await page.clock.runFor(1000);
			await expect(
				page.getByText('Up to 20 ingredients. Remove one first, then you can add another.', {
					exact: true
				})
			).toBeVisible();
			await expect(field).toHaveAccessibleDescription(
				'Up to 20 ingredients. Remove one first, then you can add another.'
			);
			await frames(page);
			// A listbox holds only options and groups.
			const roles = await page
				.getByRole('listbox', { name: 'Suggestions' })
				.evaluate((list) => [...list.children].map((child) => child.getAttribute('role')));
			expect(roles.filter((role) => role !== 'option' && role !== 'group')).toEqual([]);
			expect(asked.filter((url) => url.includes('q=zw'))).toEqual([]);
		}
	);

	// "Reset filters" with no filter on only dropped the text; the way out
	// says what it does and leaves the focus in the field.
	test('an empty result from the text alone offers to clear the search', async ({ page }) => {
		await openList(page, 'qxjvw');
		const actions = page.locator('[data-empty]').getByRole('button');
		await expect(actions.first()).toHaveText('Clear search');
		await actions.first().click();
		await expect(page).not.toHaveURL(/q=/);
		await expect(searchField(page)).toBeFocused();
		await expect(page.getByRole('listbox', { name: 'Suggestions' })).toHaveCount(0);
	});

	test('removing the chips of an empty result leaves the focus in the field', async ({
		page,
		isMobile
	}) => {
		const chip = uniqueToken();
		await openList(page, chip, `ingredients=${chip}`);
		const remove = page.locator('[data-empty]').getByRole('button', { name: 'Remove ingredients' });
		// A finger's 44px on a touch screen.
		if (isMobile) expect((await remove.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		await remove.click();
		await expect(searchField(page)).toBeFocused();
	});

	// Chips leave the input any width at any breakpoint, and a placeholder
	// cut mid-word ("Ingredient or wor") reads as broken: it gives way to the
	// short one instead. German runs longest, and some chip runs leave the
	// input a pixel short. Each run of chips is measured at every width: a
	// resize lays the chips out again without a load.
	const placeholderChips = ['Zwiebel', 'Kartoffeln', 'Essig', 'Senf'];
	for (let n = 0; n <= placeholderChips.length; n++) {
		const chips = placeholderChips.slice(0, n);
		test(
			`the field never cuts its placeholder beside ${n} chips`,
			{ tag: '@desktop-only' },
			async ({ page, owner }) => {
				const placeholderFits = () =>
					field(page).evaluate((input: HTMLInputElement) => {
						const style = getComputedStyle(input);
						const context = document.createElement('canvas').getContext('2d')!;
						context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
						const room =
							input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
						return context.measureText(input.placeholder).width <= room;
					});
				await kitchen(page, owner, 1);
				await openField(page, chips.map((name) => `ingredients=${name}`).join('&'));
				await expect(page.getByRole('button', { name: /^.+ entfernen$/ })).toHaveCount(n);
				for (const width of [320, 768, 1024, 1180, 1280]) {
					await page.setViewportSize({ width, height: 800 });
					await expect.poll(placeholderFits, { message: `${width}` }).toBe(true);
				}
			}
		);
	}

	// The plate's lines follow its measure, chips or not: the field keeps
	// the tools beside it as long as it keeps its least width, and only a
	// phone puts the card size on a line of its own.
	test(
		'the field takes its own line beside chips below lg',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			await openField(page, 'ingredients=Zwiebel&ingredients=Kartoffeln');
			await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(2);
			for (const [width, lines] of [
				[1280, 'one'],
				[900, 'one'],
				[360, 'two']
			] as const) {
				await page.setViewportSize({ width, height: 800 });
				await expect(plate(page)).toHaveAttribute('data-layout', new RegExp(`^${lines} `));
			}
			await expect(plate(page)).toHaveAttribute('data-layout', 'two fold3');
		}
	);

	// A landscape phone is wider than md and an iPad's keyboard covers half
	// of it: wherever the pointer is coarse the field lifts and the list
	// ends above the keyboard, even when the room left holds one option.
	// Chromium shrinks the layout for the keyboard, which a resize stands in for.
	for (const [width, height, keyboard] of [
		[915, 412, 200],
		[740, 360, 190],
		[1024, 768, 330]
	]) {
		test(
			`a touch screen at ${width}x${height} shows an ingredient above the keyboard`,
			{ tag: '@mobile-only' },
			async ({ page }) => {
				await page.route('**/api/v1/ingredients?*', (route) =>
					route.fulfill({
						json: { items: [{ name: 'Zwiebel', key: 'zwiebel', count: 7, also: [] }] }
					})
				);
				// Enough cards that the page scrolls the field to its top.
				for (let i = 0; i < 6; i++) await createRecipe(page, loadFixture(i));
				await page.setViewportSize({ width, height });
				await openList(page);
				// The field scrolls to the top once, on focus: tapped before the
				// cards are in, the page is too short to scroll.
				await expect(cards(page).nth(5)).toBeVisible();
				const field = searchField(page);
				await field.tap();
				// The keyboard comes up as the plate glides to the top.
				await expect.poll(async () => (await plate(page).boundingBox())!.y).toBeLessThan(24);
				await page.setViewportSize({ width, height: height - keyboard });
				await field.fill('zw');
				const option = page
					.getByRole('group', { name: 'Add ingredient', exact: true })
					.getByRole('option', { name: /^Zwiebel/ });
				await expect(option).toBeVisible();
				await expect
					.poll(async () => {
						const box = await option.boundingBox();
						const list = await page.getByRole('listbox').boundingBox();
						// Its name shows: at least the upper 80% within the list and the screen.
						const bottom = Math.min(list!.y + list!.height, height - keyboard);
						return box!.y + box!.height * 0.8 <= bottom;
					})
					.toBe(true);
				// A mouse hint has no place on a touch screen.
				await expect(
					page.getByRole('button', { name: 'Open the command palette', exact: true })
				).toBeHidden();
			}
		);
	}

	// The clear ✕ keeps its padding only while there is text to clear.
	test(
		'two chips at 320px keep the add hint beside the last one',
		{ tag: '@mobile-only' },
		async ({ page }) => {
			await page.setViewportSize({ width: 320, height: 568 });
			await openField(page, 'ingredients=Zwiebel&ingredients=Kartoffeln');
			await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(2);
			// The chips wrap at this width; the field with its hint stays on
			// the last chip's line instead of taking a third one of its own.
			const spread = () =>
				searchField(page)
					.locator('..')
					.getByRole('button', { name: 'Remove Kartoffeln' })
					.or(searchField(page))
					.evaluateAll((all) => {
						const middles = all.map((el) => {
							const box = el.getBoundingClientRect();
							return (box.top + box.bottom) / 2;
						});
						return all.length === 2 ? Math.abs(middles[0] - middles[1]) : Infinity;
					});
			await expect.poll(spread).toBeLessThanOrEqual(4);
		}
	);

	test(
		'phone chips share a line, keep a 44px ✕ and drop the keyboard on a pick',
		{ tag: '@mobile-only' },
		async ({ page }) => {
			await page.route('**/api/v1/ingredients?*', (route) =>
				route.fulfill({
					json: { items: [{ name: 'Essig', key: 'essig', count: 3, also: ['Rotweinessig'] }] }
				})
			);
			await page.setViewportSize({ width: 360, height: 780 });
			await openField(page, 'ingredients=Zwiebel&ingredients=Kartoffeln');
			const remove = page.getByRole('button', { name: /^Remove (Zwiebel|Kartoffeln)$/ });
			await expect(remove).toHaveCount(2);
			const [a, b] = await Promise.all((await remove.all()).map((x) => x.boundingBox()));
			expect(a!.y).toBe(b!.y);

			// The ✕'s ::after reaches 44x44: its four corners land on the button.
			const hit = await remove.first().evaluate((el) => {
				const box = el.getBoundingClientRect();
				const after = getComputedStyle(el, '::after');
				const area = {
					left: box.left + parseFloat(after.left),
					right: box.right - parseFloat(after.right),
					top: box.top + parseFloat(after.top),
					bottom: box.bottom - parseFloat(after.bottom)
				};
				const points = [
					[area.left + 1, area.top + 1],
					[area.right - 1, area.top + 1],
					[area.left + 1, area.bottom - 1],
					[area.right - 1, area.bottom - 1]
				];
				return {
					width: area.right - area.left,
					height: area.bottom - area.top,
					misses: points.filter(([x, y]) => document.elementFromPoint(x, y) !== el).length
				};
			});
			expect(hit.width).toBeGreaterThanOrEqual(44);
			expect(hit.height).toBeGreaterThanOrEqual(44);
			expect(hit.misses).toBe(0);

			const field = page.getByRole('combobox', { name: 'Search recipes' });
			await field.tap();
			await field.fill('ess');
			await page.getByRole('option', { name: /^Essig/ }).tap();
			await expect(page.getByRole('button', { name: 'Remove Essig', exact: true })).toBeVisible();
			await expect(field).not.toBeFocused();
		}
	);

	test(
		'a long press on a chip shows what it covers until the finger lifts',
		{ tag: '@mobile-only' },
		async ({ page }) => {
			await page.route('**/api/v1/ingredients?*', (route) =>
				route.fulfill({
					json: {
						items: [{ name: 'Zwiebel', key: 'zwiebel', count: 7, also: ['Frühlingszwiebeln'] }]
					}
				})
			);
			await openField(page, 'ingredients=Zwiebel');
			const chip = page.getByRole('button', { name: 'Remove Zwiebel', exact: true }).locator('..');
			const box = (await chip.boundingBox())!;
			const tooltip = page.getByRole('tooltip').filter({ visible: true });
			const touch = await page.context().newCDPSession(page);
			const at = { x: box.x + 16, y: box.y + box.height / 2 };
			await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
			await expect(tooltip).toHaveText('Also covers: Frühlingszwiebeln');
			await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await expect(tooltip).toHaveCount(0);
		}
	);

	// Ticking is watching the focused card's missing line shrink: a phone
	// too short for the row and the whole card scrolls on to that line,
	// and the row takes at most a share of the screen.
	test(
		"a short phone keeps the focused card's missing line in view",
		{ tag: '@mobile-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			for (const [width, height] of [
				[320, 568],
				[740, 360]
			]) {
				await page.setViewportSize({ width, height });
				await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
				const schnitzel = card(page, 'Schweineschnitzel mit Bratkartoffeln');
				await schnitzel.locator('[data-stamp]').click();
				await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toBeVisible();
				await expect
					.poll(async () => {
						const sheet = (await page.locator('[data-tick-row] > div').boundingBox())!;
						const line = (await schnitzel.locator('[data-missing]').boundingBox())!;
						const bar = (await page.locator('[data-bottom-nav]').boundingBox())!;
						return {
							sheetOk: sheet.height <= height * 0.45,
							belowSheet: line.y >= sheet.y + sheet.height,
							aboveBar: line.y + line.height <= bar.y
						};
					}, `${width}x${height}`)
					.toEqual({ sheetOk: true, belowSheet: true, aboveBar: true });
			}
		}
	);

	// A tablet's "Done" sits beside the pills at a mouse's 40px; a finger
	// gets 44.
	test(
		'"Done" is a finger\'s size on a touch tablet',
		{ tag: '@mobile-only' },
		async ({ page, owner }) => {
			await page.setViewportSize({ width: 1024, height: 768 });
			const token = await kitchen(page, owner);
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			await card(page, 'Kartoffelsalat').locator('[data-stamp]').click();
			const done = page.getByRole('button', { name: 'Fertig', exact: true });
			await expect(done).toBeVisible();
			expect((await done.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		}
	);

	test(
		"a focused card sits below the plate's foot on a phone",
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = await kitchen(page, owner);
			await page.setViewportSize({ width: 360, height: 780 });
			await openList(page, token, `tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			const last = page.getByRole('main').getByRole('article').last();
			await last.scrollIntoViewIfNeeded();
			await last.getByRole('button', { name: /fehl/ }).click();
			await expect(page.getByRole('button', { name: 'Fertig', exact: true })).toBeVisible();
			// The foot at the top, and the card 12px under it.
			await expect
				.poll(async () => {
					const row = (await page.locator('[data-tick-row]').boundingBox())!;
					const box = (await last.boundingBox())!;
					return row.y <= 1 && Math.abs(box.y - (row.y + row.height) - 12) <= 2;
				})
				.toBe(true);

			// On a phone the filter is an icon beside the field.
			const filter = page.getByRole('button', { name: /^Filter($| \()/ });
			expect((await filter.boundingBox())!.width).toBeLessThanOrEqual(48);
		}
	);

	test(
		'the suggestions span the search row on a phone',
		{ tag: '@mobile-only' },
		async ({ page }) => {
			// Desktop Chrome's scrollbar takes 15px of a 320px window; a phone's overlays.
			// More tags than the room above the keyboard holds rows.
			const recipe = loadFixture(0);
			const tags = Array.from({ length: 8 }, () => uniqueToken());
			await createRecipe(page, { ...recipe, tags: [...recipe.tags, ...tags] });
			await page.setViewportSize({ width: 320, height: 568 });
			await openList(page);
			const field = searchField(page);
			// On a phone the filter is an icon beside the field, chips or not.
			const filter = page.getByRole('button', { name: 'Filters', exact: true });
			const filterBox = (await filter.boundingBox())!;
			expect(filterBox.width).toBeLessThanOrEqual(48);
			// The phone's placeholder fits the field.
			await expect
				.poll(() =>
					field.evaluate((input: HTMLInputElement) => {
						const style = getComputedStyle(input);
						const context = document.createElement('canvas').getContext('2d')!;
						context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
						const room = input.clientWidth - parseFloat(style.paddingLeft);
						return context.measureText(input.placeholder).width <= room;
					})
				)
				.toBe(true);

			await field.click();
			const listbox = page.getByRole('listbox', { name: 'Suggestions' });
			await expect(listbox).toBeVisible();
			// The list spans the plate, the filter's cell included.
			const frame = (await listbox.locator('../..').boundingBox())!;
			const box = (await plate(page).boundingBox())!;
			expect(Math.abs(frame.x - box.x)).toBeLessThanOrEqual(1);
			expect(Math.abs(frame.x + frame.width - (box.x + box.width))).toBeLessThanOrEqual(1);

			// A keyboard that shrinks the layout, as on Android: the list ends at
			// least 12px above it, cut through a row at 48-55% so it shows that it
			// scrolls (fitAboveKeyboard).
			await page.setViewportSize({ width: 320, height: 315 });
			const fitted = () =>
				listbox.evaluate((node) => {
					const bottom = node.getBoundingClientRect().bottom;
					const frame = node.parentElement!.getBoundingClientRect().bottom;
					const cut = [...node.querySelectorAll('[role=option]')]
						.map((option) => option.getBoundingClientRect())
						.find((r) => r.top < bottom && r.bottom > bottom);
					return {
						gap: Math.round(innerHeight - frame),
						cut: cut ? (bottom - cut.top) / cut.height : 0,
						scrolls: node.scrollHeight > node.clientHeight
					};
				});
			await expect.poll(async () => (await fitted()).gap).toBeGreaterThanOrEqual(12);
			const shown = await fitted();
			expect(shown.scrolls).toBe(true);
			expect(shown.cut).toBeGreaterThanOrEqual(0.47);
			expect(shown.cut).toBeLessThanOrEqual(0.56);
			// A touch screen past a phone (an iPad) still fits the list to the
			// room it has, within the stylesheet's 26rem.
			await page.setViewportSize({ width: 1024, height: 768 });
			await expect
				.poll(() => listbox.evaluate((node) => parseFloat((node as HTMLElement).style.maxHeight)))
				.toBeLessThanOrEqual(26 * 16);
			await page.setViewportSize({ width: 320, height: 568 });
			await page.keyboard.press('Escape');
			await expect(listbox).toHaveCount(0);
		}
	);

	// A new list swaps the grids (the skeleton's too), and for a moment the
	// page is shorter than where it stands: the browser clamped the scroll
	// and dropped the field the focus lifted. `reserve` holds the height.
	test.describe('the search field on a phone', () => {
		async function lifted(page: Page, tag = uniqueToken()) {
			// Enough cards that the page can scroll the field to the top, and no
			// other test's: a full overview is slow to draw.
			for (let i = 0; i < 6; i++) await createRecipe(page, { ...loadFixture(i), tags: [tag] });
			await page.setViewportSize({ width: 320, height: 568 });
			await openList(page, tag, `tags=${tag}`);
			await expect(cards(page).first()).toBeVisible();
			const field = searchField(page);
			// The plate lifts, folded to its field line, 16px under the top.
			const top = async () => (await plate(page).boundingBox())!.y;
			await field.tap();
			await expect.poll(top).toBeLessThanOrEqual(17);
			return { field, top };
		}
		// The overview's count, which names a list once its cards are in.
		const counted = (page: Page) =>
			page.getByRole('status').filter({ hasText: /^\d+ (found|Treffer)$/ });

		test(
			'the search field stays at the top while typing',
			{ tag: ['@mobile-only', '@webkit-phone'] },
			async ({ page }) => {
				const { field, top } = await lifted(page);
				const answered = page.waitForResponse(
					(r) =>
						new URL(r.url()).pathname === '/api/v1/recipes' &&
						new URL(r.url()).searchParams.get('q') === 'on'
				);
				await field.pressSequentially('on');
				const { total } = (await (await answered).json()) as { total: number };
				await expect(counted(page)).toHaveText(`${total} found`);
				await frames(page);
				expect(await top()).toBeLessThanOrEqual(17);
			}
		);

		test(
			'the search field stays at the top while typing on a slow network',
			{ tag: ['@mobile-only', '@webkit-phone'] },
			async ({ page }) => {
				// The answer waits until the test has seen the skeleton.
				let release = () => {};
				const held = new Promise<void>((resolve) => (release = resolve));
				await page.route(/\/api\/v1\/recipes\?.*\bq=/, async (route) => {
					await held;
					await route.continue().catch(() => {});
				});
				const { field, top } = await lifted(page);
				const answered = page.waitForResponse(
					(r) =>
						new URL(r.url()).pathname === '/api/v1/recipes' &&
						new URL(r.url()).searchParams.get('q') === 'o'
				);
				await field.pressSequentially('o');
				// The page's skeleton, not a card's photo frame (also bg-skeleton).
				await expect(page.locator('main [class*="animate-pulse"]').first()).toBeVisible();
				expect(await top()).toBeLessThanOrEqual(17);
				release();
				const { total } = (await (await answered).json()) as { total: number };
				await expect(counted(page)).toHaveText(`${total} found`);
				await frames(page);
				expect(await top()).toBeLessThanOrEqual(17);
			}
		);

		// The room only holds the field where it stands: a short list under it
		// reaches the screen's bottom and no further, not the full list's height.
		test(
			'a short list keeps no room past the screen',
			{ tag: ['@mobile-only', '@webkit-phone'] },
			async ({ page }) => {
				const token = uniqueToken();
				const tag = `${token}short`;
				await createRecipe(page, {
					...loadFixture(1),
					title: `Short ${token}`,
					tags: [tag, token]
				});
				const { field, top } = await lifted(page, token);
				await field.fill(token);
				const answered = page.waitForResponse(
					(r) => new URL(r.url()).pathname === '/api/v1/recipes' && r.url().includes(tag)
				);
				await page
					.getByRole('listbox', { name: 'Suggestions' })
					.getByRole('option', { name: new RegExp(`^${tag}`) })
					.tap();
				await answered;
				await expect(cards(page)).toHaveText([`Short ${token}`]);
				// The pick drops the keyboard; the plate stays lifted.
				await expect(field).not.toBeFocused();
				await expect
					.poll(() =>
						page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY)
					)
					.toBeLessThanOrEqual(1);
				expect(await top()).toBeLessThanOrEqual(17);
				// The shrunk room still holds the field through the next list,
				// which holds nothing.
				await field.tap();
				await field.pressSequentially('zz');
				await expect(cards(page)).toHaveCount(0);
				await expect(counted(page)).toHaveText('0 found');
				await frames(page);
				expect(await top()).toBeLessThanOrEqual(17);
			}
		);
	});
});
