import type { Page } from '@playwright/test';
import { plateLayout, type PlateWidths } from '../src/lib/recipe/plate-layout';
import {
	createRecipe,
	createUser,
	expect,
	holdFonts,
	isPhone,
	loadFixture,
	plate,
	searchField,
	sideways,
	signInAs,
	test,
	tickRow,
	uniqueToken
} from './helpers';

test.beforeEach(async ({ page }) => {
	// The overview shows its plate only once something is stored.
	await createRecipe(page, loadFixture(0));
});

/** The room the plate has and the widths its measuring copy has now. */
async function measures(page: Page, region = plate(page)) {
	const { room, widths, layout } = await region.evaluate((el) => ({
		room: el.clientWidth,
		widths: [...el.querySelector(':scope > [inert][aria-hidden] > div')!.children].map(
			(cell) => cell.getBoundingClientRect().width
		),
		layout: el.getAttribute('data-layout') ?? ''
	}));
	const [field, line, t0, t1, t2, t3, size, scope] = widths;
	const tools: PlateWidths['tools'] = [t0, t1, t2, t3];
	return { room, widths: { field, line, tools, size, scope }, layout };
}

/**
 * The plate's `data-layout` once it answers the widths its measuring copy has
 * now: the plate reads them from an observer, some time after they change.
 */
async function settledLayout(page: Page, region = plate(page)) {
	let layout = '';
	await expect(async () => {
		const now = await measures(page, region);
		const { fold, lines } = plateLayout(now.room, now.widths);
		expect(now.layout).toBe(`${lines === 1 ? 'one' : 'two'} fold${fold}`);
		layout = now.layout;
		// eslint-disable-next-line e2e/to-pass -- one-way: the observer brings the fold to the width once, and nothing resizes the plate after
	}).toPass({ intervals: [20, 50, 100] });
	return layout;
}

/** The plate's settled layout in a window `width` px wide. */
async function layoutAt(page: Page, width: number, region = plate(page)) {
	await page.setViewportSize({ width, height: 900 });
	return settledLayout(page, region);
}

/**
 * The narrowest window whose plate folds no further than `fold`, leaving the
 * page in it: as much narrower than `from` as the plate has room to spare,
 * asked again there, as the page's margins may differ.
 */
async function narrowest(page: Page, fold: number, from: number, region = plate(page)) {
	let width = from;
	for (let tries = 0; tries < 5; tries++) {
		expect((await layoutAt(page, width, region)).at(-1)).toBe(`${fold}`);
		const { room, widths: w } = await measures(page, region);
		const needed = (fold ? w.line : w.field) + w.tools[fold] + w.scope + w.size;
		const spare = room - Math.ceil(needed);
		if (!spare) return width;
		width -= spare;
	}
	throw new Error(`no narrowest window for fold ${fold}`);
}

/** Keeps every animation started in the plate that takes time, for `movesInPlate`. */
async function recordMoves(page: Page) {
	await page.addInitScript(() => {
		const moves: string[] = [];
		(window as unknown as { plateMoves: string[] }).plateMoves = moves;
		const animate = Element.prototype.animate;
		Element.prototype.animate = function (keyframes, options) {
			const animation = animate.call(this, keyframes, options);
			if (this.closest('search') && Number(animation.effect?.getComputedTiming().endTime) > 0)
				moves.push(this.outerHTML.slice(0, 80));
			return animation;
		};
	});
}
const movesInPlate = (page: Page) =>
	page.evaluate(() => (window as unknown as { plateMoves: string[] }).plateMoves);

test('search, filters, sort and card size are one region', async ({ page }, testInfo) => {
	await page.goto('/');
	const region = plate(page);
	await expect(region.getByRole('combobox', { name: 'Search recipes' })).toBeVisible();
	await expect(region.getByRole('button', { name: /^Filters/ })).toBeVisible();
	if (isPhone(testInfo)) {
		// The phone's plate keeps the sort in the filter panel.
		await expect(region.getByRole('radiogroup', { name: 'Cards per row' })).toBeVisible();
		await region.getByRole('button', { name: /^Filters/ }).click();
		await expect(page.getByRole('dialog').getByRole('button', { name: /^Sort by/ })).toBeVisible();
	} else {
		await expect(region.getByRole('radiogroup', { name: 'Card size' })).toBeVisible();
		await expect(region.getByRole('button', { name: /^Sort by/ })).toBeVisible();
	}
});

