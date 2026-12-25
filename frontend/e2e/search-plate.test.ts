import { expect, test, type Page } from '@playwright/test';
import {
	createRecipe,
	createUser,
	frames,
	isPhone,
	loadFixture,
	login,
	plate,
	searchField,
	sideways,
	tickRow,
	uniqueToken
} from './helpers';

test.beforeEach(async ({ page }) => {
	await login(page);
	// The overview shows its plate only once something is stored.
	await createRecipe(page, loadFixture(0));
	await page.reload();
	await expect(plate(page)).toBeVisible();
});

/** The plate's fold as `data-layout` says it, after the widths settled. */
async function layoutAt(page: Page, width: number, region = plate(page)) {
	await page.setViewportSize({ width, height: 900 });
	await frames(page, 3);
	return (await region.getAttribute('data-layout')) ?? '';
}

test('search, filters, sort and card size are one region', async ({ page }, testInfo) => {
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
		const seen: string[] = [];
		const at: Record<string, number> = {};
		for (let width = 1440; width >= 360; width -= 16) {
			const fold = /fold\d/.exec(await layoutAt(page, width))?.[0] ?? '';
			if (seen.at(-1) !== fold) seen.push(fold);
			at[fold] ??= width;
		}
		expect(seen).toEqual(['fold0', 'fold1', 'fold2', 'fold3']);

		const region = plate(page);
		const sort = region.getByRole('button', { name: /^Sort by/ });
		const filters = region.getByRole('button', { name: /^Filters/ });

		await layoutAt(page, at.fold0);
		await expect(sort).toHaveAccessibleName('Sort by: Newest first');
		await expect(sort).toContainText('Newest first');
		await expect(filters).toContainText('Filters');

		await layoutAt(page, at.fold1);
		await expect(sort).toHaveAccessibleName('Sort by: Newest first');
		await expect(sort).not.toContainText('Newest first');
		await expect(filters).toContainText('Filters');

		await layoutAt(page, at.fold2);
		await expect(filters).toHaveAccessibleName('Filters');
		// The funnel alone: the label is folded away.
		await expect.poll(async () => (await filters.boundingBox())?.width).toBeLessThan(48);
		await expect(sort).toBeVisible();

		await layoutAt(page, at.fold3);
		await expect(sort).toHaveCount(0);
		await filters.click();
		await expect(page.getByRole('dialog').getByRole('button', { name: /^Sort by/ })).toBeVisible();
	}
);

test(
	'the labels show while the field has room, and nothing overflows',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const english = await layoutAt(page, 1024);
		const username = `plate${uniqueToken()}`;
		await createUser(page, { username, role: 'user', locale: 'de' });
		await page.context().clearCookies();
		await login(page, username);
		await expect(page.getByRole('heading', { name: 'Was kochen wir heute?' })).toBeVisible();
		const region = page.getByRole('search', { name: 'Suchen und filtern' });
		await expect(region).toHaveAttribute('data-layout', /fold/);
		const german = await layoutAt(page, 1024, region);
		expect(Number(/fold(\d)/.exec(german)?.[1])).toBeGreaterThanOrEqual(
			Number(/fold(\d)/.exec(english)?.[1])
		);
		// Every label at 1024px, and down to the last width that shows them the
		// field keeps its placeholder: what it is measured with is what it needs.
		expect(german).toBe('one fold0');
		const field = region.getByRole('combobox');
		for (let width = 1024; (await layoutAt(page, width, region)) === 'one fold0'; width -= 2)
			await expect(field).toHaveAttribute('placeholder', /^Gericht, Zutat oder Tag/);
		await layoutAt(page, 1024, region);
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
	}
);

test('the Filters button counts what is on', async ({ page }) => {
	const filters = plate(page).getByRole('button', { name: /^Filters/ });
	await expect(filters).toHaveAccessibleName('Filters');
	await page.goto('/?favorites=true&maxMinutes=30');
	await expect(filters).toHaveAccessibleName('Filters (2 active)');
	await expect(filters).toContainText('2');
});