test(
	'the plate folds its tools as the width shrinks',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.goto('/');
		const region = plate(page);
		const sort = region.getByRole('button', { name: /^Sort by/ });
		const filters = region.getByRole('button', { name: /^Filters/ });

		expect(await layoutAt(page, 1440)).toContain('fold0');
		await expect(sort).toHaveAccessibleName('Sort by: Newest first');
		await expect(sort).toContainText('Newest first');
		await expect(filters).toContainText('Filters');

		const fold0 = await narrowest(page, 0, 1440);
		expect(await layoutAt(page, fold0 - 1)).toContain('fold1');
		await expect(sort).toHaveAccessibleName('Sort by: Newest first');
		await expect(sort).not.toContainText('Newest first');
		await expect(filters).toContainText('Filters');

		const fold1 = await narrowest(page, 1, fold0 - 1);
		expect(await layoutAt(page, fold1 - 1)).toContain('fold2');
		await expect(filters).toHaveAccessibleName('Filters');
		// The funnel alone: the label is folded away.
		await expect.poll(async () => (await filters.boundingBox())?.width).toBeLessThan(48);
		await expect(sort).toBeVisible();

		const fold2 = await narrowest(page, 2, fold1 - 1);
		expect(await layoutAt(page, fold2 - 1)).toContain('fold3');
		await expect(sort).toHaveCount(0);
		await filters.click();
		await expect(page.getByRole('dialog').getByRole('button', { name: /^Sort by/ })).toBeVisible();
	}
);

for (const { locale, name, placeholder } of [
	{ locale: 'en', name: 'Search and filter', placeholder: /^Dish, ingredient or tag/ },
	{ locale: 'de', name: 'Suchen und filtern', placeholder: /^Gericht, Zutat oder Tag/ }
] as const) {
	test(
		`the labels show while the field has room, and nothing overflows (${locale})`,
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const { username } = await createUser(owner, { locale });
			await signInAs(page, username);
			await page.setViewportSize({ width: 1024, height: 900 });
			await page.goto('/');
			const region = page.getByRole('search', { name });
			// Every label at 1024px, and at the last width that shows them the
			// field keeps its placeholder: what it is measured with is what it needs.
			expect(await layoutAt(page, 1024, region)).toBe('one fold0');
			const { overflow, wrapped } = await region.evaluate((search) => {
				const field = search.querySelector('input')!.getBoundingClientRect();
				const buttons = [...search.querySelectorAll('button')].filter(
					(button) => button.offsetParent && !button.closest('[aria-hidden="true"]')
				);
				return {
					overflow: search.scrollWidth - search.clientWidth,
					wrapped: buttons
						.filter((button) => button.getBoundingClientRect().height > field.height + 8)
						.map((button) => button.textContent)
				};
			});
			expect(overflow).toBe(0);
			expect(wrapped).toEqual([]);

			const last = await narrowest(page, 0, 1024, region);
			expect(await layoutAt(page, last, region)).toBe('one fold0');
			await expect(region.getByRole('combobox')).toHaveAttribute('placeholder', placeholder);
		}
	);
}

test('the Filters button counts what is on', async ({ page }) => {
	const filters = plate(page).getByRole('button', { name: /^Filters/ });
	await page.goto('/');
	await expect(filters).toHaveAccessibleName('Filters');
	await page.goto('/?favorites=true&maxMinutes=30');
	await expect(filters).toHaveAccessibleName('Filters (2 active)');
	await expect(filters).toContainText('2');
});

test('the scope switch shows its end state at once', async ({ page }) => {
	const token = uniqueToken();
	await createRecipe(page, { ...loadFixture(1), tags: [token] });
	await recordMoves(page);
	await page.goto(`/?tags=${token}`);
	const tray = plate(page).locator('[data-tray]');
	await expect(tray).toBeVisible();
	await plate(page)
		.getByRole('radiogroup', { name: 'Show' })
		.getByRole('radio', { name: 'Collections' })
		.click();
	await expect(tray).toHaveCount(0);
	await expect(plate(page).locator('[data-tools]')).toHaveCount(0);
	// Whatever had moved on the way here had started before the two were gone.
	expect(await movesInPlate(page)).toEqual([]);
});

test('the field is as tall with a chosen ingredient as without', async ({ page }) => {
	const well = searchField(page).locator("xpath=ancestor::div[contains(@class, 'rounded-2xl')][1]");
	await page.goto('/');
	await expect.poll(async () => (await well.boundingBox())?.height).toBe(42);
	await page.goto('/?ingredients=Zwiebel');
	await expect(plate(page).getByRole('button', { name: 'Remove Zwiebel' })).toBeVisible();
	await expect.poll(async () => (await well.boundingBox())?.height).toBe(42);
});

test('the fold settles once after the fonts load', async ({ page }) => {
	await page.addInitScript(() => {
		const changes: string[] = [];
		(window as unknown as { layoutChanges: string[] }).layoutChanges = changes;
		new MutationObserver((records) => {
			for (const record of records) {
				const target = record.target as Element;
				if (target.localName === 'search' && record.attributeName === 'data-layout') {
					changes.push(target.getAttribute('data-layout') ?? '');
				}
			}
		}).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-layout'] });
	});
	const release = await holdFonts(page);
	await page.goto('/', { waitUntil: 'commit' });
	await expect(plate(page)).toHaveAttribute('data-layout', /fold\d/);
	await settledLayout(page);
	release();
	await page.evaluate(() => document.fonts.ready);
	await settledLayout(page);
	const changes = await page.evaluate(
		() => (window as unknown as { layoutChanges: string[] }).layoutChanges
	);
	// The first value set, then at most one change once the fonts are in.
	expect(changes.length).toBeLessThanOrEqual(2);
});

test(
	'the tag row makes room for its toggle again as its chips widen',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const names = ['meat', 'classic', 'vegetarian', 'breakfast', 'for-a-crowd'];
		const more = Array.from({ length: 8 }, (_, i) => `weeknight-${i}`);
		await page.route(/\/api\/v1\/tags(\?|$)/, (route) =>
			route.fulfill({ json: { items: [...names, ...more].map((name) => ({ name, count: 1 })) } })
		);
		await page.setViewportSize({ width: 856, height: 900 });
		await page.goto('/');
		const toggle = plate(page).getByRole('button', { name: /^\+\d+ more Tags/ });
		await expect(toggle).toBeVisible();
		// As a font that arrives late does, or a reader's own letter spacing.
		await plate(page)
			.locator('[data-deck]')
			.evaluate((deck: HTMLElement) => (deck.style.letterSpacing = '0.25em'));
		// The row clips what does not fit, so a toggle past its end is cut off.
		await expect
			.poll(() =>
				toggle.evaluate((el) =>
					Math.round(
						el.getBoundingClientRect().right - el.parentElement!.getBoundingClientRect().right
					)
				)
			)
			.toBeLessThanOrEqual(0);
	}
);

/** The tray's chips (filters, the order, tags) and what each shows. */
function deckChips(page: Page) {
	return plate(page).locator('[data-deck] [data-key]');
}

/** The rounded tops of the chips that show, and how many hide. */
async function chipTops(page: Page) {
	return deckChips(page).evaluateAll((chips) => {
		const shown = chips.filter((chip) => chip.checkVisibility({ visibilityProperty: true }));
		return {
			tops: [...new Set(shown.map((chip) => Math.round(chip.getBoundingClientRect().top)))],
			hidden: chips.length - shown.length
		};
	});
}

/** `count` tags, each a 14-letter token. */
const longTags = (count: number) =>
	Array.from({ length: count }, () => uniqueToken().slice(0, 14).padEnd(14, 'x'));

test(
	'the tag row takes a narrower tag behind one that does not fit',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const wide = `very-long-${'x'.repeat(150)}`;
		await page.route(/\/api\/v1\/tags(\?|$)/, (route) =>
			route.fulfill({
				json: {
					items: [
						{ name: 'short', count: 3 },
						{ name: wide, count: 2 },
						{ name: 'short2', count: 1 }
					]
				}
			})
		);
		await page.setViewportSize({ width: 1024, height: 800 });
		await page.goto('/');
		const deck = plate(page).locator('[data-deck]');
		await expect(deck.getByRole('button', { name: '+1 more Tags', exact: true })).toBeVisible();
		await expect(deck.getByRole('button', { name: /^short 3/ })).toBeVisible();
		await expect(deck.getByRole('button', { name: /^short2 1/ })).toBeVisible();
		await expect(deck.getByRole('button', { name: new RegExp(`^${wide}`) })).toHaveCount(0);
	}
);

// A tablet is as wide as a small desktop window and still tapped: upright
// the tray holds the chosen chips, lying the row of tags.
for (const width of [820, 1180]) {
	test(
		`on a touch tablet the plate is 44px to hit everywhere at ${width}px`,
		{ tag: '@mobile-only' },
		async ({ page }) => {
			const tag = `${uniqueToken()}soup`;
			await createRecipe(page, { ...loadFixture(1), tags: [tag, `${tag}2`] });
			await page.setViewportSize({ width, height: 1000 });
			await page.goto(`/?tags=${tag}&maxMinutes=90`);
			await expect(
				plate(page)
					.locator('[data-deck]')
					.getByRole('button', { name: width === 820 ? `Remove filter ${tag}` : `${tag}2` })
			).toBeVisible();
			await expect
				.poll(() =>
					plate(page).evaluate((region) =>
						[...region.querySelectorAll<HTMLElement>('button')]
							.filter(
								(el) => !el.closest('[inert]') && el.checkVisibility({ visibilityProperty: true })
							)
							.filter((el) => {
								const box = el.getBoundingClientRect();
								const x = box.left + box.width / 2;
								const y = box.top + box.height / 2;
								// 21px either way of the middle, off the edges' rounding.
								return [y - 21, y + 21].some(
									(at) => document.elementFromPoint(x, at)?.closest('button') !== el
								);
							})
							.map((el) => el.getAttribute('aria-label') ?? el.textContent!.trim())
					)
				)
				.toEqual([]);
		}
	);
}