test('the scope switch shows its end state at once', async ({ page }) => {
	const token = uniqueToken();
	await createRecipe(page, { ...loadFixture(1), tags: [token] });
	await page.goto(`/?tags=${token}`);
	const tray = plate(page).locator('[data-tray]');
	await expect(tray).toBeVisible();
	await plate(page)
		.getByRole('radiogroup', { name: 'Show' })
		.getByRole('radio', { name: 'Collections' })
		.click();
	await expect(tray).toHaveCount(0);
	await frames(page);
	// Settled by the tray's removal above: a fold under way would still run now.
	const running = await plate(page).evaluate((el) => el.getAnimations({ subtree: true }).length);
	expect(running, 'animations still running').toBe(0);
});

test('the field is as tall with a chosen ingredient as without', async ({ page }) => {
	const well = searchField(page).locator("xpath=ancestor::div[contains(@class, 'rounded-2xl')][1]");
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
	await page.goto('/');
	await expect(plate(page)).toHaveAttribute('data-layout', /fold\d/);
	await page.evaluate(() => document.fonts.ready);
	await frames(page, 3);
	const changes = await page.evaluate(
		() => (window as unknown as { layoutChanges: string[] }).layoutChanges
	);
	// The first value set, then at most one change once the fonts are in.
	expect(changes.length).toBeLessThanOrEqual(2);
});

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
		await page.route(
			(url) => url.pathname === '/api/v1/tags',
			(route) =>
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
		await expect(plate(page)).toHaveAttribute('data-layout', /fold0/);
		await frames(page);
		await expect(plate(page).locator('[data-deck]')).toHaveCount(0);
	}
);

test(
	'a changed order shows as a chip wherever the sort label is folded away',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.goto('/?sort=tasty');
		const chip = plate(page).getByRole('button', { name: 'Tastiest', exact: true });
		const seen: Record<string, number> = {};
		for (let width = 1440; width >= 360 && !seen.fold1; width -= 16) {
			const fold = /fold\d/.exec(await layoutAt(page, width))?.[0] ?? '';
			seen[fold] ??= width;
		}
		await layoutAt(page, seen.fold0);
		await expect(chip).toHaveCount(0);
		await layoutAt(page, seen.fold1);
		await expect(chip).toBeVisible();
		await plate(page).getByRole('button', { name: 'Back to “Newest first”' }).click();
		await expect(page).not.toHaveURL(/sort=/);
		await expect(chip).toHaveCount(0);
	}
);