// The sort chip stands in the deck only from fold 1; at fold 0 the sort
// control names the order itself, and no deck is opened for nothing.
test(
	'a changed order alone opens no tray at fold 0',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto(`/?q=${uniqueToken()}&sort=title`);
		await expect(page.getByRole('heading', { name: 'Nothing found', exact: true })).toBeVisible();
		expect(await settledLayout(page)).toContain('fold0');
		await expect(plate(page).locator('[data-deck]')).toHaveCount(0);
	}
);

test(
	'a changed order shows as a chip wherever the sort label is folded away',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.goto('/?sort=tasty');
		const chip = plate(page).getByRole('button', { name: 'Tastiest', exact: true });
		const fold0 = await narrowest(page, 0, 1440);
		expect(await layoutAt(page, fold0 - 1)).toContain('fold1');
		await expect(chip).toBeVisible();
		expect(await layoutAt(page, fold0)).toContain('fold0');
		await expect(chip).toHaveCount(0);
		await layoutAt(page, fold0 - 1);
		await expect(chip).toBeVisible();
		await plate(page).getByRole('button', { name: 'Back to “Newest first”' }).click();
		await expect(page).not.toHaveURL(/sort=/);
		await expect(chip).toHaveCount(0);
	}
);

test.describe('the chosen filters and tags on a phone', { tag: '@desktop-only' }, () => {
	const deck = (page: Page) => plate(page).locator('[data-deck]');
	const more = (page: Page) => deck(page).getByRole('button', { name: /^\+\d+ more/ });
	async function openPhone(page: Page, query: string) {
		await page.setViewportSize({ width: 360, height: 780 });
		await page.goto(`/?${query}`);
		await expect(more(page)).toHaveAttribute('aria-expanded', 'false');
	}
	const some = () => `maxMinutes=90&favorites=true&tags=${longTags(6).join(',')}`;

	test('rest on two lines, the toggle at the end of the second', async ({ page }) => {
		await openPhone(page, some());
		await expect
			.poll(async () => `+${(await chipTops(page)).hidden} more` === (await more(page).innerText()))
			.toBe(true);
		await expect(async () => {
			const { tops, hidden } = await chipTops(page);
			expect(tops).toHaveLength(2);
			expect(hidden).toBeGreaterThan(0);
			const [toggle, room, second] = await deck(page).evaluate((el, top) => {
				const box = (e: Element) => e.getBoundingClientRect();
				return [
					box(el.querySelector('button[aria-expanded]')!),
					box(el),
					[...el.querySelectorAll('[data-key]')].map(box).find((b) => Math.round(b.top) === top)!
				].map(({ top, bottom, right }) => ({ middle: (top + bottom) / 2, right }));
			}, tops[1]);
			expect(Math.abs(toggle.middle - second.middle)).toBeLessThanOrEqual(1);
			expect(room.right - toggle.right).toBeLessThanOrEqual(12);
			// eslint-disable-next-line e2e/to-pass -- one-way: the chips are measured once, then the row stays folded
		}).toPass();
	});

	test('open to all, "Less" their last control', async ({ page }) => {
		await openPhone(page, some());
		await more(page).click();
		const less = deck(page).getByRole('button', { name: /^Less/ });
		await expect(less).toHaveAttribute('aria-expanded', 'true');
		await expect.poll(async () => (await chipTops(page)).hidden).toBe(0);
		const clear = deck(page).getByRole('button', { name: 'Clear filters and tags' });
		await expect(clear).toHaveText('Remove all');
		await expect(async () => {
			const clearBox = (await clear.boundingBox())!;
			const lessBox = (await less.boundingBox())!;
			expect(clearBox.x + clearBox.width).toBeLessThanOrEqual(lessBox.x);
			expect(
				Math.abs(clearBox.y + clearBox.height / 2 - (lessBox.y + lessBox.height / 2))
			).toBeLessThan(2);
			// eslint-disable-next-line e2e/to-pass -- one-way: open, the row keeps its layout
		}).toPass();
		// "Less" is the open group's bottom-right control.
		await expect(deck(page).getByRole('button').last()).toHaveText('Less');

		await less.click();
		await expect(more(page)).toBeVisible();
		await expect.poll(async () => (await chipTops(page)).tops.length).toBeLessThanOrEqual(2);
	});

	test('count one less hidden when a chip goes', async ({ page }) => {
		await openPhone(page, some());
		await expect.poll(async () => (await chipTops(page)).tops.length).toBe(2);
		const before = (await chipTops(page)).hidden;
		await deck(page).getByRole('button', { name: 'Remove filter Favorites' }).click();
		await expect.poll(async () => (await chipTops(page)).hidden).toBeLessThan(before);
	});

	test('thirty of them scroll in the open group, up and down only', async ({ page }) => {
		await openPhone(page, `tags=${longTags(30).join(',')}`);
		await more(page).click();
		await expect(deck(page).getByRole('button', { name: /^Less/ })).toBeVisible();
		const group = deck(page).locator('[data-key]').first().locator('xpath=..');
		await expect(async () => {
			const sizes = await group.evaluate((el) => ({
				sh: el.scrollHeight,
				ch: el.clientHeight,
				sw: el.scrollWidth,
				cw: el.clientWidth
			}));
			expect(sizes.sh).toBeGreaterThan(sizes.ch);
			expect(sizes.sw).toBeLessThanOrEqual(sizes.cw + 1);
			// eslint-disable-next-line e2e/to-pass -- one-way: open, the row keeps its layout
		}).toPass();
	});
});

for (const width of [320, 360]) {
	test(
		`no row of the plate scrolls sideways at ${width}px`,
		{ tag: '@desktop-only' },
		async ({ page }) => {
			await page.setViewportSize({ width, height: 780 });
			await page.goto(`/?maxMinutes=90&favorites=true&tags=${longTags(10).join(',')}`);
			const more = plate(page).getByRole('button', { name: /^\+\d+ more/ });
			await expect(more).toBeVisible();
			await settledLayout(page);
			// No scroller runs sideways, and nothing that shows stands past
			// the plate's edges.
			await expect.poll(() => sideways(plate(page)), 'folded').toEqual([]);
			await more.click();
			await expect(plate(page).getByRole('button', { name: /^Less/ })).toBeVisible();
			await expect.poll(() => sideways(plate(page)), 'open').toEqual([]);
		}
	);
}

/** Seven more recipes with an onion in some, searched for by onion: cards
 * that miss something, and enough of them to scroll. */
async function pantry(page: Page) {
	for (let i = 1; i < 8; i++) await createRecipe(page, loadFixture(i));
	await page.goto('/?ingredients=onion');
	await expect(tickRow(page)).toBeVisible();
}

const focusFirst = async (page: Page) => {
	await page
		.getByRole('main')
		.getByRole('article')
		.first()
		.getByRole('button', { name: /missing/ })
		.click();
	await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
};

test('focusing a card moves its missing items under the plate and back', async ({ page }) => {
	await pantry(page);
	await expect(plate(page).locator('[data-slot] [data-tick-row]')).toHaveCount(1);
	await focusFirst(page);
	const foot = tickRow(page);
	await expect(plate(page).locator('[data-tick-row]')).toHaveCount(0);
	await expect(foot.getByRole('group', { name: /^Missing for / })).toBeVisible();
	// The foot hangs from the plate: no gap, and the plate's bottom is square.
	await expect
		.poll(async () => {
			const box = (await plate(page).boundingBox())!;
			const row = (await foot.boundingBox())!;
			return Math.abs(row.y - (box.y + box.height)) <= 1;
		})
		.toBe(true);
	await expect(plate(page)).toHaveCSS('border-bottom-left-radius', '0px');
	await expect(plate(page)).toHaveCSS('border-bottom-right-radius', '0px');
	await page.getByRole('button', { name: 'Done', exact: true }).click();
	await expect(plate(page).locator('[data-slot] [data-tick-row]')).toHaveCount(1);
	await expect(plate(page)).not.toHaveCSS('border-bottom-left-radius', '0px');
});

test('the foot stays at the top while the cards scroll and keeps its edge', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 600 });
	await pantry(page);
	await focusFirst(page);
	await page.mouse.wheel(0, 600);
	await expect.poll(async () => (await plate(page).boundingBox())!.y).toBeLessThan(-50);
	const foot = tickRow(page);
	await expect.poll(async () => Math.abs((await foot.boundingBox())!.y)).toBeLessThanOrEqual(1);
	await expect(foot.locator(':scope > *')).not.toHaveCSS('border-top-width', '0px');
});

test(
	'on a phone the resting row scrolls away with the page',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.setViewportSize({ width: 360, height: 700 });
		await pantry(page);
		await page.mouse.wheel(0, 400);
		await expect
			.poll(async () => {
				const row = (await tickRow(page).boundingBox())!;
				return row.y + row.height;
			})
			.toBeLessThan(0);
	}
);