test(
	'on a phone the chosen filters and tags rest on two lines and open to all',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.setViewportSize({ width: 360, height: 780 });
		await page.goto(`/?maxMinutes=90&favorites=true&tags=${longTags(6).join(',')}`);
		const deck = plate(page).locator('[data-deck]');
		const more = deck.getByRole('button', { name: /^\+\d+ more/ });
		await expect(more).toHaveAttribute('aria-expanded', 'false');
		const folded = await chipTops(page);
		expect(folded.tops.length).toBeLessThanOrEqual(2);
		expect(folded.hidden).toBeGreaterThan(0);
		await expect(more).toHaveText(`+${folded.hidden} more`);
		const toggleBox = (await more.boundingBox())!;
		const deckBox = (await deck.boundingBox())!;
		// The toggle is centered on the second line.
		const secondLine = await deckChips(page).evaluateAll(
			(chips, top) =>
				chips
					.map((chip) => chip.getBoundingClientRect())
					.find((box) => Math.round(box.top) === top)!,
			folded.tops[1]
		);
		expect(
			Math.abs(toggleBox.y + toggleBox.height / 2 - (secondLine.top + secondLine.height / 2))
		).toBeLessThanOrEqual(1);
		expect(deckBox.x + deckBox.width - (toggleBox.x + toggleBox.width)).toBeLessThanOrEqual(12);

		await more.click();
		const less = deck.getByRole('button', { name: /^Less/ });
		await expect(less).toHaveAttribute('aria-expanded', 'true');
		await expect.poll(async () => (await chipTops(page)).hidden).toBe(0);
		const clear = deck.getByRole('button', { name: 'Clear filters and tags' });
		await expect(clear).toHaveText('Remove all');
		const clearBox = (await clear.boundingBox())!;
		const lessBox = (await less.boundingBox())!;
		expect(clearBox.x + clearBox.width).toBeLessThanOrEqual(lessBox.x);
		expect(
			Math.abs(clearBox.y + clearBox.height / 2 - (lessBox.y + lessBox.height / 2))
		).toBeLessThan(2);
		// "Less" is the open group's bottom-right control.
		const last = await deck.evaluate((el) => {
			const buttons = [...el.querySelectorAll('button')].filter((b) => b.checkVisibility());
			return buttons.at(-1)?.textContent?.trim();
		});
		expect(last).toBe('Less');

		await less.click();
		await expect(more).toBeVisible();
		await expect.poll(async () => (await chipTops(page)).tops.length).toBeLessThanOrEqual(2);
		// A chip taken away while folded lowers the hidden count.
		const before = (await chipTops(page)).hidden;
		await deck.getByRole('button', { name: 'Remove filter Favorites' }).click();
		await expect.poll(async () => (await chipTops(page)).hidden).toBeLessThan(before);

		// Thirty chips: the open group is capped and scrolls, up and down only.
		await page.goto(`/?tags=${longTags(30).join(',')}`);
		await more.click();
		const group = deck.locator('[data-key]').first().locator('xpath=..');
		const sizes = await group.evaluate((el) => ({
			sh: el.scrollHeight,
			ch: el.clientHeight,
			sw: el.scrollWidth,
			cw: el.clientWidth
		}));
		expect(sizes.sh).toBeGreaterThan(sizes.ch);
		expect(sizes.sw).toBeLessThanOrEqual(sizes.cw + 1);
	}
);

test('no row of the plate scrolls sideways', { tag: '@desktop-only' }, async ({ page }) => {
	const url = `/?maxMinutes=90&favorites=true&tags=${longTags(10).join(',')}`;
	for (const width of [320, 360]) {
		await page.setViewportSize({ width, height: 780 });
		await page.goto(url);
		const more = plate(page).getByRole('button', { name: /^\+\d+ more/ });
		await expect(more).toBeVisible();
		for (const state of ['folded', 'open']) {
			if (state === 'open') await more.click();
			await frames(page, 2);
			// No scroller runs sideways, and nothing that shows stands past
			// the plate's edges.
			await expect.poll(() => sideways(plate(page)), `${width}px ${state}`).toEqual([]);
		}
	}
});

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
	await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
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
	await page.getByRole('button', { name: 'Done' }).click();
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
	await frames(page);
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
			await frames(page, 3);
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
		const answered = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/recipes');
		await searchField(page).fill(uniqueToken());
		await answered;
		await frames(page, 3);
		await expect(searchField(page)).toBeFocused();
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
		await page.getByRole('button', { name: 'Remove onion' }).click();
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
	// Every animation the plate's folds start, kept to be read after them.
	await page.addInitScript(() => {
		const w = window as unknown as { folds: number };
		w.folds = 0;
		const animate = Element.prototype.animate;
		Element.prototype.animate = function (keyframes, options) {
			if (this.matches('[data-tray], [data-deck], [data-slot]')) w.folds++;
			return animate.call(this, keyframes, options);
		};
	});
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
	await frames(page);
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { folds: number }).folds))
		.toBe(0);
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
		await page.goto('/');
		const rest = await funnel();
		await page.goto('/?maxMinutes=90');
		await expect(plate(page).getByRole('button', { name: 'Filters (1 active)' })).toBeVisible();
		expect((await funnel())!.x).toBeCloseTo(rest!.x, 0);
		expect((await funnel())!.y).toBeCloseTo(rest!.y, 0);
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