// "Less" or "Remove all" can hold the focus as the row stops running out
// of room; both then go, and the focus with them, unless the row hands it on.
test(
	'the focus stays in the row when it stops running out of room',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 780 });
		const short = Array.from({ length: 4 }, () => uniqueToken().slice(0, 6));
		await page.goto(`/?maxMinutes=90&favorites=true&tags=${short.join(',')}`);
		await plate(page)
			.getByRole('button', { name: /^\+\d+ more/ })
			.click();
		const less = plate(page).getByRole('button', { name: 'Less' });
		await less.focus();
		await expect(less).toBeFocused();
		// Wider, where every chip fits on two lines: "Less" goes.
		await page.setViewportSize({ width: 512, height: 780 });
		await expect(less).toBeHidden();
		// Still the phone's plate, its chips in one row.
		await expect(plate(page)).toHaveAttribute('data-layout', /fold3/);
		const focused = page.locator(':focus');
		await expect(focused).toHaveCount(1);
		await expect(focused).toBeVisible();
		await expect(focused).toHaveAccessibleName(/^Remove/);
	}
);

// From fold 3 to fold 2 the phone's deck gives way to the tag deck: a
// focus in the one that goes lands on Filters, never on the page.
test(
	'the focus stays in the plate when its deck is swapped',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.setViewportSize({ width: 480, height: 780 });
		await page.goto('/?maxMinutes=90');
		await expect(plate(page)).toHaveAttribute('data-layout', /fold3/);
		const chip = plate(page).locator('[data-deck]').getByRole('button').first();
		await chip.focus();
		await expect(chip).toBeFocused();
		await page.setViewportSize({ width: 880, height: 780 });
		await expect(plate(page)).toHaveAttribute('data-layout', /fold2/);
		await expect(page.locator('#overview-filters')).toBeFocused();
	}
);

// The measuring copy of the tools is the same markup at full labels: it
// must take no id the real tools hold, or a label points at the wrong one.
test('no id stands twice in the plate', async ({ page }) => {
	await page.goto('/?sort=title&maxMinutes=90');
	await expect(plate(page).locator('[data-deck]')).toBeVisible();
	await settledLayout(page);
	const twice = await plate(page).evaluate((root) => {
		const ids = [...root.querySelectorAll('[id]')].map((el) => el.id);
		return ids.filter((id, i) => ids.indexOf(id) !== i);
	});
	expect(twice).toEqual([]);
});

// A phone's keyboard leaves room for the field and the suggestions alone:
// the plate folds to its field line, Filters beside it, and lifts it to
// the top.
test('while typing the plate is only its field line', { tag: '@mobile-only' }, async ({ page }) => {
	await page.goto('/?maxMinutes=90');
	const tray = plate(page).locator('[data-tray]');
	const size = plate(page).getByRole('radiogroup', { name: 'Cards per row' });
	await expect(tray).toBeVisible();
	await searchField(page).click();
	// Line two and the tray close to no height, inert: their own boxes stay,
	// clipped, so it is their fold's height that says so.
	const fold = plate(page).locator('[inert]:has([data-tray])');
	await expect(fold).toHaveCount(1);
	await expect.poll(() => fold.evaluate((el) => el.getBoundingClientRect().height)).toBe(0);
	await expect(fold.getByRole('radiogroup', { name: 'Cards per row' })).toHaveCount(1);
	await expect(plate(page).getByRole('button', { name: /^Filters/ })).toBeVisible();
	await searchField(page).blur();
	await expect(tray).toBeVisible();
	await expect(size).toBeVisible();
	await expect(fold).toHaveCount(0);
});

// After a search from the lifted field the plate stays at the top: the
// room the typing kept holds on until a scroll by hand lets go of it.
for (const scrollend of [true, false]) {
	test(
		`the room kept for typing stays until the page is scrolled, ${scrollend ? 'with' : 'without'} scrollend`,
		{ tag: '@mobile-only' },
		async ({ page }) => {
			if (!scrollend) {
				// As in an older Safari.
				await page.addInitScript(() => {
					for (const holder of [window, Window.prototype])
						Reflect.deleteProperty(holder, 'onscrollend');
					window.addEventListener('scrollend', (e) => e.stopImmediatePropagation(), true);
				});
			}
			for (let i = 1; i < 6; i++) await createRecipe(page, loadFixture(i));
			await page.goto('/');
			await searchField(page).click();
			await expect.poll(async () => (await plate(page).boundingBox())!.y).toBeLessThanOrEqual(24);
			await searchField(page).fill(uniqueToken());
			await searchField(page).press('Enter');
			await expect(searchField(page)).not.toBeFocused();
			// The short list is in: a plate that lost its room has fallen by now.
			await expect(page.getByRole('heading', { name: 'Nothing found', exact: true })).toBeVisible();
			await expect.poll(async () => (await plate(page).boundingBox())!.y).toBeLessThanOrEqual(24);
			const place = () => page.evaluate(() => scrollY);
			const before = await place();
			await page.mouse.wheel(0, -40);
			await expect.poll(place).toBeLessThan(before);
			// Settled, the page ends at the screen's bottom: no room past it.
			await expect
				.poll(() =>
					page.evaluate(() => {
						const root = document.scrollingElement!;
						return root.scrollHeight - root.clientHeight - root.scrollTop;
					})
				)
				.toBeLessThanOrEqual(1);
		}
	);
}

// Only the search field lifts the plate and keeps room for a keyboard: a
// tap on another of its buttons left a screen of nothing under the cards.
test(
	'opening the at-home row keeps no room under the last card',
	{ tag: '@mobile-only' },
	async ({ page }) => {
		await pantry(page);
		await tickRow(page)
			.getByRole('button', { name: /^\+\d+ more/ })
			.click();
		await expect(tickRow(page).getByRole('button', { name: /^Less/ })).toBeVisible();
		await expect
			.poll(() =>
				page.evaluate(() => {
					window.scrollTo(0, document.documentElement.scrollHeight);
					const last = Math.max(
						...[...document.querySelectorAll('main [data-card]')].map(
							(el) => el.getBoundingClientRect().bottom
						)
					);
					return (document.documentElement.scrollHeight - scrollY - last) / innerHeight;
				})
			)
			.toBeLessThan(0.5);
	}
);

// A tablet is wider than the phone layout, yet types with a keyboard that
// covers half the screen: its lifted plate stays up too, over a short list.
test(
	'a lifted plate stays up on a touch screen wider than a phone',
	{ tag: '@mobile-only' },
	async ({ page }) => {
		await page.setViewportSize({ width: 850, height: 640 });
		await page.goto('/');
		await searchField(page).click();
		await expect.poll(async () => (await plate(page).boundingBox())!.y).toBeLessThanOrEqual(24);
		await searchField(page).fill(uniqueToken());
		await expect(page.getByRole('heading', { name: 'Nothing found', exact: true })).toBeVisible();
		await expect(searchField(page)).toBeFocused();
		await expect.poll(async () => (await plate(page).boundingBox())!.y).toBeLessThanOrEqual(24);
	}
);

// A reload remembers the place it left, the top. The first list does not go
// back there under a reader who is at the search by then.
test(
	'a plate lifted before the first list stays up as it arrives',
	{ tag: '@mobile-only' },
	async ({ page }) => {
		const title = `Lifted ${uniqueToken()}`;
		await createRecipe(page, { ...loadFixture(1), title });
		await page.setViewportSize({ width: 850, height: 640 });
		await page.goto('/');
		const card = page.getByRole('article').filter({ hasText: title });
		await expect(card).toBeVisible();

		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		await page.route('**/api/v1/recipes?*', async (route) => {
			await held;
			await route.continue();
		});
		await page.reload();
		await searchField(page).click();
		await expect.poll(async () => (await plate(page).boundingBox())!.y).toBeLessThanOrEqual(24);
		release();
		await expect(card).toBeVisible();
		await expect.poll(async () => (await plate(page).boundingBox())!.y).toBeLessThanOrEqual(24);
	}
);

test(
	'removing a chip or picking a tag leaves the keyboard down',
	{ tag: '@mobile-only' },
	async ({ page }) => {
		const tag = `${uniqueToken()}soup`;
		await createRecipe(page, { ...loadFixture(1), tags: [tag] });
		await page.goto('/?ingredients=onion');
		const field = searchField(page);
		await page.getByRole('button', { name: 'Remove onion', exact: true }).click();
		await expect(page).not.toHaveURL(/ingredients=/);
		await expect(field).not.toBeFocused();
		await field.fill(tag.slice(0, 12));
		await page
			.getByRole('listbox', { name: 'Suggestions' })
			.getByRole('option', { name: new RegExp(`^${tag}`) })
			.click();
		await expect(page).toHaveURL(new RegExp(`tags=${tag}`));
		await expect(field).not.toBeFocused();
	}
);

// Under reduced motion every fold of the plate is its end state at once.
test('the tray is open at once when a tag is picked', async ({ page }) => {
	const tag = `${uniqueToken()}soup`;
	await createRecipe(page, { ...loadFixture(1), tags: [tag] });
	await recordMoves(page);
	// A search nothing matches: no tag row, so no tray.
	await page.goto(`/?q=${uniqueToken()}`);
	const tray = plate(page).locator('[data-tray]');
	await expect(tray).toHaveCount(0);
	await searchField(page).fill(tag.slice(0, 12));
	await page
		.getByRole('listbox', { name: 'Suggestions' })
		.getByRole('option', { name: new RegExp(`^${tag}`) })
		.click();
	await expect(tray).toBeVisible();
	await expect(plate(page).locator('[data-deck]')).toBeVisible();
	expect(await movesInPlate(page)).toEqual([]);
});

test('nothing of the plate stays inert or clipped after a fold', async ({ page }, testInfo) => {
	const tag = `${uniqueToken()}soup`;
	await createRecipe(page, { ...loadFixture(1), tags: [tag] });
	// The at-home row keeps a tray through every step.
	await page.goto('/?ingredients=onion');
	await expect(tickRow(page)).toBeVisible();
	const field = searchField(page);
	// Typing folds the phone's plate to its field line; a blur opens it.
	await field.click();
	await field.fill(tag.slice(0, 12));
	await page
		.getByRole('listbox', { name: 'Suggestions' })
		.getByRole('option', { name: new RegExp(`^${tag}`) })
		.click();
	await expect(page).toHaveURL(new RegExp(`tags=${tag}`));
	await field.blur();
	const open = () =>
		plate(page).evaluate((root) =>
			[...root.querySelectorAll<HTMLElement>('[data-tray], [data-deck], [data-slot]')].map((el) => {
				const box = el.getBoundingClientRect();
				return { inert: !!el.closest('[inert]'), height: box.height > 0, clip: el.style.overflow };
			})
		);
	const tray = plate(page).locator('[data-tray]');
	await expect(tray).toHaveCount(1);
	await expect.poll(open).not.toContainEqual(expect.objectContaining({ inert: true }));
	await expect.poll(open).not.toContainEqual(expect.objectContaining({ height: false }));
	const remove = isPhone(testInfo)
		? page.getByRole('button', { name: `Remove filter ${tag}` })
		: plate(page).getByRole('button', { name: new RegExp(`^${tag}`), pressed: true });
	await remove.click();
	await expect(page).not.toHaveURL(/tags=/);
	await expect(tray).toHaveCount(1);
	await expect.poll(open).not.toContainEqual(expect.objectContaining({ inert: true }));
	await expect.poll(open).not.toContainEqual(expect.objectContaining({ height: false }));
	await expect.poll(open).not.toContainEqual(expect.objectContaining({ clip: 'hidden' }));
});

for (const [what, width, layout] of [
	['the second line', 768, /^two/],
	['the tray', 1280, /^one/]
] as const) {
	test(`the suggestions leave no slit over ${what}`, { tag: '@desktop-only' }, async ({ page }) => {
		const tag = `${uniqueToken()}soup`;
		await createRecipe(page, { ...loadFixture(1), tags: [tag] });
		await page.setViewportSize({ width, height: 900 });
		await page.goto(`/?tags=${tag}`);
		await expect(plate(page)).toHaveAttribute('data-layout', layout);
		await page.getByRole('combobox', { name: 'Search recipes' }).click();
		const list = page.getByRole('listbox', { name: 'Suggestions' });
		await expect(list).toBeVisible();
		await expect
			.poll(async () => {
				const line = await plate(page).locator('[data-well]').boundingBox();
				const frame = await list.locator('../..').boundingBox();
				return frame!.y - (line!.y + line!.height);
			})
			.toBeLessThan(5);
	});
}

test(
	'the filter count leaves the funnel in its place',
	{ tag: '@mobile-only' },
	async ({ page }) => {
		const funnel = () =>
			plate(page)
				.getByRole('button', { name: /^Filters/ })
				.locator('svg')
				.boundingBox();
		/** The funnel's place once the plate and its fonts have settled. */
		const settled = async () => {
			await page.evaluate(() => document.fonts.ready);
			await settledLayout(page);
			return (await funnel())!;
		};
		await page.goto('/');
		await expect(plate(page).getByRole('button', { name: 'Filters', exact: true })).toBeVisible();
		const rest = await settled();
		await page.goto('/?maxMinutes=90');
		await expect(plate(page).getByRole('button', { name: 'Filters (1 active)' })).toBeVisible();
		const counted = await settled();
		expect(counted.x).toBeCloseTo(rest.x, 0);
		expect(counted.y).toBeCloseTo(rest.y, 0);
	}
);

test(
	'the tags are a group of their own beside the filters ahead of them',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const tag = `${uniqueToken()}soup`;
		await createRecipe(page, { ...loadFixture(1), tags: [tag] });
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto(`/?tags=${tag}&maxMinutes=90`);
		const tags = plate(page).getByRole('group', { name: 'Tags', exact: true });
		await expect(tags.getByRole('button', { name: new RegExp(`^${tag}`) })).toBeVisible();
		await expect(
			plate(page).getByRole('button', { name: 'up to 1 hr 30 min', exact: true })
		).toBeVisible();
		await expect(tags.getByRole('button', { name: /up to/ })).toHaveCount(0);
	}
);
