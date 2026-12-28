import { devices, type Locator, type Page } from '@playwright/test';
import {
	type Caller,
	cards,
	columnCount,
	comeDue,
	createCollection,
	createRecipe,
	createUser,
	expect,
	fixtureCount,
	frames,
	holdTimer,
	installUntil,
	loadFixture,
	near,
	openImport,
	personalPlanId,
	plate,
	signInAs,
	stopClock,
	test,
	tinyPng,
	uniqueToken,
	uploadImage,
	visit
} from './helpers';
import { create, createDough, createTart, holdBack, line, lineOf } from './linked-helpers';

// Motion on (the `motion` project): the paths most people run, and the
// motion the product promises. A test here asserts the animation the page
// declares - it starts where the element was and runs for a while - then
// awaits its `finished` and checks where things came to rest. Never painted
// frames, never a paused clock (a Svelte transition would wait on it).

// A Pixel's context; the browser stays the project's (a describe cannot change it).
const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
const phone = { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch };

/** A rectangle in the viewport. */
type Rect = { x: number; y: number; width: number; height: number };
/** One animation of a view transition, as `ready` found it. */
type Picture = {
	pseudo: string;
	first: Rect | null;
	delay: number;
	duration: number;
	zIndex: string;
	blend: string;
};
/** One view transition: what was named as it started, and its animations once ready. */
type Glide = {
	named: { name: string; rect: Rect }[];
	ready: boolean;
	aborted: boolean;
	pictures: Picture[];
	/** Where each card stands as the glide starts to play: where its new
	 * picture ends. */
	cards: Record<string, number[]>;
	/** Where an open layer's and the bottom nav's pictures lie, animated or not. */
	z: Record<string, number>;
	/** Each named element's old and new picture: shown or not, and the strip it leaves out. */
	sides: Record<
		string,
		{ old: { display: string; lip: number }; new: { display: string; lip: number } }
	>;
};

/**
 * Records every view transition the page starts, the document's and an
 * element's: the named elements and their places as it starts, and at
 * `ready` each animation's first keyframe and duration. `ready` is where the
 * browser declares the glide, so nothing here depends on how fast frames
 * come.
 */
async function watchGlides(page: Page) {
	await page.addInitScript(() => {
		type W = { glides: unknown[]; glideDone: Promise<unknown>[] };
		const w = window as unknown as W;
		w.glides = [];
		w.glideDone = [];
		const rect = (box: DOMRect) => ({ x: box.x, y: box.y, width: box.width, height: box.height });
		/** A group's first keyframe: where its picture starts, in the viewport. */
		const start = (keyframe: Keyframe | undefined) => {
			const m = String(keyframe?.transform ?? '')
				.match(/^matrix\((.+)\)$/)?.[1]
				.split(',')
				.map(Number);
			return m
				? {
						x: m[4],
						y: m[5],
						width: parseFloat(String(keyframe!.width)),
						height: parseFloat(String(keyframe!.height))
					}
				: null;
		};
		const wrap = (proto: { startViewTransition?: (...args: never[]) => ViewTransition }) => {
			const original = proto.startViewTransition;
			if (!original) return;
			proto.startViewTransition = function (this: unknown, ...args: never[]) {
				// An element's transition pictures inside it, placed from its corner.
				const scope = this instanceof Element ? this : null;
				let corner = { x: 0, y: 0 };
				const glide = {
					named: [] as unknown[],
					ready: false,
					aborted: false,
					pictures: [] as unknown[],
					cards: {},
					z: {},
					sides: {}
				};
				w.glides.push(glide);
				// Read as the update starts, right after the browser took its
				// picture of the old page: where each named element was.
				const capture = () => {
					corner = scope?.getBoundingClientRect() ?? corner;
					glide.named = [...document.querySelectorAll<HTMLElement | SVGElement>('*')]
						.filter((el) => el.style.viewTransitionName)
						.map((el) => ({
							name: el.style.viewTransitionName,
							rect: rect(el.getBoundingClientRect())
						}));
				};
				const [arg] = args as unknown[];
				const update =
					typeof arg === 'function' ? arg : (arg as { update?: () => unknown } | undefined)?.update;
				const wrapped = () => {
					capture();
					return update?.();
				};
				const transition = original.call(
					this,
					(typeof arg === 'function' || !arg ? wrapped : { ...arg, update: wrapped }) as never
				);
				const root = scope ?? document.documentElement;
				const side = (pseudo: string) => {
					const style = getComputedStyle(root, pseudo);
					return { display: style.display, lip: parseFloat(style.getPropertyValue('--lip')) || 0 };
				};
				const animations = transition.ready.then(
					async () => {
						const all = (
							scope ? scope.getAnimations({ subtree: true }) : document.getAnimations()
						).filter((a) =>
							(a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith('::view-transition')
						);
						glide.pictures = all.map((a) => {
							const effect = a.effect as KeyframeEffect;
							const first = start(effect.getKeyframes()[0]);
							return {
								pseudo: effect.pseudoElement,
								first: first && { ...first, x: first.x + corner.x, y: first.y + corner.y },
								delay: effect.getComputedTiming().delay,
								duration: Number(effect.getComputedTiming().duration),
								zIndex: getComputedStyle(root, effect.pseudoElement!).zIndex,
								blend: getComputedStyle(root, effect.pseudoElement!).mixBlendMode
							};
						});
						// The page dresses the pictures at `ready` too, right after.
						await null;
						const names = new Set(
							all
								.map((a) => (a.effect as KeyframeEffect).pseudoElement!)
								.filter((p) => p.startsWith('::view-transition-group('))
								.map((p) => p.slice('::view-transition-group('.length, -1))
						);
						glide.sides = Object.fromEntries(
							[...names].map((name) => [
								name,
								{
									old: side(`::view-transition-old(${name})`),
									new: side(`::view-transition-new(${name})`)
								}
							])
						);
						glide.z = Object.fromEntries(
							['layer-0', 'bottom-nav'].map((name) => [
								name,
								Number(getComputedStyle(root, `::view-transition-group(${name})`).zIndex)
							])
						);
						glide.cards = Object.fromEntries(
							[
								...document.querySelectorAll<HTMLElement>('main [data-card], main [data-empty]')
							].map((el) => {
								const box = el.getBoundingClientRect();
								return [el.dataset.card ?? 'empty', [box.x, box.y, box.width, box.height]];
							})
						);
						glide.ready = true;
						return all;
					},
					() => {
						glide.aborted = true;
						return [];
					}
				);
				// Each animation's own end, then the transition's.
				w.glideDone.push(
					animations
						.then((all) => Promise.all(all.map((a) => a.finished.catch(() => {}))))
						.then(() => transition.finished.catch(() => {}))
				);
				return transition;
			} as typeof original;
		};
		wrap(Document.prototype as never);
		wrap(Element.prototype as never);
	});
}

const glideCount = (page: Page) =>
	page.evaluate(() => (window as unknown as { glides: unknown[] }).glides.length);

/** The `i`th glide once its animations are declared (the browser's `ready`). */
async function readyGlide(page: Page, i: number): Promise<Glide> {
	await expect.poll(() => glideCount(page)).toBeGreaterThan(i);
	await expect
		.poll(() =>
			page.evaluate((i) => {
				const g = (window as unknown as { glides: Glide[] }).glides[i];
				return g.ready || g.aborted;
			}, i)
		)
		.toBe(true);
	return page.evaluate((i) => (window as unknown as { glides: Glide[] }).glides[i], i);
}

/** Waits inside the page until every animation of glides `from`.. has finished. */
const glidesFinished = (page: Page, from = 0) =>
	page.evaluate(async (from) => {
		const w = window as unknown as { glideDone: Promise<unknown>[] };
		await Promise.all(w.glideDone.slice(from));
	}, from);

/** Stops the time a page change measures its wait for the recipe's card by
 * (`arrived` in page-transition.ts); its timers and animations run on. */
const stopNow = (page: Page) =>
	page.evaluate(() => {
		const now = performance.now();
		performance.now = () => now;
	});

/** The skeleton takes the cards away once an answer took this long. */
const SKELETON = 300;
/** The first list waits this long for its tags. */
const TAGS_WAIT = 200;
/** A toast offers its Undo this long. */
const UNDO = 8000;

/** Ends what moves, and what that sets off. The skeleton's sheen never ends. */
const finishMotion = (page: Page) =>
	expect
		.poll(() =>
			page.evaluate(() => {
				const moving = document
					.getAnimations()
					.filter(
						(a) =>
							(a.playState === 'running' || a.playState === 'paused') &&
							a.effect!.getComputedTiming().endTime !== Infinity
					);
				for (const a of moving) a.finish();
				return moving.length;
			})
		)
		.toBe(0);

const group = (name: string) => `::view-transition-group(${name})`;

/** The glide's picture of `name`: declared, running for a while, starting at `from`. */
function expectGlidesFrom(glide: Glide, name: string, from: Rect) {
	const picture = glide.pictures.find((p) => p.pseudo === group(name));
	expect(picture, `${name} glides`).toBeDefined();
	expect(picture!.duration, `${name} runs for a while`).toBeGreaterThan(0);
	near(picture!.first!.x, from.x, `${name} starts at x`);
	near(picture!.first!.y, from.y, `${name} starts at y`);
}

/** Answers the ingredient suggestions inside the page, at once or, `held`,
 * from its `names` event on: a round trip takes any time on a busy machine,
 * and the panel's height follows how late the names are. */
async function pinIngredients(page: Page, { held = false } = {}) {
	await page.addInitScript((held) => {
		const real = window.fetch;
		const free = held
			? new Promise((done) => addEventListener('names', done, { once: true }))
			: undefined;
		window.fetch = async (input, init) => {
			const { pathname, searchParams } = new URL(String(input), location.href);
			if (pathname !== '/api/v1/ingredients') return real(input, init);
			await free;
			const items = ['Salt', 'Sugar', 'Flour']
				.filter((name) => name.toLowerCase().startsWith(searchParams.get('q')!))
				.map((name) => ({ name, key: name, count: 1, also: [] }));
			return Response.json({ items });
		};
	}, held);
}

/** Opens the overview at `path`, up to its first list in any scope; helpers' `openList`
 * waits for the recipes' answer alone, and the cards may not stand yet. */
async function openList(page: Page, path: string) {
	await visit(page, path);
	await page.locator('main [data-card], main [data-empty]').first().waitFor();
}

async function recipes(page: Page, count: number, label: string) {
	const token = uniqueToken();
	for (let i = 0; i < count; i++) {
		await createRecipe(page, {
			...loadFixture((i % 5) + 1),
			title: `${label} ${String(i).padStart(2, '0')} ${token}`,
			tags: [token]
		});
	}
	return token;
}

test.describe('smoke', () => {
	test('opens a recipe from the overview and comes back to the same card', async ({ page }) => {
		const token = await recipes(page, 16, 'Return');
		await openList(page, `/?tags=${token}`);
		await expect(cards(page)).toHaveCount(16);
		const target = page.getByRole('main').getByRole('article', { name: `Return 12 ${token}` });
		await target.scrollIntoViewIfNeeded();
		await target.click();
		await expect(page.getByRole('heading', { level: 1, name: `Return 12 ${token}` })).toBeVisible();

		await page.goBack();
		await expect(cards(page)).toHaveCount(16);
		await expect(target).toBeInViewport();
	});

	test('opens and closes a dialog', async ({ page }) => {
		await openList(page, '/');
		await openImport(page);
		const dialog = page.getByRole('dialog', { name: 'Import recipe' });
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
		await expect(
			page.getByRole('banner').getByRole('button', { name: 'Import', exact: true })
		).toBeFocused();
	});

	test.describe('on a phone', () => {
		test.use(phone);

		test("opens and closes the phone's bottom sheet", async ({ page }) => {
			await openList(page, '/');
			const trigger = page.getByRole('button', { name: 'New', exact: true });
			await trigger.click();
			const sheet = page.getByRole('dialog');
			await expect(sheet.getByRole('button', { name: /^Write it yourself/ })).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(sheet).toBeHidden();
			await expect(trigger).toBeFocused();
		});
	});

	test('drops a step in a new place', async ({ page }) => {
		const recipe = await createRecipe(page, {
			...loadFixture(0),
			title: `Steps ${uniqueToken()}`,
			steps: [
				{ text: 'Chop the onions.', references: [], times: [] },
				{ text: 'Warm the pan.', references: [], times: [] }
			]
		});
		await visit(page, `/recipes/${recipe.slug}/edit`);
		const first = page.getByRole('listitem', { name: 'Step 1', exact: true });
		const second = page.getByRole('listitem', { name: 'Step 2', exact: true });
		await expect(second.getByRole('textbox')).toHaveText('Warm the pan.');

		// A keyboard drag: Enter lifts, the arrow moves, Enter drops.
		await second.getByRole('button', { name: 'Move step', exact: true }).focus();
		await page.keyboard.press('Enter');
		await page.keyboard.press('ArrowUp');
		await page.keyboard.press('Enter');
		await expect(first.getByRole('textbox')).toHaveText('Warm the pan.');
		await expect(second.getByRole('textbox')).toHaveText('Chop the onions.');

		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page).toHaveURL(`/recipes/${recipe.slug}`);
		const steps = page.getByRole('main').getByText(/^(Warm the pan|Chop the onions)\.$/);
		await expect(steps).toHaveText(['Warm the pan.', 'Chop the onions.']);
	});

	test('changes the card size', async ({ page }) => {
		const token = await recipes(page, 6, 'Size');
		await page.setViewportSize({ width: 1440, height: 900 });
		await openList(page, `/?tags=${token}`);
		await expect(cards(page)).toHaveCount(6);
		await expect(page.getByRole('radio', { name: 'Medium cards' })).toBeChecked();
		await expect.poll(() => columnCount(page)).toBe(4);

		await page.getByRole('radio', { name: 'Small cards' }).click();
		await expect(page.getByRole('radio', { name: 'Small cards' })).toBeChecked();
		await expect.poll(() => columnCount(page)).toBe(5);
	});
});

test.describe('the overview', () => {
	test.beforeEach(async ({ page }) => {
		await watchGlides(page);
		await installUntil(page);
		await holdTimer(page, SKELETON);
	});

	// A new column count sends every card to another place in the masonry. A
	// card that comes into view slides in from where it was, rather than
	// showing at its new place while the others still glide over it, and where
	// two cross, the one going the shorter way stays on top.
	test('a card size change glides every card in view from its old place', async ({ page }) => {
		const token = await recipes(page, 12, 'Way');
		await page.setViewportSize({ width: 1280, height: 700 });
		await expectSizeGlide(page, token, ['Large cards', 'Small cards'], [3, 5]);
	});

	// The browser adds a card's two pictures up (`plus-lighter`): a frame that
	// drew both whole flashed white, and fading both let the ground through.
	test('a card that stays never flashes or pales while it glides', async ({ page }) => {
		const token = await recipes(page, 4, 'Whole');
		await openList(page, `/?q=${token}`);
		await expect(cards(page)).toHaveCount(4);
		const n = await glideCount(page);
		await page.getByRole('button', { name: /^Sort by/ }).click();
		await page.getByRole('option', { name: 'A–Z', exact: true }).click();
		const { pictures } = await readyGlide(page, n);
		const sides = (side: string) =>
			pictures.filter((p) => p.pseudo.startsWith(`::view-transition-${side}(card-`));
		expect(sides('new').length).toBeGreaterThan(0);
		for (const p of [...sides('old'), ...sides('new')]) expect(p.blend).toBe('normal');
		const covered = Math.max(...sides('new').map((p) => p.delay + p.duration));
		for (const p of sides('old')) expect(p.delay).toBeGreaterThanOrEqual(covered);
	});

	// In another size a card has another shape, and its new picture never
	// covers the old one: kept until then, every card stood on two feet.
	test('a new card size takes the old pictures away as the new ones come', async ({ page }) => {
		const token = await recipes(page, 4, 'Feet');
		await openList(page, `/?q=${token}`);
		await expect(cards(page)).toHaveCount(4);
		const n = await glideCount(page);
		await page.getByRole('radio', { name: 'Large cards' }).click();
		const { pictures } = await readyGlide(page, n);
		const sides = (side: string) =>
			pictures.filter((p) => p.pseudo.startsWith(`::view-transition-${side}(card-`));
		expect(sides('old').length).toBeGreaterThan(0);
		for (const p of [...sides('old'), ...sides('new')]) expect(p.blend).toBe('normal');
		const come = Math.max(...sides('new').map((p) => p.delay + p.duration));
		for (const p of sides('old')) {
			// Not before the new one is half there, or the ground shows through.
			expect(p.delay).toBeGreaterThan(0);
			expect(p.delay + p.duration).toBeLessThanOrEqual(come);
		}
	});

	// A running view transition took every click on the page for its length:
	// the next size, clicked during the glide, did nothing. Clicked by the
	// mouse at the spot, since Playwright's own click waits until the radio
	// would receive it. Each glide is paused once ready, so every click lands
	// in the one before however slow the run.
	test('the card size takes clicks in quick succession', async ({ page }) => {
		const token = await recipes(page, 6, 'Quick');
		await page.setViewportSize({ width: 1440, height: 900 });
		await openList(page, `/?tags=${token}`);
		await expect(cards(page)).toHaveCount(6);
		await expect.poll(() => columnCount(page)).toBe(4);

		const n = await glideCount(page);
		const sizes = ['Small cards', 'Large cards', 'Medium cards', 'Large cards'];
		for (const [i, size] of sizes.entries()) {
			const radio = page.getByRole('radio', { name: size });
			const box = (await radio.boundingBox())!;
			await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
			// Taken while the one before still glides, and glides on its own.
			await expect(radio, size).toBeChecked();
			const glide = await readyGlide(page, n + i);
			const cardGroups = glide.pictures.filter((p) =>
				p.pseudo.startsWith('::view-transition-group(card-')
			);
			expect(cardGroups.length, `${size}: ${glide.pictures.map((p) => p.pseudo)}`).toBeGreaterThan(
				0
			);
			await page.evaluate(() => document.getAnimations().forEach((a) => a.pause()));
		}
		await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
		await glidesFinished(page, n);
		await expect(page.locator('[data-card-transition]')).toHaveCount(0);
		await expect.poll(() => columnCount(page)).toBe(3);
	});

	// A cover without a photo is drawn: a cloth and a drawing on it, each
	// gliding as itself, so the drawing never stretches with the cloth.
	test('a drawn cover glides as its cloth and its drawing', async ({ page }) => {
		const token = uniqueToken();
		await createRecipe(page, { ...loadFixture(0), title: `Drawn ${token}`, tags: [token] });
		await openList(page, `/?tags=${token}`);
		await expect(cards(page)).toHaveCount(1);

		// By keyboard: a pointer over the card tilts it, and its tilted box is
		// not the place its picture starts from.
		const n = await glideCount(page);
		await cards(page).getByRole('link').focus();
		await page.keyboard.press('Enter');
		const there = await readyGlide(page, n);
		expect(
			new Set(
				there.pictures
					.map((p) => p.pseudo)
					.filter((p) => p.startsWith('::view-transition-group(recipe-'))
			),
			`${there.pictures.map((p) => p.pseudo)}`
		).toEqual(new Set([group('recipe-cloth'), group('recipe-art')]));
		for (const name of ['recipe-cloth', 'recipe-art']) {
			expectGlidesFrom(there, name, there.named.find((el) => el.name === name)!.rect);
		}
		// The card's band has no ground of its own: only the recipe's cloth is pictured.
		expect([
			there.sides['recipe-cloth'].old.display,
			there.sides['recipe-cloth'].new.display
		]).toEqual(['none', 'block']);
		await glidesFinished(page, n);
		await expect(page).toHaveURL(/\/recipes\//);
		await expectNoNames(page);

		await stopNow(page);
		await page.goBack();
		const home = await readyGlide(page, n + 1);
		expectGlidesFrom(
			home,
			'recipe-cloth',
			home.named.find((el) => el.name === 'recipe-cloth')!.rect
		);
		expect([
			home.sides['recipe-cloth'].old.display,
			home.sides['recipe-cloth'].new.display
		]).toEqual(['block', 'none']);
		await glidesFinished(page, n + 1);
		await expect(cards(page)).toHaveCount(1);
		await expectNoNames(page);
	});

	// Ended by the browser alone, the cards jumped to their places, and a tag
	// taken back at once showed its list before they turned round.
	test('a glide taken back turns round from where it is', async ({ page }) => {
		const token = await recipes(page, 12, 'Turn');
		await openList(page, `/?tags=${token}&sort=title`);
		await expect(cards(page)).toHaveCount(12);
		await page.addStyleTag({
			content: '::view-transition-group(.card) { animation-duration: 60s !important; }'
		});
		const n = await glideCount(page);
		const sizes = page.getByRole('radio', { name: /cards$/ });
		await sizes.last().click();
		await readyGlide(page, n);
		const way = await page.evaluate(() => {
			for (const a of document.getAnimations())
				if ((a.effect as KeyframeEffect).pseudoElement?.includes('group(card-')) {
					a.pause();
					a.currentTime = 30_000;
				}
			return Object.fromEntries(
				[...document.querySelectorAll<HTMLElement>('main [data-card]')].map((el) => {
					const { transform } = getComputedStyle(
						document.documentElement,
						`::view-transition-group(card-${el.dataset.card})`
					);
					const at = transform.startsWith('matrix') ? new DOMMatrix(transform) : null;
					return [`card-${el.dataset.card}`, at && [at.e, at.f]];
				})
			);
		});
		// Scripted, as a key press is: no pointer ends the first glide.
		await sizes.first().evaluate((el: HTMLElement) => el.click());
		const back = await readyGlide(page, n + 1);
		// A picture off the screen is not picked up.
		const height = page.viewportSize()!.height;
		const from = back.named.filter(({ name }) => way[name] && way[name][1] < height);
		expect(from.length).toBeGreaterThan(2);
		for (const { name, rect } of from) {
			const [x, y] = way[name]!;
			// A few frames may have gone by on the way.
			expect(Math.hypot(rect.x - x, rect.y - y), name).toBeLessThan(60);
		}
		await page.evaluate(() => document.activeViewTransition?.skipTransition());
		await glidesFinished(page, n + 1);
	});

	// The photo leaves a hole in its card while it glides home.
	test('the card a photo glides home to waits in the light tint', async ({ page }) => {
		const token = uniqueToken();
		const { id } = await createRecipe(page, { ...loadFixture(0), title: `Home ${token}` });
		await uploadImage(page, id, tinyPng([200, 120, 40], 400, 300));
		await openList(page, `/?q=${token}`);
		const tile = page.getByRole('main').getByRole('article');
		await expect(tile).toHaveCSS('background-image', /gradient/);
		// Long enough to look at the card meanwhile.
		await page.addStyleTag({
			content: '::view-transition-group(recipe-cover) { animation-duration: 60s !important; }'
		});
		const n = await glideCount(page);
		await tile.getByRole('link').click();
		await readyGlide(page, n);
		await page.evaluate(() => document.activeViewTransition?.skipTransition());
		await glidesFinished(page, n);
		// The glide waits for the card as long as the list takes to come: past
		// 400ms the page would change without one.
		await stopNow(page);
		await page.goBack();
		const home = await readyGlide(page, n + 1);
		expect(home.pictures.map((p) => p.pseudo)).toContain('::view-transition-new(recipe-cover)');
		await expect(tile).toHaveCSS('background-image', 'none');
		await page.evaluate(() => document.activeViewTransition?.skipTransition());
		await expect(tile).toHaveCSS('background-image', /gradient/);
	});

	// The logo leads to a list whose first screen lacks the recipe: its cover,
	// drawn or a photo, has nothing to glide to and goes with the old page. The
	// cloth stood over the new heading until the glide was over.
	test('a cover without its card on the new page leaves with the old one', async ({ page }) => {
		const token = uniqueToken();
		const drawn = await createRecipe(page, { ...loadFixture(0), title: `Alone ${token}` });
		const photo = await createRecipe(page, { ...loadFixture(0), title: `Alone photo ${token}` });
		await uploadImage(page, photo.id, tinyPng([200, 120, 40], 400, 300));
		// Newer ones, enough to fill the first screen.
		await recipes(page, 16, 'Newer');
		await page.setViewportSize({ width: 1280, height: 700 });
		for (const [slug, parts] of [
			[drawn.slug, ['recipe-cloth', 'recipe-art']],
			[photo.slug, ['recipe-cover']]
		] as const) {
			await visit(page, `/recipes/${slug}`);
			await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
			const n = await glideCount(page);
			await page.getByRole('banner').getByRole('link', { name: 'Rezepte' }).first().click();
			const glide = await readyGlide(page, n);
			const pictures = glide.pictures.map((p) => p.pseudo);
			for (const part of parts) {
				expect(pictures).not.toContain(`::view-transition-new(${part})`);
				expect(
					glide.pictures.find((p) => p.pseudo === `::view-transition-old(${part})`)?.duration,
					`${part} fades with the page`
				).toBe(80);
			}
			await glidesFinished(page, n);
		}
	});

	// Waiting for a card that is not on the list held the old page for 400ms
	// more. The page's clock stands still meanwhile, so a wait would not end.
	test('a list without the recipe is not waited on for its card', async ({ page }) => {
		const { slug } = await createRecipe(page, {
			...loadFixture(0),
			title: `Older ${uniqueToken()}`
		});
		await recipes(page, 25, 'Newer');
		await visit(page, `/recipes/${slug}`);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		const n = await glideCount(page);
		await stopNow(page);
		await page.getByRole('banner').getByRole('link', { name: 'Rezepte' }).first().click();
		expect((await readyGlide(page, n)).aborted).toBe(false);
	});

	// Every card measures its title on a copy it puts into the page and takes
	// out again. A selector that looks from the root into the whole page
	// (`:has()` on html) restyled everything for each copy, and Back stood
	// still for a second. Counted in elements, not in time, which measures the
	// machine.
	test('back to a long list does not restyle the whole page for each card', async ({
		page,
		browser
	}) => {
		const token = await recipes(page, 60, 'Styled');
		await openList(page, `/?tags=${token}&page=3`);
		await expect(cards(page)).toHaveCount(60);
		const elements = await page.evaluate(() => document.querySelectorAll('*').length);
		const n = await glideCount(page);
		await page.evaluate(() => {
			const w = window as unknown as { rootStyles: number; marksGone: number };
			w.rootStyles = w.marksGone = 0;
			new MutationObserver((all) => (w.rootStyles += all.length)).observe(
				document.documentElement,
				{ attributeFilter: ['style'] }
			);
			// A card's marks taken out of a card that stays: built twice.
			new MutationObserver((all) => {
				for (const { target, removedNodes } of all)
					if (target.isConnected && (target as Element).closest('[data-card]'))
						for (const gone of removedNodes)
							if ((gone as Element).querySelector?.('[data-marks]')) w.marksGone++;
			}).observe(document.body, { childList: true, subtree: true });
		});
		await cards(page).first().click();
		await readyGlide(page, n);
		await glidesFinished(page, n);

		await browser.startTracing(page, { categories: ['devtools.timeline'] });
		await page.goBack();
		await readyGlide(page, n + 1);
		await glidesFinished(page, n + 1);
		await expect(cards(page)).toHaveCount(60);
		const trace = JSON.parse((await browser.stopTracing()).toString()) as {
			traceEvents: { name: string; args: { elementCount?: number } }[];
		};
		const styled = trace.traceEvents
			.filter((event) => event.name === 'UpdateLayoutTree')
			.reduce((sum, event) => sum + (event.args.elementCount ?? 0), 0);
		expect(styled).toBeGreaterThan(0);
		expect(styled / elements, 'times the whole page was styled').toBeLessThan(15);
		// A property on the root restyles every card in Safari, and marks set
		// on one line first and then on the other cost a frame of 170ms there.
		const { rootStyles, marksGone } = await page.evaluate(() => {
			const w = window as unknown as { rootStyles: number; marksGone: number };
			return { rootStyles: w.rootStyles, marksGone: w.marksGone };
		});
		expect({ rootStyles, marksGone }).toEqual({ rootStyles: 0, marksGone: 0 });
	});

	// The glide's pictures lie over the page: opened under them by its
	// shortcut, a dialog came up below the bars.
	test('a dialog opened during a page change ends its glide', async ({ page }) => {
		const token = await recipes(page, 1, 'Shortcut');
		await openList(page, `/?tags=${token}`);
		await expect(cards(page)).toHaveCount(1);
		// Long enough for the shortcut to fall into it.
		await page.addStyleTag({
			content: '::view-transition-group(*) { animation-duration: 60s !important; }'
		});
		const n = await glideCount(page);
		await cards(page).click();
		await readyGlide(page, n);
		await page.keyboard.press('ControlOrMeta+k');
		await expect(page.getByRole('dialog')).toBeVisible();
		await expect(page.locator('html[data-page-transition]')).toHaveCount(0);
	});

	test.describe('on a phone', () => {
		test.use(phone);

		// The phone's own size switch (one or two per row) glides the same way.
		test('a card size change glides every card in view from its old place on a phone', async ({
			page
		}) => {
			const token = await recipes(page, 12, 'Way');
			await expectSizeGlide(page, token, ['One per row', 'Two per row'], [1, 2]);
		});

		// Pictures of a glide over the whole document lie as their groups do,
		// not as the page did: the bottom nav lay over the sheet's foot.
		test('the bars stay under a sheet that is open while the cards glide', async ({ page }) => {
			// Taller than the results may be to glide in a scope of their own.
			const token = await recipes(page, 12, 'Under');
			await openList(page, `/?tags=${token}`);
			await expect(cards(page)).toHaveCount(12);
			await page.getByRole('button', { name: /^Filters/ }).click();
			const sheet = page.getByRole('dialog', { name: 'Filters' });
			await expect(sheet).toBeVisible();
			const n = await glideCount(page);
			await sheet.getByRole('button', { name: 'Sort by' }).click();
			await page.getByRole('option', { name: 'A–Z', exact: true }).click();
			const glide = await readyGlide(page, n);
			const z = (name: string) => glide.z[name] ?? NaN;
			expect(glide.named.map(({ name }) => name)).toContain('layer-0');
			expect(z('layer-0')).toBeGreaterThan(z('bottom-nav'));
			expect(z('bottom-nav')).toBeGreaterThan(12);
			await glidesFinished(page, n);
		});

		// The held card comes to sit under the stuck row: scrolled there in one
		// frame, it was gone from under the finger.
		test('a stamp glides its card up to the row', async ({ page }) => {
			const token = uniqueToken();
			for (let i = 0; i < 8; i++) {
				const recipe = loadFixture((i % 5) + 1);
				recipe.ingredientGroups[0].ingredients.push({
					quantity: 1,
					unit: null,
					name: `${token}nut`,
					note: null
				});
				await createRecipe(page, { ...recipe, title: `Stamp ${i} ${token}`, tags: [] });
			}
			// The app scrolls in steps of its own, by the page's clock.
			await page.clock.install();
			await openList(page, `/?ingredients=${token}nut`);
			await expect(cards(page)).toHaveCount(8);
			await stopClock(page);
			const tile = page.getByRole('main').getByRole('article').nth(4);
			const top = () => tile.evaluate((card) => card.getBoundingClientRect().top);
			await tile.evaluate((card) => window.scrollBy(0, card.getBoundingClientRect().top - 450));
			const steps = [await top()];
			await tile.evaluate((card) => card.querySelector<HTMLElement>('[data-stamp]')!.click());
			for (let i = 0; i < 10; i++) {
				await page.clock.runFor(40);
				steps.push(await top());
			}
			const way = steps[0] - steps.at(-1)!;
			expect(way).toBeGreaterThan(100);
			const between = steps.filter((top) => top < steps[0] - 5 && top > steps.at(-1)! + 5);
			expect(between.length, `${steps}`).toBeGreaterThan(1);
			// Under the row, never past it.
			expect(Math.min(...steps)).toBeGreaterThan(steps.at(-1)! - 1);
		});

		// The glide went on over the page the reader had left for.
		test('a stamp stops scrolling once the page is left', async ({ page }) => {
			const token = uniqueToken();
			for (let i = 0; i < 8; i++) {
				const recipe = loadFixture((i % 5) + 1);
				recipe.ingredientGroups[0].ingredients.push({
					quantity: 1,
					unit: null,
					name: `${token}nut`,
					note: null
				});
				await createRecipe(page, { ...recipe, title: `Leave ${i} ${token}`, tags: [] });
			}
			await openList(page, `/?ingredients=${token}nut`);
			await expect(cards(page)).toHaveCount(8);
			// Long enough to leave in it.
			await page.addStyleTag({ content: ':root { --duration-glide: 60s !important; }' });
			await page
				.getByRole('main')
				.getByRole('article')
				.nth(4)
				.evaluate((card) => {
					const w = window as unknown as { scrolls: number };
					w.scrolls = 0;
					const scrollBy = window.scrollBy.bind(window);
					window.scrollBy = ((...at: [number, number]) => {
						w.scrolls++;
						scrollBy(...at);
					}) as typeof window.scrollBy;
					card.querySelector<HTMLElement>('[data-stamp]')!.click();
				});
			const scrolls = () => page.evaluate(() => (window as unknown as { scrolls: number }).scrolls);
			await expect.poll(scrolls).toBeGreaterThan(2);
			await page.evaluate(() => document.querySelector<HTMLElement>('a[href="/lists"]')!.click());
			// By the token: a list left on the page has a heading like a card's.
			await expect(cards(page).filter({ hasText: token })).toHaveCount(0);
			await page.evaluate(() => document.activeViewTransition?.skipTransition());
			const left = await scrolls();
			await frames(page, 5);
			expect(await scrolls()).toBe(left);
		});

		// Left by a link in it, a sheet fades with the page, and the bar it
		// covers with it: named, the bar's picture lay over the sheet.
		test('the bars get no picture of their own when a sheet leaves the page', async ({ page }) => {
			await openList(page, '/');
			await page.getByRole('button', { name: 'New', exact: true }).click();
			const write = page.getByRole('dialog').getByRole('button', { name: /^Write it yourself/ });
			await expect(write).toBeVisible();
			// The dim still fades as the page changes, however long the next
			// page's code takes to load.
			await stretch(page, '[data-dialog-overlay]');
			const n = await glideCount(page);
			await write.click();
			const glide = await readyGlide(page, n);
			expect(glide.pictures.length).toBeGreaterThan(0);
			expect(glide.pictures.map((p) => p.pseudo)).not.toContain(
				'::view-transition-old(bottom-nav)'
			);
			await glidesFinished(page, n);
			await expect(page).toHaveURL('/recipes/new');
		});

		// A back on a touch screen gets no glide, as its swipe draws its own
		// slide; the app's back button draws none, so it keeps the glide.
		test('the back button glides the cover home on a touch screen too', async ({ page }) => {
			const token = uniqueToken();
			await createRecipe(page, { ...loadFixture(0), title: `Glide ${token}`, tags: [token] });
			await openList(page, `/?tags=${token}`);
			await expect(cards(page)).toHaveCount(1);

			const n = await glideCount(page);
			await cards(page).click();
			await readyGlide(page, n);
			await glidesFinished(page, n);
			await expect(page).toHaveURL(/\/recipes\//);
			await stopNow(page);
			await page.getByRole('button', { name: 'Back', exact: true }).click();
			const home = await readyGlide(page, n + 1);
			expectGlidesFrom(
				home,
				'recipe-cloth',
				home.named.find((el) => el.name === 'recipe-cloth')!.rect
			);
			await glidesFinished(page, n + 1);
			await expect(page).toHaveURL(new RegExp(`tags=${token}`));
			await expect(cards(page)).toBeInViewport();

			await cards(page).click();
			await readyGlide(page, n + 2);
			await glidesFinished(page, n + 2);
			await expect(page).toHaveURL(/\/recipes\//);
			await page.goBack();
			// The URL changes before the overview has replaced the recipe; its heading has.
			await expect(
				page.getByRole('heading', { name: 'What are we cooking today?', exact: true })
			).toBeVisible();
			await expect(page).toHaveURL(new RegExp(`tags=${token}`));
			await expect(cards(page)).toBeInViewport();
			await frames(page);
			expect(await glideCount(page)).toBe(n + 3);
		});

		// The phone's photo is sticky, so it never scrolls out of view: once the
		// page has slid over it, the way back has no photo to glide home. While
		// it glides, either way, the photo leaves out the strip the sheet covers.
		for (const y of [0, 100, 600]) {
			test(`the back button glides only a photo still in view: scrolled ${y}`, async ({ page }) => {
				const token = uniqueToken();
				const recipe = await createRecipe(page, {
					...loadFixture(0),
					title: `Sheet ${token}`,
					tags: [token]
				});
				await uploadImage(page, recipe.id, tinyPng([200, 120, 40], 400, 300));
				const back = page.getByRole('button', { name: 'Back', exact: true });

				await openList(page, `/?tags=${token}`);
				await expect(cards(page)).toHaveCount(1);
				const n = await glideCount(page);
				await cards(page).click();
				// The photo glides in leaving out the 24px the sheet's edge covers.
				const into = await readyGlide(page, n);
				expect(into.named.filter((el) => el.name === 'recipe-cover')).toHaveLength(1);
				expect(into.pictures.map((p) => p.pseudo)).toContain(group('recipe-cover'));
				near(into.sides['recipe-cover'].new.lip, 24, 'arriving strip');
				expect(into.sides['recipe-cover'].old.lip).toBe(0);
				await glidesFinished(page, n);
				await expect(page.locator('[data-recipe-band] img')).toBeVisible();

				await page.evaluate((y) => window.scrollTo(0, y), y);
				await expect.poll(() => page.evaluate(() => scrollY)).toBe(y);
				const overlap = await page.evaluate(() => {
					const band = document.querySelector('[data-recipe-band]')!.getBoundingClientRect();
					const sheet = document.querySelector('[data-recipe-sheet]')!.getBoundingClientRect();
					return Math.max(0, band.bottom - sheet.top);
				});
				await stopNow(page);
				await back.click();
				const home = await readyGlide(page, n + 1);
				const named = home.named.filter((el) => el.name === 'recipe-cover');
				if (y < 600) {
					expect(named, `scrolled ${y}`).toHaveLength(1);
					near(overlap, 24 + y, `scrolled ${y} overlap`);
					expectGlidesFrom(home, 'recipe-cover', named[0].rect);
					near(home.sides['recipe-cover'].old.lip, overlap, `scrolled ${y} leaving strip`);
					expect(home.sides['recipe-cover'].new.lip).toBe(0);
				} else {
					// Under the sheet there is no photo to glide.
					expect(named, `scrolled ${y}`).toHaveLength(0);
					expect(home.pictures.map((p) => p.pseudo)).not.toContain(
						'::view-transition-old(recipe-cover)'
					);
				}
				await glidesFinished(page, n + 1);
				await expect(page).toHaveURL(new RegExp(`tags=${token}`));
				await expect(cards(page)).toBeInViewport();
			});
		}
	});
});

/** Records the duration of every animation started on the plate's tray,
 * its deck or its slot. */
async function watchTray(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as { tray: number[] };
		w.tray = [];
		const animate = Element.prototype.animate;
		Element.prototype.animate = function (keyframes, options) {
			if (this.matches('[data-tray], [data-deck], [data-slot]')) {
				w.tray.push(typeof options === 'number' ? options : Number(options?.duration ?? 0));
			}
			return animate.call(this, keyframes, options);
		};
	});
}

/** From here on the motion of what `selector` matches takes a minute, to look
 * at it on its way. Called once the page rests, which would wait for it. */
async function stretch(page: Page, selector: string) {
	await page.evaluate((selector) => {
		const animate = Element.prototype.animate;
		Element.prototype.animate = function (keyframes, options) {
			const given = typeof options === 'number' ? { duration: options } : options;
			// Svelte starts each transition from a placeholder of no length.
			const long = this.matches(selector) && Number(given?.duration ?? 0) > 100;
			return animate.call(this, keyframes, long ? { ...given, duration: 60_000 } : options);
		};
	}, selector);
}

/** The longest fold so far, in ms; under a frame counts as none. */
const trayFolds = (page: Page) =>
	page.evaluate(() => {
		const longest = Math.max(0, ...(window as unknown as { tray: number[] }).tray);
		return longest < 100 ? 0 : longest;
	});

/** Every card's place in the viewport, by its id, and the empty note's. */
const cardRects = (page: Page) =>
	page.locator('main [data-card], main [data-empty]').evaluateAll((all) =>
		Object.fromEntries(
			all.map((el) => {
				const box = el.getBoundingClientRect();
				return [(el as HTMLElement).dataset.card ?? 'empty', [box.x, box.y, box.width, box.height]];
			})
		)
	);

test.describe('the search plate', () => {
	test.beforeEach(async ({ page }) => {
		await watchGlides(page);
		await installUntil(page);
		await holdTimer(page, SKELETON);
		await watchTray(page);
	});

	// The tray opens by height, and the cards' glide, which pictures them
	// where the plate leaves them, waits for it: they end where a fresh page
	// puts them, not a tray's height too high.
	test('picking a tag folds the tray open and the cards end where they rest', async ({ page }) => {
		// A list over one and a half screens glides over the whole document,
		// the plate in the picture with the cards.
		const token = await recipes(page, 16, 'Fold');
		await page.setViewportSize({ width: 1280, height: 900 });
		// A search nothing matches: no tag row, so no tray.
		await openList(page, `/?q=${uniqueToken()}`);
		const tray = page.locator('[data-tray]');
		await expect(tray).toHaveCount(0);
		const field = page.getByRole('combobox', { name: 'Search recipes' });
		await field.fill(token.slice(0, 10));
		const n = await glideCount(page);
		await page
			.getByRole('listbox', { name: 'Suggestions' })
			.getByRole('option', { name: new RegExp(`^${token}`) })
			.click();
		await expect(cards(page)).toHaveCount(16);
		await expect.poll(() => trayFolds(page)).toBeGreaterThan(0);
		const glide = await readyGlide(page, n);
		await glidesFinished(page, n);
		await expect.poll(() => tray.evaluate((el) => el.getAnimations().length)).toBe(0);
		const glided = await cardRects(page);
		await openList(page, page.url());
		await expect(cards(page)).toHaveCount(16);
		await expect(tray).toBeVisible();
		await expect.poll(() => cardRects(page)).toEqual(glided);
		// And in flight: the new pictures end there too, so no card jumps
		// as the glide hands back to the page.
		expect(glide.cards).toEqual(glided);
	});

	// Here the tray changes inside the glide's own change: the list that
	// comes back empty takes the at-home row with it, after a list long
	// enough that the glide pictures the whole document. The new picture
	// must show the row gone, or the note glides to a row's height too low
	// and jumps.
	test('a filter that empties a long list glides the note to where it rests', async ({ page }) => {
		const token = uniqueToken();
		for (let i = 0; i < 16; i++) {
			const recipe = loadFixture((i % 5) + 1);
			recipe.ingredientGroups[0].ingredients.push({
				quantity: 1,
				unit: null,
				name: `${token}nut`,
				note: null
			});
			await createRecipe(page, { ...recipe, title: `Long ${i} ${token}`, tags: [] });
		}
		await page.setViewportSize({ width: 1280, height: 700 });
		await openList(page, `/?ingredients=${token}nut`);
		await expect(cards(page)).toHaveCount(16);
		await expect(page.locator('[data-slot]')).toBeVisible();
		await page.getByRole('button', { name: 'Filters', exact: true }).click();
		const n = await glideCount(page);
		await page.getByRole('switch', { name: 'Favorites only' }).click();
		const glide = await readyGlide(page, n);
		await glidesFinished(page, n);
		await expect(cards(page)).toHaveCount(0);
		await expect(page.locator('[data-slot]')).toHaveCount(0);
		const rest = await cardRects(page);
		expect(Object.keys(rest)).toEqual(['empty']);
		expect(glide.cards).toEqual(rest);
	});

	// The at-home row handing itself to a focused card's foot and back is
	// one row moving: nothing of the tray folds, so no card is pushed.
	test('focusing a card and "Done" fold nothing of the tray', async ({ page }) => {
		const token = uniqueToken();
		for (let i = 0; i < 4; i++) {
			const recipe = loadFixture((i % 5) + 1);
			recipe.ingredientGroups[0].ingredients.push({
				quantity: 1,
				unit: null,
				name: `${token}nut`,
				note: null
			});
			await createRecipe(page, { ...recipe, title: `Foot ${i} ${token}`, tags: [] });
		}
		await page.setViewportSize({ width: 1280, height: 800 });
		// Tags after the list would open the tray further.
		await holdTimer(page, TAGS_WAIT);
		await openList(page, `/?ingredients=${token}nut`);
		await expect(page.locator('[data-slot]')).toBeVisible();
		await atRest(page);
		await page.evaluate(() => ((window as unknown as { tray: number[] }).tray = []));
		await page
			.getByRole('main')
			.getByRole('article')
			.first()
			.getByRole('button', { name: /missing/ })
			.click();
		const done = page.getByRole('button', { name: 'Done', exact: true });
		await expect(done).toBeVisible();
		await done.click();
		await expect(page.locator('[data-slot]')).toBeVisible();
		await frames(page, 2);
		await expect.poll(() => trayFolds(page)).toBe(0);
	});

	// The first Back's list waits for the plate to end its fold; a second Back
	// in that wait has asked for its own list and place.
	test('a second Back while the plate folds keeps its own place', async ({ page }) => {
		const token = uniqueToken();
		for (let i = 0; i < 24; i++) {
			await createCollection(page, { title: `${token} ${i}` });
			// Too few to scroll as far down as the collections.
			if (i < 8) {
				await createRecipe(page, { ...loadFixture(1), title: `${token} ${i}`, tags: [token] });
			}
		}
		await page.setViewportSize({ width: 1280, height: 700 });
		const y = () => page.evaluate(() => scrollY);
		const scrollTo = async (to: number) => {
			await page.evaluate((at) => window.scrollTo(0, at), to);
			await expect.poll(y).toBe(to);
		};
		const collections = page.locator('main article.collection-card');
		const recipeCards = page.locator('main article[data-card]:not(.collection-card)');
		const turn = (name: string) =>
			plate(page)
				.getByRole('radiogroup', { name: 'Show' })
				.getByRole('radio', { name })
				.evaluate((el: HTMLElement) => el.click());
		await openList(page, `/?scope=collections&q=${token}`);
		await expect(collections).toHaveCount(24);
		await scrollTo(700);
		await turn('Recipes');
		await expect(recipeCards).toHaveCount(8);
		await finishMotion(page);
		await scrollTo(100);
		// A single one now: too short a page to hold the place asked for.
		await page.route('**/api/v1/collections?*', async (route) => {
			const response = await route.fetch();
			const list = await response.json();
			await route.fulfill({ json: { ...list, items: list.items.slice(0, 1), total: 1 } });
		});
		await turn('Collections');
		await expect(collections).toHaveCount(1);
		await finishMotion(page);
		await scrollTo(0);
		await page.unroute('**/api/v1/collections?*');

		// Long enough for the second Back to fall into the first one's wait.
		await page.addStyleTag({ content: ':root { --duration-glide: 60s !important; }' });
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		let asked = false;
		await page.route('**/api/v1/collections?*', async (route) => {
			asked = true;
			await held;
			await route.continue().catch(() => {});
		});
		const recipes = page.waitForResponse((r) => r.url().includes('/api/v1/recipes?'));
		await page.evaluate(() => history.back());
		await (await recipes).finished();
		await expect.poll(() => trayFolds(page)).toBeGreaterThan(0);
		await page.evaluate(() => history.back());
		await expect.poll(() => asked).toBe(true);
		await finishMotion(page);
		await frames(page, 4);
		release();
		await expect(collections).toHaveCount(24);
		await expect.poll(y).toBe(700);
	});

	// Measured over the glide still running, the row ended at the height it
	// had in that moment.
	test('a fold pressed again on its way ends at its own height', async ({ page }) => {
		await page.setViewportSize({ width: 360, height: 780 });
		const tags = Array.from({ length: 10 }, () => uniqueToken().slice(0, 14));
		await openList(page, `/?maxMinutes=90&tags=${tags.join(',')}`);
		await expect(plate(page).getByRole('button', { name: /^\+\d+ more/ })).toBeVisible();
		await stretch(page, '[data-glides]');
		const { rest, end } = await plate(page)
			.getByRole('button', { name: /^\+\d+ more/ })
			.evaluate(async (button: HTMLElement) => {
				const row = document.getElementById(button.getAttribute('aria-controls')!)!;
				const rest = row.offsetHeight;
				const glide = () =>
					row
						.closest('[data-glides]')!
						.getAnimations()
						.find((a) => a.id === 'glide-height');
				const next = (before?: Animation) =>
					window.until(() => {
						const now = glide();
						return now === before ? undefined : now;
					}, 'the row folding');
				button.click();
				const first = await next();
				first.pause();
				first.currentTime = 20_000;
				button.click();
				const back = await next(first);
				const frames = (back.effect as KeyframeEffect).getKeyframes();
				return { rest, end: parseFloat(String(frames.at(-1)!.height)) };
			});
		expect(end).toBeCloseTo(rest, 0);
	});

	// What the collections do not use folds away with the plate's own fold,
	// and opens again on the way back; folded, nothing of it is left to focus.
	test('the scope switch folds the tray shut and open again', async ({ page }) => {
		const token = await recipes(page, 2, 'Scope');
		await openList(page, `/?tags=${token}`);
		const tray = page.locator('[data-tray]');
		await expect(tray).toBeVisible();
		const height = (await tray.boundingBox())!.height;
		const scope = plate(page).getByRole('radiogroup', { name: 'Show' });
		await scope.getByRole('radio', { name: 'Collections' }).click();
		await expect.poll(() => trayFolds(page)).toBeGreaterThan(0);
		await expect(tray).toHaveCount(0);
		await page.evaluate(() => ((window as unknown as { tray: number[] }).tray = []));
		await scope.getByRole('radio', { name: 'Recipes' }).click();
		await expect.poll(() => trayFolds(page)).toBeGreaterThan(0);
		await expect(tray).toBeVisible();
		await expect.poll(() => tray.evaluate((el) => el.getAnimations().length)).toBe(0);
		expect((await tray.boundingBox())!.height).toBe(height);
	});

	/**
	 * Presses a control of the plate and reads the plate at points of its
	 * fold, the animations held still, so a busy machine that drops frames
	 * reads the same. `needs` names the fold to wait for where the press asks
	 * the server first.
	 */
	const foldBy = (control: Locator, needs = '*') =>
		control.evaluate(async (pressed: HTMLElement, needs) => {
			const search = document.querySelector('search')!;
			const well = search.querySelector('[data-well]')!;
			/** How much of an element shows, its boxes' opacity included. */
			const seen = (el: Element) => {
				let opacity = 1;
				for (let at: Element | null = el; at && at !== well; at = at.parentElement) {
					opacity *= Number(getComputedStyle(at).opacity);
				}
				return opacity;
			};
			/** How far what lies in the tray ends from its lower edge, how many
			 * controls stand in it, and how much the faintest shows. */
			const foot = () => {
				const tray = search.querySelector('[data-tray]');
				if (!tray) return null;
				const end = (el: Element) => el.getBoundingClientRect().bottom;
				const rows = [...tray.querySelectorAll('button')];
				return {
					off: end(tray.firstElementChild!) - end(tray),
					rows: rows.length,
					faintest: Math.min(...rows.map(seen))
				};
			};
			const read = () => ({
				height: search.getBoundingClientRect().height,
				foot: foot(),
				input: well.querySelector('input')!.getBoundingClientRect().x,
				tools: search.querySelector('[data-tools]')?.getBoundingClientRect().width ?? 0,
				// From ⌘K to the field's right edge.
				hint:
					well.getBoundingClientRect().right -
					well.querySelector('kbd')!.getBoundingClientRect().right,
				// The chip or the field's text, whichever shows more.
				content: Math.max(...[...well.querySelectorAll('[data-token], input')].map(seen))
			});
			const before = read();
			pressed.click();
			// Svelte puts a placeholder of no length before each fold.
			const folds = () =>
				search.getAnimations({ subtree: true }).filter((a) =>
					(a.effect as KeyframeEffect).target?.matches(
						// The box around the tray opens as the typing ends.
						':has(> * > [data-tray]), [data-tray], [data-deck], [data-slot], [data-tools], [data-glides], [data-well] *'
					)
				);
			const length = (a: Animation) => Number(a.effect!.getComputedTiming().duration);
			const target = (a: Animation) => (a.effect as KeyframeEffect).target as HTMLElement;
			const all = await window.until(() => {
				const all = folds();
				const there = all.some((a) => target(a).matches(needs));
				return there && all.every((a) => length(a) > 100) ? all : undefined;
			}, `the plate folding: ${needs}`);
			all.forEach((a) => a.pause());
			const steps = [0, 0.25, 0.4, 0.5, 0.75, 0.999].map((t) => {
				// One clock for all: a picture of what left fades in half the time.
				for (const a of all) a.currentTime = Math.min(t * 240, length(a) - 0.1);
				return read();
			});
			const folded = [...new Set(all.map((a) => Object.keys(target(a).dataset)[0]))]
				.filter(Boolean)
				.sort();
			all.forEach((a) => a.finish());
			return { before, steps, folded };
		}, needs);
	const scopeRadio = (page: Page, name: 'Recipes' | 'Collections') =>
		plate(page).getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name });
	const foldTo = (page: Page, name: 'Recipes' | 'Collections') => foldBy(scopeRadio(page, name));
	/** Picks one scope after the other, each while the plate is on its way
	 * from the one before. */
	const quickly = (page: Page, names: ('Recipes' | 'Collections')[]) =>
		plate(page).evaluate(async (search, names) => {
			let last: Animation | undefined;
			for (const name of names) {
				const scope = [...search.querySelectorAll<HTMLElement>('[role="radio"]')].find((el) =>
					el.textContent!.includes(name)
				)!;
				if (scope.ariaChecked === 'true') continue;
				scope.click();
				const length = (a: Animation) => Number(a.effect!.getComputedTiming().duration);
				last = await window.until(
					() =>
						search
							.querySelector('[data-tray]')
							?.getAnimations()
							.find((a) => a !== last && length(a) > 1),
					`the tray on its way to the ${name}`
				);
				for (const a of search.getAnimations({ subtree: true })) a.currentTime = length(a) / 3;
			}
		}, names);

	const LONG = ['Sonnenblumenkerne', 'Kartoffelstärke', 'Wacholderbeeren', 'Frühlingszwiebeln'];
	/** Opens the chips' list, the plate at rest: its tray folds open as the
	 * tags and the at-home row arrive. */
	async function chipped(page: Page, names: string[]) {
		const recipe = loadFixture(1);
		recipe.ingredientGroups[0].ingredients.push(
			...[...names, `${uniqueToken()}nut`].map((name) => ({
				quantity: 1,
				unit: null,
				name,
				note: null
			}))
		);
		await createRecipe(page, recipe);
		await openList(
			page,
			`/?${names.map((n) => `ingredients=${encodeURIComponent(n)}`).join('&')}&sort=title`
		);
		await expect(cards(page).first()).toBeVisible();
		await atRest(page);
	}
	async function atRest(page: Page) {
		await expect(page.locator('[data-tray]')).toBeVisible();
		await expect
			.poll(() => plate(page).evaluate((el) => el.getAnimations({ subtree: true }).length))
			.toBe(0);
	}
	const plateHeight = async (page: Page) => (await plate(page).boundingBox())!.height;

	// The tools and the chips are what the collections do not use beside the
	// tray: with the chips on two lines the plate used to jump a line.
	test('the scope switch folds the tools and the chips with the tray', async ({ page }) => {
		await createCollection(page, { title: `${uniqueToken()} Da` });
		await page.setViewportSize({ width: 1280, height: 900 });
		await chipped(page, LONG);
		const chips = plate(page).locator('[data-token]');
		await expect(chips).toHaveCount(4);
		const lines = new Set(
			await chips.evaluateAll((all) => all.map((el) => (el as HTMLElement).offsetTop))
		);
		expect(lines.size, 'the chips stand on two lines').toBe(2);
		const open = await plateHeight(page);

		// A grid before any fold: Firefox takes no `display` from keyframes, and
		// there the tray stood open until it was gone. No project runs Firefox.
		for (const box of await page.locator('[data-tray], [data-deck], [data-slot]').all()) {
			await expect(box).toHaveCSS('display', 'grid');
		}

		const shut = await foldTo(page, 'Collections');
		expect(shut.folded).toEqual(['line', 'tools', 'tray', 'well']);
		expect(shut.steps[0].height).toBeCloseTo(shut.before.height, 0);
		expect(shut.steps[0].tools).toBeCloseTo(shut.before.tools, 0);
		for (let i = 1; i < shut.steps.length; i++) {
			expect(shut.steps[i].height).toBeLessThan(shut.steps[i - 1].height);
			expect(shut.steps[i].tools).toBeLessThan(shut.steps[i - 1].tools);
		}
		await expect(chips).toHaveCount(0);
		await expect(page.locator('[data-tools]')).toHaveCount(0);
		const folded = await plateHeight(page);
		// No jump as the fold hands over to the plate at rest: neither the
		// tray's rule nor the field's text stands elsewhere a moment before.
		expect(Math.abs(shut.steps.at(-1)!.height - folded)).toBeLessThan(0.5);
		const inputX = () =>
			plate(page)
				.locator('[data-well] input')
				.evaluate((el) => el.getBoundingClientRect().x);
		const x = await inputX();
		expect(shut.steps.map((step) => step.input)).toEqual(shut.steps.map(() => x));

		// A real click ends a glide still under way (`takeClick`); this one is
		// scripted, and during a glide over the document the plate stands still.
		await expect(page.locator('main .collection-card').first()).toBeVisible();
		await expect(page.locator('[data-card-transition]')).toHaveCount(0);
		const back = await foldTo(page, 'Recipes');
		expect(back.folded).toEqual(['line', 'tools', 'tray', 'well']);
		expect(Math.abs(back.steps[0].height - folded)).toBeLessThan(0.5);
		for (let i = 1; i < back.steps.length; i++) {
			expect(back.steps[i].height).toBeGreaterThan(back.steps[i - 1].height);
		}
		await atRest(page);
		await expect.poll(() => plateHeight(page)).toBe(open);
		expect(Math.abs(back.steps.at(-1)!.height - open)).toBeLessThan(0.5);
		expect(back.steps.at(-1)!.input).toBe(await inputX());
		// The tray is a drawer: its rows ride the plate's edge, all there and at
		// full strength. Fading with the height, they were gone half way, and an
		// empty box closed after them.
		const rows = shut.before.foot!.rows;
		expect(rows).toBeGreaterThan(0);
		for (const { foot } of [...shut.steps, ...back.steps]) {
			expect(Math.abs(foot!.off)).toBeLessThan(0.5);
			expect(foot!.rows).toBe(rows);
			expect(foot!.faintest).toBeGreaterThan(0.95);
		}
		// ⌘K rides the field's right edge both ways: held with the chips' box,
		// it stood in the middle of the field still wide.
		for (const turn of [shut, back]) {
			const gaps = [turn.before, ...turn.steps].map((step) => step.hint);
			const [start, end] = [gaps[0], gaps.at(-1)!];
			expect(Math.abs(gaps[1] - start)).toBeLessThan(0.5);
			for (const gap of gaps) {
				expect(gap).toBeGreaterThan(Math.min(start, end) - 0.5);
				expect(gap).toBeLessThan(Math.max(start, end) + 0.5);
			}
		}
	});

	// The cards waited for the plate's fold, then all went out before the
	// others came in: the whole list blinked.
	test('the scopes dissolve into each other while the plate folds', async ({ page }) => {
		const token = await recipes(page, 2, 'Dissolve');
		await createCollection(page, { title: `${token} Da` });
		await page.setViewportSize({ width: 1280, height: 900 });
		await openList(page, '/');
		await expect(cards(page).first()).toBeVisible();
		// The tags' row comes after the first list where many are in use.
		await expect(page.locator('[data-tray]')).toBeVisible();
		await atRest(page);
		const n = await glideCount(page);
		await stretch(page, '[data-layer], [data-tray]');
		const turn = (name: 'Recipes' | 'Collections') =>
			plate(page).evaluate(async (search, name) => {
				[...search.querySelectorAll<HTMLElement>('[role="radio"]')]
					.find((el) => el.textContent!.includes(name))!
					.click();
				const layers = () => [...document.querySelectorAll<HTMLElement>('[data-layer]')];
				const running = () => layers().map((el) => el.getAnimations()[0]);
				// Svelte starts from a placeholder; the real one lasts the glide.
				// The tray unfolds once its tags are there, still in one motion.
				await window.until(
					() =>
						layers().length === 2 &&
						running().every((a) => a?.effect?.getComputedTiming().duration === 60_000) &&
						document.querySelector('[data-tray]')?.getAnimations().length,
					'both lists dissolving while the plate folds'
				);
				const sums = [15_000, 30_000, 45_000].map((at) => {
					for (const a of running()) {
						a.pause();
						a.currentTime = at;
					}
					return layers().reduce((sum, el) => sum + Number(getComputedStyle(el).opacity), 0);
				});
				const inert = layers().filter((el) => el.inert).length;
				return { sums, inert };
			}, name);
		const check = (seen: Awaited<ReturnType<typeof turn>>) => {
			for (const sum of seen.sums) expect(sum).toBeCloseTo(1, 1);
			expect(seen.inert).toBe(1);
		};
		check(await turn('Collections'));
		await finishMotion(page);
		await expect(page.locator('[data-layer]')).toHaveCount(1);
		// Not `atRest`: the collections have no tray, and the fold takes it away.
		await expect(page.locator('[data-tray]')).toHaveCount(0);

		// Back to a list shown before: at once, its answer still on the way.
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		await page.route('**/api/v1/recipes?*', async (route) => {
			await held;
			await route.continue().catch(() => {});
		});
		check(await turn('Recipes'));
		await finishMotion(page);
		await expect(page.locator('[data-layer]')).toHaveCount(1);
		await expect(cards(page).first()).toBeVisible();
		await expect(page.locator('main .collection-card')).toHaveCount(0);
		release();
		await atRest(page);
		expect(await glideCount(page)).toBe(n);
	});

	// Safari painted both lists whole for the dissolve, and the plate stood
	// still for a quarter of a second.
	test('a scope switch paints no card out of sight', async ({ page }) => {
		const token = await recipes(page, 12, 'Unseen');
		await createCollection(page, { title: `${token} Da` });
		await page.setViewportSize({ width: 390, height: 500 });
		await openList(page, '/?scope=collections');
		await expect(page.locator('main .collection-card').first()).toBeVisible();
		await stretch(page, '[data-layer]');
		const seen = await plate(page).evaluate(async (search) => {
			// Each scroll listener the switch adds: gone with its end?
			const heard: (AbortSignal | undefined)[] = [];
			const listen = window.addEventListener;
			window.addEventListener = (
				type: string,
				listener: EventListenerOrEventListenerObject,
				options?: boolean | AddEventListenerOptions
			) => {
				if (type === 'scroll') heard.push(typeof options === 'object' ? options.signal : undefined);
				listen.call(window, type, listener, options);
			};
			const all = () => [
				...document.querySelectorAll<HTMLElement>('[data-layer]:not([inert]) [data-card]')
			];
			const hidden = () => all().filter((el) => getComputedStyle(el).visibility === 'hidden');
			[...search.querySelectorAll<HTMLElement>('[role="radio"]')]
				.find((el) => el.textContent!.includes('Recipes'))!
				.click();
			await window.until(() => hidden().length, 'a card hidden for the dissolve');
			const highest = Math.min(...hidden().map((el) => el.getBoundingClientRect().top));
			for (const layer of document.querySelectorAll('[data-layer]'))
				for (const a of layer.getAnimations()) a.finish();
			await window.until(
				() => document.querySelectorAll('[data-layer]').length === 1 && !hidden().length,
				'every card shown after the dissolve'
			);
			return {
				highest,
				cards: all().length,
				listening: heard.filter((signal) => !signal?.aborted).length
			};
		});
		expect(seen.highest, 'only below the window').toBeGreaterThan(500);
		expect(seen.cards).toBeGreaterThan(11);
		expect(seen.listening, 'scroll listeners left').toBe(0);
	});

	test('a scroll while the lists dissolve finds every card', async ({ page }) => {
		const token = await recipes(page, 12, 'Scrolled');
		await createCollection(page, { title: `${token} Da` });
		await page.setViewportSize({ width: 390, height: 500 });
		await openList(page, '/?scope=collections');
		await expect(page.locator('main .collection-card').first()).toBeVisible();
		await stretch(page, '[data-layer]');
		const hidden = await plate(page).evaluate(async (search) => {
			const cards = () =>
				[...document.querySelectorAll<HTMLElement>('[data-layer]:not([inert]) [data-card]')].filter(
					(el) => getComputedStyle(el).visibility === 'hidden'
				).length;
			[...search.querySelectorAll<HTMLElement>('[role="radio"]')]
				.find((el) => el.textContent!.includes('Recipes'))!
				.click();
			await window.until(cards, 'a card hidden for the dissolve');
			// After the page's own listener, which is there by now.
			let left = -1;
			addEventListener('scroll', () => (left = cards()), { once: true });
			scrollBy(0, 40);
			await window.until(() => left >= 0, 'the scroll');
			return left;
		});
		expect(hidden).toBe(0);
	});

	test('a scope switch at once leaves no card hidden', async ({ page }) => {
		const token = await recipes(page, 12, 'Shown');
		await createCollection(page, { title: `${token} Da` });
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.setViewportSize({ width: 390, height: 500 });
		await openList(page, '/?scope=collections');
		await expect(page.locator('main .collection-card').first()).toBeVisible();
		await plate(page).getByRole('radio', { name: 'Recipes' }).click();
		await expect(page.locator('main [data-card]').nth(11)).toBeAttached();
		await frames(page, 4);
		const hidden = await page
			.locator('main [data-card]')
			.evaluateAll(
				(all) => all.filter((el) => getComputedStyle(el).visibility === 'hidden').length
			);
		expect(hidden).toBe(0);
	});

	// The recipes' ingredients stay in the URL of the collections, whose list
	// they do not turn.
	test('the collections glide with an ingredient kept from the recipes', async ({ page }) => {
		const token = uniqueToken();
		for (const name of ['Bread', 'Soup']) {
			await createCollection(page, { title: `${name} ${token}` });
		}
		await openList(page, `/?scope=collections&q=${token}&ingredients=Salt`);
		await expect(cards(page)).toHaveCount(2);
		await glidesFinished(page);
		const n = await glideCount(page);
		await page.evaluate((href) => {
			const link = document.createElement('a');
			link.href = href;
			document.body.append(link);
			link.click();
			link.remove();
		}, `/?scope=collections&q=Bread+${token}&ingredients=Salt`);
		await expect(cards(page)).toHaveCount(1);
		expect(await glideCount(page)).toBe(n + 1);
	});

	// The first ingredient, or the last one gone, turns the whole list: its
	// heading outlived the plate's fold, and the cards moved only after it.
	test('the last ingredient goes with its heading while the plate folds', async ({ page }) => {
		const token = uniqueToken();
		const recipe = loadFixture(1);
		recipe.ingredientGroups[0].ingredients.push({
			quantity: 1,
			unit: null,
			name: `${token}nut`,
			note: null
		});
		await createRecipe(page, { ...recipe, title: `Turn ${token}` });
		await openList(page, `/?ingredients=${token}nut`);
		await expect(cards(page)).toHaveCount(1);
		await expect(page.locator('[data-slot]')).toBeVisible();
		await atRest(page);
		const n = await glideCount(page);
		await stretch(page, '[data-layer]');
		const seen = await plate(page).evaluate(async (search) => {
			search.querySelector<HTMLElement>('[data-token] button')!.click();
			const layers = () => [...document.querySelectorAll<HTMLElement>('[data-layer]')];
			await window.until(
				() =>
					layers().length === 2 &&
					layers().every(
						(el) => el.getAnimations()[0]?.effect?.getComputedTiming().duration === 60_000
					),
				'both lists dissolving'
			);
			return layers().map((el) => ({ inert: el.inert, heading: !!el.querySelector('h2') }));
		});
		expect(seen).toHaveLength(2);
		expect(seen).toContainEqual({ inert: true, heading: true });
		expect(seen).toContainEqual({ inert: false, heading: false });
		await finishMotion(page);
		await expect(page.locator('[data-layer]')).toHaveCount(1);
		await expect(page.locator('[data-slot]')).toHaveCount(0);
		expect(await glideCount(page)).toBe(n);
	});

	// Every chip the pick moved slid to its place, through the others.
	test('only the picked tag travels along the row', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		// Enough chips ahead of the last one for it to travel past.
		const tags = [uniqueToken(), uniqueToken(), uniqueToken()];
		for (const title of ['One', 'Two']) {
			await createRecipe(page, { ...loadFixture(1), title: `${title} ${tags[0]}`, tags });
		}
		await openList(page, `/?q=${tags[0]}`);
		await expect(cards(page)).toHaveCount(2);
		await atRest(page);
		await stretch(page, '[data-tag]');
		const { picked, moved, faded } = await page.locator('[data-deck]').evaluate(async (deck) => {
			const button = [
				...deck.querySelectorAll<HTMLElement>('[role="group"] button[aria-pressed]')
			].at(-1)!;
			const name = (el: Element) => el.textContent!.trim().split(/\s/)[0];
			const picked = name(button);
			const moved = new Set<string>();
			const faded = new Set<string>();
			button.click();
			await window.until(() => {
				for (const a of deck.getAnimations({ subtree: true })) {
					const { target } = a.effect as KeyframeEffect;
					const chip = target?.parentElement?.closest('[role="group"]') ? target : null;
					if (!chip || a instanceof CSSTransition) continue;
					const [frame] = (a.effect as KeyframeEffect).getKeyframes();
					(frame.translate || frame.transform ? moved : faded).add(name(chip));
				}
				return moved.size;
			}, 'a chip on its way');
			return { picked, moved: [...moved], faded: [...faded] };
		});
		expect(moved).toEqual([picked]);
		expect(faded.length).toBeGreaterThan(0);
	});

	// While the cards glide the plate holds still, and the row did nothing: the
	// chip's first travel ran on over the new layout, past its place.
	test('a tag undone on its way turns back to its place', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 400 });
		const tags = [uniqueToken(), uniqueToken(), uniqueToken()];
		// A list much taller than the window glides over the whole document,
		// which holds the plate still; the last tag leaves one card out.
		for (let i = 0; i < 7; i++) {
			await createRecipe(page, {
				...loadFixture(1),
				title: `Turn ${i} ${tags[0]}`,
				tags: i ? tags : tags.slice(0, 2)
			});
		}
		await openList(page, `/?q=${tags[0]}`);
		await expect(cards(page)).toHaveCount(7);
		await atRest(page);
		// Both ways last until the test has looked, and the cards' glide with
		// them, which holds the plate still.
		await page.addStyleTag({
			content: '::view-transition-group(*) { animation-duration: 60s !important; }'
		});
		await stretch(page, '[data-tag]');
		const { rest, turned, path } = await page.locator('[data-deck]').evaluate(async (deck) => {
			const name = [
				...deck.querySelectorAll<HTMLElement>('[role="group"] [data-tag]:not([inert])')
			].at(-1)!.dataset.tag;
			const chip = () =>
				deck.querySelector<HTMLElement>(`[role="group"] [data-tag="${name}"]:not([inert])`)!;
			const x = () => chip().getBoundingClientRect().x;
			const click = () => chip().querySelector('button')!.click();
			const rest = x();
			const place = chip().offsetLeft;
			click();
			const there = await window.until(
				() => deck.closest('[data-still]') && chip().getAnimations()[0],
				'the chip on its way in a plate that holds still'
			);
			there.pause();
			there.currentTime = 30_000;
			const turned = x();
			// Every answer that lands on the way may send the chip on anew: the way
			// looked at is the one started once the row has its old order again,
			// as it starts, for a look later meets layouts never painted.
			let path: number[] | undefined;
			const animate = Element.prototype.animate;
			Element.prototype.animate = function (...how) {
				const way = animate.apply(this, how);
				if (path || this !== chip() || chip().offsetLeft !== place) return way;
				way.pause();
				path = [0, 0.25, 0.5, 0.75, 0.999].map((at) => {
					way.currentTime = at * 60_000;
					return x();
				});
				way.finish();
				path.push(x());
				return way;
			};
			click();
			await window.until(() => path, 'the chip turning back');
			return { rest, turned, path: path! };
		});
		expect(turned, 'it was on its way').toBeLessThan(rest - 20);
		near(path[0], turned, 'turns round where it is');
		expect(Math.max(...path), 'never past its place').toBeLessThan(rest + 1);
		near(path.at(-1)!, rest, 'ends at its place');
	});

	// Each pick faded every chip in from nothing, so quick ones emptied the row.
	test('quick picks leave the other tags in sight', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		const tags = [uniqueToken(), uniqueToken(), uniqueToken()];
		for (const title of ['One', 'Two']) {
			await createRecipe(page, { ...loadFixture(1), title: `${title} ${tags[0]}`, tags });
		}
		await openList(page, `/?q=${tags[0]}`);
		await expect(cards(page)).toHaveCount(2);
		await atRest(page);
		await stretch(page, '[data-tag]');
		const palest = await page.locator('[data-deck]').evaluate(async (deck) => {
			// How visible each chip that fades in sets off.
			let from: number[] = [];
			const animate = Element.prototype.animate;
			Element.prototype.animate = function (keyframes, options) {
				const opacity = (keyframes as PropertyIndexedKeyframes).opacity as number[] | undefined;
				if (opacity && this.matches('[data-tag]:not([inert])')) from.push(+opacity[0]);
				return animate.call(this, keyframes, options);
			};
			const chips = () => [
				...deck.querySelectorAll<HTMLElement>('[role="group"] [data-tag]:not([inert])')
			];
			const name = chips().at(-1)!.dataset.tag;
			const click = () =>
				chips()
					.find((chip) => chip.dataset.tag === name)!
					.querySelector('button')!
					.click();
			click();
			await window.until(() => from.length, 'a chip fading in after the first pick');
			from = [];
			click();
			await window.until(() => from.length, 'a chip fading in after the second pick');
			return Math.min(...from);
		});
		expect(palest).toBeGreaterThan(0.45);
	});

	// The number went in one frame, and the room it left glided shut empty.
	test('the last filter takes its number along with the room', async ({ page }) => {
		const token = uniqueToken();
		await createRecipe(page, { ...loadFixture(1), title: `Count ${token}`, tags: [token] });
		await openList(page, `/?q=${token}&tags=${token}`);
		await expect(cards(page)).toHaveCount(1);
		await atRest(page);
		await stretch(page, '[data-tools] *');
		const filters = plate(page).locator('[data-tools] button').filter({ hasText: 'Filters' });
		const wide = (await filters.boundingBox())!.width;
		await plate(page)
			.getByRole('button', { name: new RegExp(`^${token}`) })
			.click();
		const [early, late] = await filters.evaluate(async (button) => {
			const number = () =>
				[...button.querySelectorAll('span')].find(
					(el) => el.textContent === '1' && !el.children.length
				);
			const running = await window.until(() => {
				const all = button.getAnimations({ subtree: true });
				const shuts = all.some(
					(a) => 'width' in ((a.effect as KeyframeEffect).getKeyframes()[0] ?? {})
				);
				return shuts && number() ? all : undefined;
			}, 'the room of the number shutting, the number in it');
			return [0.3, 0.99].map((at) => {
				for (const a of running) {
					a.pause();
					a.currentTime = at * Number(a.effect!.getComputedTiming().duration);
				}
				// Its room clips it, so that must be as tall.
				const room = number()!.closest('[data-glides], .relative')!;
				return {
					width: button.getBoundingClientRect().width,
					cut: room.getBoundingClientRect().height,
					number: +getComputedStyle(number()!).opacity
				};
			});
		});
		expect(early.width, 'the room shuts').toBeLessThan(wide - 1);
		expect(early.cut).toBeGreaterThan(19);
		expect(early.number, 'still there as its room shuts').toBeGreaterThan(0.3);
		expect(late.number, 'gone at the end').toBeLessThan(0.2);
	});

	// The plate holds its height still while the cards glide, and the number was
	// gone at once.
	test('a filter undone while the cards glide takes its number along', async ({ page }) => {
		// Taller than the results may be to glide in a scope of their own.
		const token = await recipes(page, 12, 'Undone');
		const tag = uniqueToken();
		await createRecipe(page, { ...loadFixture(1), title: `Tagged ${token}`, tags: [tag] });
		await openList(page, `/?q=${token}`);
		await expect(cards(page)).toHaveCount(13);
		await atRest(page);
		// The cards glide, and the number fades, until the test has looked.
		await page.addStyleTag({
			content: '::view-transition-group(*) { animation-duration: 60s !important; }'
		});
		await stretch(page, '[data-tools] [inert]');
		const still = await plate(page).evaluate(async (search, name) => {
			const tag = () =>
				search.querySelector<HTMLElement>(`[data-deck] [data-tag="${name}"]:not([inert]) button`)!;
			const count = '[data-tools] button [aria-hidden].bg-primary';
			tag().click();
			await window.until(
				() => search.matches('[data-still]') && search.querySelector(`${count}:not([inert])`),
				'the number in a plate that holds still'
			);
			tag().click();
			await window.until(
				() => !search.querySelector(`${count}:not([inert])`),
				'the number gone from the button'
			);
			return {
				still: search.matches('[data-still]'),
				picture: !!search.querySelector(`${count}[inert]`)
			};
		}, tag);
		expect(still).toEqual({ still: true, picture: true });
	});

	// The badge of the first filter took the sort's label, and the field jumped.
	test('the first tag leaves the plate its fold', async ({ page }) => {
		const token = uniqueToken();
		await createRecipe(page, { ...loadFixture(1), title: `Fold ${token}`, tags: [token] });
		await openList(page, `/?q=${token}`);
		await expect(cards(page)).toHaveCount(1);
		const layout = () => plate(page).getAttribute('data-layout');
		// The narrowest plate with every label: a few px more tip it.
		await expect(plate(page)).toHaveAttribute('data-layout', 'one fold0');
		const narrowest = await plate(page).evaluate(async (search: HTMLElement) => {
			/** The plate folds in its own observer, which hears of a width before this later one. */
			const fits = async (width: number) => {
				search.style.width = `${width}px`;
				await new Promise<void>((done) =>
					new ResizeObserver((_, once) => {
						once.disconnect();
						done();
					}).observe(search)
				);
				return search.dataset.layout === 'one fold0';
			};
			let [tight, wide] = [300, Math.floor(search.getBoundingClientRect().width)];
			while (wide - tight > 1) {
				const middle = Math.floor((tight + wide) / 2);
				if (await fits(middle)) wide = middle;
				else tight = middle;
			}
			await fits(wide);
			return wide;
		});
		expect(narrowest).toBeGreaterThan(301);
		await expect(plate(page)).toHaveAttribute('data-layout', 'one fold0');
		const tag = plate(page).getByRole('button', { name: new RegExp(`^${token}`) });
		await tag.click();
		await expect(tag).toHaveAttribute('aria-pressed', 'true');
		await expect(plate(page).getByRole('button', { name: /^Filters \(1/ })).toBeVisible();
		await atRest(page);
		expect(await layout()).toBe('one fold0');
	});

	/** The panel's glides, by the height each ends at. */
	async function watchPanel(list: Locator) {
		await list.evaluate((el) => {
			const w = window as unknown as { panel: number[] };
			w.panel = [];
			const box = el.closest<HTMLElement>('[data-glides]')!;
			box.animate = (keyframes, options) => {
				w.panel.push(parseFloat(String((keyframes as Keyframe[]).at(-1)!.height)));
				return Element.prototype.animate.call(box, keyframes, options);
			};
		});
		return () => list.evaluate(() => (window as unknown as { panel: number[] }).panel);
	}
	const panelHeight = (list: Locator) =>
		list.evaluate((el) => el.closest('[data-glides]')!.getBoundingClientRect().height);
	const panelRests = (list: Locator) =>
		expect
			.poll(() => list.evaluate((el) => el.closest('[data-glides]')!.getAnimations().length))
			.toBe(0);

	// The height was read once the shorter list stood, so the panel shrank to
	// its text row and grew again as the names came.
	test('the first letter never makes the suggestions shrink and grow', async ({ page }) => {
		const tags = Array.from({ length: 6 }, () => uniqueToken());
		await createRecipe(page, { ...loadFixture(1), title: `Letter ${tags[0]}`, tags });
		await pinIngredients(page, { held: true });
		// Longer than half a second the panel holds no height for the names.
		await holdTimer(page, 500);
		await openList(page, '/');
		await expect(cards(page).first()).toBeVisible();
		await page.getByRole('combobox', { name: 'Search recipes' }).click();
		const list = page.getByRole('listbox', { name: 'Suggestions' });
		await expect(list).toBeVisible();
		await atRest(page);
		const heights = await watchPanel(list);
		await page.keyboard.press('s');
		await expect(list.getByRole('option', { name: /“s”/ })).toBeVisible();
		await page.evaluate(() => dispatchEvent(new Event('names')));
		await expect(list.getByRole('option', { name: 'Salt' })).toBeVisible();
		await panelRests(list);
		const end = await panelHeight(list);
		const least = Math.min(end, ...(await heights()));
		expect(least).toBeGreaterThan(end - 1);
	});

	// Every letter kept the tallest height so far, and the panel stood mostly
	// empty until the typing paused.
	for (const width of [390, 1280]) {
		test(`the suggestions follow a word being typed at ${width}px`, async ({ page }) => {
			const tags = Array.from({ length: 12 }, () => uniqueToken());
			await createRecipe(page, { ...loadFixture(1), title: `Word ${tags[0]}`, tags });
			await pinIngredients(page);
			await page.setViewportSize({ width, height: 844 });
			// The typing pauses by the page's clock, never by the machine's.
			await page.clock.install();
			await openList(page, '/');
			await expect(cards(page).first()).toBeVisible();
			const field = page.getByRole('combobox', { name: 'Search recipes' });
			await field.click();
			const list = page.getByRole('listbox', { name: 'Suggestions' });
			await expect(list).toBeVisible();
			await panelRests(list);
			await stopClock(page);
			const heights = await watchPanel(list);
			const steps = [await panelHeight(list)];
			/** The room the panel keeps under its rows. */
			const spare = () =>
				list.evaluate((el) => {
					const content = el.closest('[data-glides]')!.firstElementChild!;
					return content.getBoundingClientRect().height - (el.clientHeight + 16);
				});
			for (const letter of tags[0]) {
				await field.press(letter);
				await page.clock.runFor(120);
				expect(await spare(), `no room for more than a row after ${letter}`).toBeLessThan(56);
			}
			await expect(field).toHaveValue(tags[0]);
			await page.clock.runFor(1000);
			await expect.poll(spare).toBeLessThan(1);
			steps.push(...(await heights()));
			const grew = Math.max(...steps.map((height, i) => (i ? height - steps[i - 1] : 0)));
			expect(grew, 'never grows again').toBeLessThan(1);
		});
	}

	// ✕ took the focus along, so the suggestions closed for a frame and came
	// back at another height, half through the cards.
	test('the suggestions stay open as ✕ clears the text', async ({ page }) => {
		const token = await recipes(page, 1, 'Clear');
		await pinIngredients(page);
		await openList(page, '/');
		const field = page.getByRole('combobox', { name: 'Search recipes' });
		await field.fill(token);
		const list = page.getByRole('listbox', { name: 'Suggestions' });
		await expect(list.getByRole('option', { name: new RegExp(`^${token}`) })).toBeVisible();
		// Typing holds the panel's old height for a moment: let go of only
		// after ✕, it could stand as high as the names that come back.
		await expect(page.locator('[data-glides] > [style*="min-height"]')).toHaveCount(0);
		await panelRests(list);
		const before = await list.elementHandle();
		// Still on its way when the test looks, however long the click takes.
		await stretch(page, '[data-glides]');
		await page.getByRole('button', { name: 'Remove', exact: true }).click();
		const glide = await list.evaluate(
			(el, before) =>
				window.until(() => {
					const [glide] = el.closest('[data-glides]')!.getAnimations();
					return glide && { same: el === before, id: glide.id };
				}, 'the panel gliding to its new height'),
			before
		);
		expect(glide).toEqual({ same: true, id: 'glide-height' });
		await expect(field).toBeFocused();
		await expect(field).toHaveValue('');
	});

	// The tick row comes back open and finds its lines only once it stands:
	// the plate glided to its folded height and jumped the rest at the end.
	test('three rows with one opened unfold in one glide', async ({ page }) => {
		const token = uniqueToken();
		const recipe = loadFixture(1);
		for (let i = 0; i < 24; i++) {
			recipe.ingredientGroups[0].ingredients.push({
				quantity: 1,
				unit: null,
				name: `${token} pantry ${i}`,
				note: null
			});
		}
		await createRecipe(page, { ...recipe, title: `Rows ${token}`, tags: [token] });
		await page.setViewportSize({ width: 1280, height: 900 });
		await openList(page, `/?tags=${token}&maxMinutes=120&ingredients=${token} pantry 0`);
		const toggle = page.locator('[data-tick-row] button[aria-expanded]:not([data-lead])');
		await expect(toggle).toHaveText(/more/);
		const small = await plateHeight(page);
		await toggle.click();
		await expect.poll(() => plateHeight(page)).toBeGreaterThan(small + 80);
		await atRest(page);
		const open = await plateHeight(page);

		const shut = await foldTo(page, 'Collections');
		await expect(page.locator('[data-tray]')).toHaveCount(0);
		await expect(page.locator('[data-layer]')).toHaveCount(1);
		const folded = await plateHeight(page);
		const back = await foldTo(page, 'Recipes');
		await atRest(page);
		await expect.poll(() => plateHeight(page)).toBe(open);
		expect(Math.abs(shut.steps[0].height - open)).toBeLessThan(0.5);
		expect(Math.abs(shut.steps.at(-1)!.height - folded)).toBeLessThan(1);
		expect(Math.abs(back.steps[0].height - folded)).toBeLessThan(0.5);
		for (let i = 1; i < back.steps.length; i++) {
			expect(shut.steps[i].height).toBeLessThan(shut.steps[i - 1].height);
			expect(back.steps[i].height).toBeGreaterThan(back.steps[i - 1].height);
		}
		expect(Math.abs(back.steps.at(-1)!.height - open)).toBeLessThan(1);
	});

	// The well narrows as the tools take their width back: the chips stand on
	// the lines they end on, or one after the other jumped to the next.
	test('the chips come back on the lines they end on', async ({ page }) => {
		await createRecipe(page, { ...loadFixture(1), title: `Lines ${uniqueToken()}` });
		await createCollection(page, { title: `${uniqueToken()} Da` });
		await page.setViewportSize({ width: 390, height: 844 });
		await openList(
			page,
			'/?maxMinutes=120&' +
				['egg', 'oil', 'milk', 'rice', 'corn', 'salt', 'leek', 'beef']
					.map((n) => `ingredients=${n}`)
					.join('&')
		);
		const places = () =>
			plate(page)
				.locator('[data-token]')
				.evaluateAll((all) =>
					all.map((el) => [(el as HTMLElement).offsetLeft, (el as HTMLElement).offsetTop])
				);
		await expect(plate(page).locator('[data-token]')).toHaveCount(8);
		await atRest(page);
		const ends = await places();
		await foldTo(page, 'Collections');
		await expect(plate(page).locator('[data-token]')).toHaveCount(0);
		await expect(page.locator('[data-layer]')).toHaveCount(1);
		const early = await plate(page).evaluate(async (search) => {
			const turn = (name: string) =>
				[...search.querySelectorAll<HTMLElement>('[role="radio"]')]
					.find((el) => el.textContent!.includes(name))!
					.click();
			turn('Recipes');
			const line = search.querySelector('[data-line]:not([inert])')!;
			const held = () =>
				line
					.getAnimations()
					.filter((a) => 'width' in (a.effect as KeyframeEffect).getKeyframes()[0]).length;
			await window.until(held, 'the line held at its width');
			const all = search.getAnimations({ subtree: true });
			for (const a of all) a.pause();
			for (const a of all) a.currentTime = 60;
			const chips = [...line.querySelectorAll<HTMLElement>('[data-token]')];
			const places = chips.map((el) => [el.offsetLeft, el.offsetTop]);
			// Turned again on the way, the field takes the whole width back.
			const before = held();
			turn('Collections');
			await window.until(() => !held(), 'the line let go');
			return { places, held: before, after: held() };
		});
		expect(early).toEqual({ places: ends, held: 1, after: 0 });
	});

	// Svelte kept the options of an aborted `out:`, so one turn back on its
	// way left every later switch without its places, and each ✕ late.
	for (const [turned, turns] of [
		['back', ['Recipes']],
		['back and forth', ['Recipes', 'Collections', 'Recipes']]
	] as const) {
		test(`a switch after quick ones ${turned} folds as the first did`, async ({ page }) => {
			await createCollection(page, { title: `${uniqueToken()} Da` });
			await page.setViewportSize({ width: 1280, height: 900 });
			await chipped(page, LONG);
			const heights = (fold: Awaited<ReturnType<typeof foldTo>>) =>
				fold.steps.map((step) => Math.round(step.height));
			const first = heights(await foldTo(page, 'Collections'));
			await expect(page.locator('[data-tray]')).toHaveCount(0);
			await expect(page.locator('[data-layer]')).toHaveCount(1);
			await quickly(page, [...turns]);
			await atRest(page);
			await expect(page.locator('[data-layer]')).toHaveCount(1);
			await expect(plate(page).locator('[data-token]')).toHaveCount(4);
			const again = heights(await foldTo(page, 'Collections'));
			again.forEach((height, i) => near(height, first[i], `step ${i}`));
			await expect(page.locator('[data-tray]')).toHaveCount(0);
			await expect(page.locator('[data-layer]')).toHaveCount(1);
			near(again.at(-1)!, await plateHeight(page), 'ends where it rests');
		});
	}

	test('a ✕ after quick switches takes its chip at once', async ({ page }) => {
		await createCollection(page, { title: `${uniqueToken()} Da` });
		await page.setViewportSize({ width: 1280, height: 900 });
		await chipped(page, LONG);
		await foldTo(page, 'Collections');
		await expect(page.locator('[data-tray]')).toHaveCount(0);
		await expect(page.locator('[data-layer]')).toHaveCount(1);
		await quickly(page, ['Recipes', 'Collections', 'Recipes']);
		await atRest(page);
		// A chip on its way out would stand for a minute.
		await stretch(page, '[data-well] *');
		await plate(page).locator('[data-token] button').first().click();
		await expect(plate(page).locator('[data-token]')).toHaveCount(3);
	});

	// What stood in the field was gone at once and what came waited for half
	// the fold: a white field in between.
	for (const width of [1280, 390]) {
		test(`the field is never blank while the scope folds at ${width}px`, async ({ page }) => {
			await createCollection(page, { title: `${uniqueToken()} Da` });
			await page.setViewportSize({ width, height: 900 });
			await chipped(page, LONG);
			for (const name of ['Collections', 'Recipes'] as const) {
				const { steps } = await foldTo(page, name);
				for (const step of steps) expect(step.content).toBeGreaterThan(0.25);
				await expect(page.locator('[data-layer]')).toHaveCount(1);
			}
		});

		// Whatever changes the plate's height, its foot starts where it was and
		// glides to where it rests: a jump on either end pushed every card.
		test(`rows and chips move the plate's foot without a jump at ${width}px`, async ({ page }) => {
			const token = uniqueToken();
			const recipe = loadFixture(1);
			recipe.ingredientGroups[0].ingredients.push(
				...Array.from({ length: 24 }, (_, i) => ({
					quantity: 1,
					unit: null,
					name: `${token} pantry ${i}`,
					note: null
				}))
			);
			const tags = Array.from({ length: 19 }, () => uniqueToken());
			await createRecipe(page, { ...recipe, title: `Foot ${token}`, tags: [token, ...tags] });
			await page.setViewportSize({ width, height: 900 });
			const glides = async (control: Locator, needs?: string) => {
				const { before, steps } = await foldBy(control, needs);
				// A phone's field line is on its way open again by the answer.
				if (!needs || width > 390) near(steps[0].height, before.height, 'starts where it stood');
				await atRest(page);
				await expect
					.poll(async () => Math.abs((await plateHeight(page)) - steps.at(-1)!.height))
					.toBeLessThan(1);
				expect(Math.abs(steps.at(-1)!.height - before.height)).toBeGreaterThan(20);
			};
			await openList(page, `/?q=${token}`);
			await expect(cards(page)).toHaveCount(1);
			await plate(page).getByRole('combobox').fill(`${token} pantry 1`);
			// The first ingredient: the at-home row opens with its pills.
			const option = page
				.getByRole('listbox', { name: 'Suggestions' })
				.getByRole('option', { name: new RegExp(`^${token} pantry 1`) })
				.first();
			await expect(option).toBeVisible();
			await glides(option, '[data-tray], [data-slot]');

			await openList(
				page,
				`/?tags=${token}&ingredients=${token} pantry 0&ingredients=${token} pantry 1`
			);
			await expect(cards(page)).toHaveCount(1);
			await atRest(page);
			const row = page.locator('[data-tick-row] button[aria-expanded]:not([data-lead])');
			await expect(row).toHaveText(/more/);
			await glides(row);
			await expect(row).toHaveText(/Less/);
			await glides(row);
			if (width === 1280) {
				const deck = page.locator('[data-deck] button[aria-expanded]');
				await expect(deck).toHaveText(/more/);
				await glides(deck);
				await expect(deck).toHaveText(/Less/);
				await glides(deck);
			} else {
				// A chip that frees its line.
				await glides(plate(page).locator('[data-token] button').first());
			}
		});
	}

	// The pill started from its resting place, whatever way it had gone.
	test('the scope pill turns around where it is', async ({ page }) => {
		await openList(page, `/?q=${await recipes(page, 1, 'Pill')}`);
		await expect(cards(page).first()).toBeVisible();
		await atRest(page);
		const { turned, start, rest } = await plate(page).evaluate(async (search) => {
			const pill = () =>
				search.querySelector('[role="radio"][aria-checked="true"] > span[aria-hidden]')!;
			const x = () => pill().getBoundingClientRect().x;
			const pick = async (name: string, at: number, before?: Animation) => {
				[...search.querySelectorAll<HTMLElement>('[role="radio"]')]
					.find((el) => el.textContent!.includes(name))!
					.click();
				const glide = () => pill().getAnimations()[0];
				const now = await window.until(
					() => (glide() === before ? undefined : glide()),
					`the pill on its way to the ${name}`
				);
				now.pause();
				now.currentTime = at;
				return now;
			};
			const rest = x();
			const there = await pick('Collections', 100);
			const turned = x();
			await pick('Recipes', 0, there);
			return { turned, start: x(), rest };
		});
		expect(turned - rest, 'the pill was on its way').toBeGreaterThan(10);
		near(start, turned, 'the pill turns around');
	});

	// The tray unfolded over the cards just shown: they slid down, and the
	// place Back had scrolled to grew by the tray's height every time.
	for (const width of [1280, 390]) {
		for (const filter of ['', 'ingredients=']) {
			test(`the plate stands before the first cards and Back keeps its place at ${width}px${filter && ' with an ingredient'}`, async ({
				page
			}) => {
				const token = uniqueToken();
				for (let i = 0; i < 12; i++) {
					const recipe = loadFixture((i % 5) + 1);
					recipe.ingredientGroups[0].ingredients.push({
						quantity: 1,
						unit: null,
						name: `${token}nut`,
						note: null
					});
					await createRecipe(page, { ...recipe, title: `Back ${i} ${token}`, tags: [token] });
				}
				await page.setViewportSize({ width, height: 800 });
				// The first list comes with its tags, however long they take.
				await holdTimer(page, TAGS_WAIT);
				await page.addInitScript(() => {
					const w = window as unknown as { first?: number };
					const seen = new MutationObserver(() => {
						if (!document.querySelector('main [data-card]')) return;
						seen.disconnect();
						w.first = document.querySelector('search')!.getBoundingClientRect().height;
					});
					seen.observe(document, { subtree: true, childList: true });
				});
				// The desktop's tag row comes with its own answer, the phone's chips
				// with the address.
				const at = width === 1280 && !filter ? `q=${token}` : `tags=${token}`;
				await openList(page, `/?${at}${filter && `&${filter}${token}nut`}`);
				await expect(cards(page).first()).toBeVisible();
				await atRest(page);
				await expect.poll(() => trayFolds(page), 'nothing folds on arrival').toBe(0);
				await expect
					.poll(() => page.evaluate(() => (window as unknown as { first?: number }).first))
					.toBe(await plateHeight(page));
				const y = () => page.evaluate(() => Math.round(scrollY));
				await page.evaluate(() => window.scrollTo(0, 400));
				await expect.poll(y).toBe(400);
				for (let trip = 0; trip < 3; trip++) {
					await page.evaluate(() =>
						[...document.querySelectorAll<HTMLElement>('main [data-card] a')]
							.find((a) => a.getBoundingClientRect().top > 100)!
							.click()
					);
					await expect(page).toHaveURL(/\/recipes\//);
					await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
					await page.goBack();
					await expect(cards(page).first()).toBeVisible();
					await atRest(page);
					await expect
						.poll(async () => Math.abs((await y()) - 400), `trip ${trip + 1}`)
						.toBeLessThanOrEqual(2);
				}
			});
		}
	}

	// The first list waits for its tags a moment, not for as long as they take.
	test('tags that answer late do not hold the first cards back', async ({ page }) => {
		const token = await recipes(page, 2, 'Late');
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		await page.route('**/api/v1/tags*', async (route) => {
			await held;
			await route.continue().catch(() => {});
		});
		await openList(page, `/?q=${token}`);
		await expect(cards(page)).toHaveCount(2);
		await expect(page.locator('[data-tray]')).toHaveCount(0);
		release();
		await atRest(page);
	});

	// The filters ahead of the tags end in a rule, which with no tag after it
	// stood alone.
	test('no rule stands after the filters while the tags are out', async ({ page }) => {
		await recipes(page, 1, 'Rule');
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		await page.route('**/api/v1/tags*', async (route) => {
			await held;
			await route.continue().catch(() => {});
		});
		await openList(page, '/?maxMinutes=120');
		const deck = page.locator('[data-deck]');
		await expect(deck.getByRole('button').first()).toBeVisible();
		await expect(deck.locator('span.w-px')).toHaveCount(0);
		release();
		await expect(deck.locator('span.w-px')).toHaveCount(1);
	});

	// The at-home row and the heading come with the list: they put the cards
	// lower than the skeletons that held their places.
	test('a slow first list lands where its skeleton stands', async ({ page }) => {
		const token = uniqueToken();
		const recipe = loadFixture(1);
		recipe.ingredientGroups[0].ingredients.push({
			quantity: 1,
			unit: null,
			name: `${token}nut`,
			note: null
		});
		await createRecipe(page, { ...recipe, title: `Slow ${token}` });
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		await page.route('**/api/v1/recipes?*', async (route) => {
			await held;
			await route.continue().catch(() => {});
		});
		await visit(page, `/?ingredients=${token}nut`);
		await comeDue(page, SKELETON);
		await expect(page.locator('[data-skeletons]').first()).toBeVisible();
		const landed = page.evaluate(async () => {
			const top = (el: Element) => Math.round(el.getBoundingClientRect().top);
			let skeleton = 0;
			const card = await window.until(() => {
				const held = document.querySelector('[data-skeletons]');
				if (held) skeleton = top(held);
				return document.querySelector('[data-results] [data-card]');
			}, 'the first card');
			return { skeleton, card: top(card) };
		});
		release();
		const { skeleton, card } = await landed;
		await expect(page.locator('[data-slot]')).toBeVisible();
		near(skeleton, card, 'the skeleton stood where the card is');
		await atRest(page);
		const rests = (await page.locator('[data-results] [data-card]').first().boundingBox())!.y;
		near(skeleton, rests, 'and where the card rests');
	});

	test('the scope pill glides as long as the plate folds', async ({ page }) => {
		await openList(page, `/?q=${await recipes(page, 1, 'Pill')}`);
		await expect(cards(page).first()).toBeVisible();
		const glide = await plate(page).evaluate(async (search) => {
			[...search.querySelectorAll<HTMLElement>('[role="radio"]')]
				.find((el) => el.textContent!.includes('Collections'))!
				.click();
			const pill = await window.until(
				() =>
					search
						.querySelector('[role="radio"][aria-checked="true"] > span[aria-hidden]')
						?.getAnimations()[0],
				'the pill on its way'
			);
			return pill.effect!.getComputedTiming().duration;
		});
		// `--duration-glide`.
		expect(glide).toBe(240);
	});

	test('the plate folds without a jump on a phone', async ({ page }) => {
		await createCollection(page, { title: `${uniqueToken()} Da` });
		await page.setViewportSize({ width: 390, height: 844 });
		await chipped(page, LONG.slice(0, 1));
		const open = await plateHeight(page);
		const shut = await foldTo(page, 'Collections');
		await expect(page.locator('[data-tray]')).toHaveCount(0);
		const folded = await plateHeight(page);
		expect(Math.abs(shut.steps.at(-1)!.height - folded)).toBeLessThan(0.5);
		await expect(page.locator('main .collection-card').first()).toBeVisible();
		await expect(page.locator('[data-card-transition]')).toHaveCount(0);
		const back = await foldTo(page, 'Recipes');
		expect(Math.abs(back.steps[0].height - folded)).toBeLessThan(0.5);
		await atRest(page);
		expect(Math.abs(back.steps.at(-1)!.height - open)).toBeLessThan(0.5);
	});

	test('chips on one line leave the plate its line in either scope', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 900 });
		await chipped(page, LONG.slice(0, 1));
		await expect(plate(page).locator('[data-token]')).toHaveCount(1);
		const line = () =>
			plate(page)
				.locator('[data-well]')
				.evaluate((el) => (el as HTMLElement).offsetHeight);
		const height = await line();
		const { steps } = await foldTo(page, 'Collections');
		await expect(page.locator('[data-tray]')).toHaveCount(0);
		await expect.poll(line).toBe(height);
		// What is left is the field's line, inside the plate's frame.
		await expect.poll(() => plateHeight(page)).toBe(height + 10);
		expect(steps[0].height).toBeGreaterThan(height + 10);
	});

	// The cards wait for the plate's fold: one that outlasts the skeleton's
	// 300ms (a slow phone; drawn out here) must not flash a skeleton over an
	// answer that is here.
	test('a scope switch answered at once shows no skeleton', async ({ page }) => {
		const token = await recipes(page, 2, 'Quick');
		await createCollection(page, { title: `${token} Da` });
		await openList(page, `/?q=${token}&tags=${token}`);
		await expect(cards(page)).toHaveCount(2);
		await atRest(page);
		await page.addStyleTag({ content: ':root { --duration-glide: 60s !important; }' });
		for (const [name, list, count] of [
			['Collections', 'collections', 1],
			['Recipes', 'recipes', 2]
		] as const) {
			const answered = page.waitForResponse((r) => r.url().includes(`/api/v1/${list}?`));
			await plate(page).getByRole('radio', { name }).click();
			await answered;
			// The answer calls the skeleton off, not the fold's end a minute on.
			const folding = await page.evaluate(async () => {
				const { held } = window as unknown as { held: Map<number, { ms: number }> };
				await window.until(
					() => ![...held.values()].some(({ ms }) => ms === 300),
					'the skeleton called off'
				);
				return document.querySelector('search')!.getAnimations({ subtree: true }).length > 0;
			});
			expect(folding, 'the plate still folds').toBe(true);
			await expect(page.locator('main [data-skeletons]')).toHaveCount(0);
			await finishMotion(page);
			await expect(cards(page)).toHaveCount(count);
		}
	});

	test.describe('under reduced motion', () => {
		test.use({ reducedMotion: 'reduce' });

		test('the scope switch folds nothing', async ({ page }) => {
			await page.setViewportSize({ width: 1280, height: 900 });
			await chipped(page, LONG);
			await expect(plate(page).locator('[data-token]')).toHaveCount(4);
			await page.evaluate(() => {
				const w = window as unknown as { moved: string[] };
				w.moved = [];
				const animate = Element.prototype.animate;
				Element.prototype.animate = function (keyframes, options) {
					const length = typeof options === 'number' ? options : Number(options?.duration ?? 0);
					if (length > 0 && this.closest('search')) w.moved.push(this.outerHTML.slice(0, 80));
					return animate.call(this, keyframes, options);
				};
			});
			await scopeRadio(page, 'Collections').click();
			await expect(plate(page).locator('[data-token]')).toHaveCount(0);
			await expect(page.locator('[data-tray]')).toHaveCount(0);
			await expect(page.locator('main [data-card]:not(.collection-card)')).toHaveCount(0);
			const moved = await page.evaluate(() => (window as unknown as { moved: string[] }).moved);
			expect(moved).toEqual([]);
		});

		// The plate turned at once, and stood over the old cards.
		test('the plate and the list change scope in one frame', async ({ page }) => {
			await createCollection(page, { title: `${uniqueToken()} Da` });
			await createRecipe(page, loadFixture(1));
			await openList(page, '/');
			await expect(cards(page).first()).toBeVisible();
			await atRest(page);
			for (const [name, card] of [
				['Collections', '.collection-card'],
				['Recipes', 'article:not(.collection-card)']
			]) {
				const apart = await plate(page).evaluate(
					(search, [name, card]) => {
						const tools = () => !!search.querySelector('[data-tools]');
						const recipes = () => !!document.querySelector('main article:not(.collection-card)');
						[...search.querySelectorAll<HTMLElement>('[role="radio"]')]
							.find((el) => el.textContent!.includes(name))!
							.click();
						let apart = 0;
						return window
							.until(() => {
								if (tools() !== recipes()) apart++;
								return document.querySelector(`main ${card}`);
							}, `a card of ${name}`)
							.then(() => apart);
					},
					[name, card]
				);
				expect(apart, name).toBe(0);
			}
		});
	});

	test.describe('on a phone', () => {
		test.use(phone);

		test('removing the last tag folds the tray shut', async ({ page }) => {
			const token = await recipes(page, 2, 'Shut');
			await openList(page, `/?tags=${token}`);
			const tray = page.locator('[data-tray]');
			await expect(tray).toBeVisible();
			await page.getByRole('button', { name: `Remove filter ${token}` }).click();
			await expect.poll(() => trayFolds(page)).toBeGreaterThan(0);
			// Gone once folded: nothing of it is left to focus.
			await expect(tray).toHaveCount(0);
		});
	});
});

/** No element keeps a view-transition name once its glide is over. */
async function expectNoNames(page: Page) {
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					[...document.querySelectorAll<HTMLElement | SVGElement>('*')].filter(
						(el) => el.style.viewTransitionName
					).length
			)
		)
		.toBe(0);
}

test.describe('ingredient search', () => {
	test.beforeEach(async ({ page }) => {
		await watchGlides(page);
		await installUntil(page);
		await holdTimer(page, SKELETON);
	});

	// Every German sample recipe, the demo's own, behind a tag of the
	// test's own, read by an account that reads German. Returns the tag.
	async function kitchen(page: Page, owner: Caller): Promise<string> {
		const token = uniqueToken();
		for (let i = 0; i < fixtureCount('de'); i++) {
			const recipe = loadFixture(i, 'de');
			await createRecipe(page, { ...recipe, tags: [token] }, { verbatim: true });
		}
		const username = `koch${token}`;
		await createUser(owner, { username, locale: 'de' });
		await signInAs(page, username);
		return token;
	}
	const card = (page: Page, title: string) =>
		page.getByRole('main').getByRole('article', { name: title, exact: true });
	// How far the page runs on under its last card.
	const tail = (page: Page) =>
		page.evaluate(() => {
			const all = [...document.querySelectorAll('main [data-card]')];
			const last = Math.max(...all.map((el) => el.getBoundingClientRect().bottom));
			return Math.round(document.documentElement.scrollHeight - scrollY - last);
		});
	// Scrolls to the page's end and names the card lowest on it.
	const lastCard = (page: Page) =>
		page.evaluate(() => {
			window.scrollTo(0, document.documentElement.scrollHeight);
			const all = [...document.querySelectorAll('main [data-card]')];
			const bottom = (el: Element) => el.getBoundingClientRect().bottom;
			const last = all.reduce((a, b) => (bottom(b) > bottom(a) ? b : a));
			return last.querySelector('h3')!.textContent!.trim();
		});
	/** Focuses `name`'s card and ticks its first missing ingredient. */
	async function tick(page: Page, name: string) {
		await card(page, name).getByRole('button', { name: /fehl/ }).click();
		await page
			.getByRole('group', { name: `Fehlt bei ${name}` })
			.getByRole('button')
			.first()
			.click();
		// The stamp glides the card up to the row (`glideScroll`).
		await (await card(page, name).elementHandle())!.waitForElementState('stable');
	}
	/**
	 * "Done", and the glide it lets the card go in, declared from where the
	 * card stood; returns once the re-sort it starts has answered, with
	 * where the card stood.
	 */
	async function done(page: Page, box: Locator) {
		const id = (await box.getAttribute('data-card'))!;
		// Off the card, whose hover lift would move its box.
		await page.mouse.move(0, 0);
		await expect(page.locator('[data-card-transition]')).toHaveCount(0);
		await glidesFinished(page);
		const from = (await box.boundingBox())!;
		const n = await glideCount(page);
		const resorted = page.waitForResponse(
			(r) => new URL(r.url()).pathname === '/api/v1/recipes' && r.url().includes('have=')
		);
		await page.getByRole('button', { name: 'Fertig', exact: true }).click();
		// The first glide that pictures the card lets it go.
		let i = n;
		for (; ; i++) {
			const glide = await readyGlide(page, i);
			if (glide.pictures.some((p) => p.pseudo === group(`card-${id}`))) {
				expectGlidesFrom(glide, `card-${id}`, from);
				break;
			}
		}
		await expect(page.locator('main [data-card][style*="min-height"]')).toHaveCount(0);
		await resorted;
		return from;
	}
	/** Every glide over, the re-sort's too, which follows its answer. */
	async function atRest(page: Page) {
		await glidesFinished(page);
		await expect(page.locator('[data-card-transition]')).toHaveCount(0);
	}

	// A re-sort that fails brings no list to let go in, so the held layout
	// and the room go in a glide of their own: at once, the card let go of
	// at the page's end jumped down with it.
	test('a card let go of with Done glides down even when its re-sort fails', async ({
		page,
		owner
	}) => {
		const token = await kitchen(page, owner);
		await openList(page, `/?tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
		await expect(page.getByRole('main').getByRole('article')).toHaveCount(14);
		const margin = await tail(page);
		const name = await lastCard(page);
		await tick(page, name);
		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
		await page.route(/\/api\/v1\/recipes\?(.*&)?have=/, (route) =>
			route.fulfill({ status: 500, body: '{}' })
		);
		// Looked for from the start: the 4 s toast may be gone once Done's glides end.
		const told = page.getByText('Rezepte konnten nicht geladen werden.', { exact: true }).waitFor();
		await done(page, card(page, name));
		await told;
		await expect.poll(() => tail(page)).toBeLessThanOrEqual(margin + 1);
		await atRest(page);
		await expect(card(page, name)).toBeInViewport();
	});

	// "Done" keeps the card it lets go of where it is on screen, unless that
	// takes room below the last card: the room goes in the re-sort's glide,
	// and the card glides down with the page's end.
	for (const title of ['Sauerbraten', 'Maultaschen in der Brühe', '']) {
		const atEnd = title === '';
		test(`a card let go of with Done ${atEnd ? 'at the end glides down with it' : `holds its place: ${title}`}`, async ({
			page,
			owner
		}) => {
			const token = await kitchen(page, owner);
			await openList(page, `/?tags=${token}&ingredients=Kartoffel&ingredients=Zwiebel`);
			await expect(page.getByRole('main').getByRole('article')).toHaveCount(14);
			await atRest(page);
			const margin = await tail(page);
			const name = atEnd ? await lastCard(page) : title;
			const box = card(page, name);
			await box.scrollIntoViewIfNeeded();
			if (!atEnd) await page.evaluate(() => window.scrollBy(0, 150));
			await tick(page, name);
			if (atEnd) {
				await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
			}
			const from = await done(page, box);
			await expect
				.poll(async () => {
					await atRest(page);
					const to = (await box.boundingBox())!;
					const end = await page.evaluate(
						() => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1
					);
					return {
						room: (await tail(page)) > margin + 1,
						// "Done" corrects twice (the row's new height, then the re-sort).
						moved: end && to.y > from.y ? 0 : Math.round(Math.abs(to.y - from.y) / 2)
					};
				}, name)
				.toEqual({ room: false, moved: 0 });
		});
	}

	// While the recipes turn into the ingredient search's, both lists hold the
	// same cards: the leaving one answered for the stamp pressed in the other,
	// and the page scrolled to where that stood.
	test('a stamp pressed while the lists dissolve holds its own card', async ({ page, owner }) => {
		const token = await kitchen(page, owner);
		await openList(page, `/?tags=${token}&sort=title`);
		await expect(page.getByRole('main').getByRole('article')).toHaveCount(fixtureCount('de'));
		await atRest(page);
		await stretch(page, '[data-layer]');
		const pressed = page.evaluate(async () => {
			const layers = () => [...document.querySelectorAll<HTMLElement>('[data-layer]')];
			const place = (el: Element) => el.getBoundingClientRect().top;
			await window.until(
				() =>
					layers().length === 2 &&
					layers().every(
						(el) => el.getAnimations()[0]?.effect?.getComputedTiming().duration === 60_000
					),
				'both lists dissolving'
			);
			const old = layers().find((el) => el.inert)!;
			const card = [
				...layers()
					.find((el) => !el.inert)!
					.querySelectorAll<HTMLElement>('[data-card]')
			].find((el) => {
				const twin = old.querySelector(`[data-card="${el.dataset.card}"]`);
				return twin && Math.abs(place(twin) - place(el)) > 50 && place(el) > 300;
			})!;
			const from = place(card);
			card.querySelector<HTMLElement>('[data-stamp]')!.click();
			await window.until(() => document.querySelector('main [data-tick-row]'), 'its row');
			return { id: card.dataset.card!, from };
		});
		await page.getByRole('combobox', { name: 'Rezepte durchsuchen' }).fill('Zwiebel');
		await page
			.getByRole('option', { name: /^Zwiebel/ })
			.first()
			.click();
		const { id, from } = await pressed;
		const held = page.locator(`[data-layer]:not([inert]) [data-card="${id}"]`);
		const moved = async () => Math.abs((await held.boundingBox())!.y - from);
		await expect.poll(moved, 'while the lists dissolve').toBeLessThanOrEqual(2);
		await finishMotion(page);
		await expect(page.locator('[data-layer]')).toHaveCount(1);
		await expect.poll(moved, 'and once they have').toBeLessThanOrEqual(2);
	});

	// The row gets shorter as a card takes it, and at the top of the page there
	// is nothing to scroll up by: the whole list hopped.
	test('a stamp at the top of the page glides the list up', async ({ page, owner }) => {
		const token = await kitchen(page, owner);
		await page.setViewportSize({ width: 1440, height: 900 });
		await openList(page, `/?tags=${token}&ingredients=Zwiebel`);
		await expect(page.locator('main [data-stamp]').first()).toBeVisible();
		await atRest(page);
		const seen = await page
			.locator('main [data-card]:has([data-stamp])')
			.first()
			.evaluate(async (card) => {
				const top = () => card.getBoundingClientRect().top;
				const stood = top();
				card.querySelector<HTMLElement>('[data-stamp]')!.click();
				const glide = await window.until(
					() => card.closest('[data-results]')!.getAnimations()[0],
					'the list gliding up'
				);
				const [from] = (glide.effect as KeyframeEffect).getKeyframes();
				await glide.finished;
				return { from: from.translate, way: stood - top(), scrolled: window.scrollY };
			});
		expect(seen.scrolled, 'nothing to scroll').toBe(0);
		expect(seen.way, 'the row got shorter').toBeGreaterThan(20);
		// From where the list stood to where it ends.
		near(parseFloat(String(seen.from).split(' ')[1]), seen.way, 'the glide');
	});

	// The row folding open under the plate was handed to the card's foot by
	// folding shut again: after a hitch, from its full height.
	test('a stamp takes the row from a plate that still opens for it', async ({ page, owner }) => {
		const token = await kitchen(page, owner);
		await page.setViewportSize({ width: 1440, height: 900 });
		await openList(page, `/?tags=${token}&sort=title`);
		await expect(page.getByRole('main').getByRole('article')).toHaveCount(fixtureCount('de'));
		await atRest(page);
		await stretch(page, 'search [data-slot]');
		const opened = page.evaluate(async () => {
			const slot = () => document.querySelector('search [data-slot]');
			const opening = await window.until(
				() =>
					slot()
						?.getAnimations()
						.find((a) => a.effect!.getComputedTiming().duration === 60_000),
				'the slot opening'
			);
			opening.currentTime = 30_000;
			const stamp = await window.until(
				() => document.querySelector<HTMLElement>('[data-layer]:not([inert]) [data-stamp]'),
				'a stamp in the new list'
			);
			const height = slot()!.getBoundingClientRect().height;
			stamp.click();
			await window.until(() => !slot(), 'the slot gone at once, its row handed over');
			return height;
		});
		await page.getByRole('combobox', { name: 'Rezepte durchsuchen' }).fill('Zwiebel');
		await page
			.getByRole('option', { name: /^Zwiebel/ })
			.first()
			.click();
		expect(await opened, 'the slot was opening').toBeGreaterThan(20);
		await expect(page.locator('main [data-tick-row]')).toHaveCount(1);
	});

	// The stamp goes with the last ingredient, whose answer finds the focus on
	// it: it was left to the leaving list, or to the one the skeleton took away,
	// and with that to nothing.
	for (const slow of [false, true])
		test(`a stamp pressed as the last ingredient goes leaves the focus on its card${slow ? ', over the skeleton too' : ''}`, async ({
			page,
			owner
		}) => {
			const token = await kitchen(page, owner);
			await openList(page, `/?tags=${token}&ingredients=Zwiebel`);
			await expect(page.locator('[data-slot]')).toBeVisible();
			await atRest(page);
			let release = () => {};
			const held = new Promise<void>((resolve) => (release = resolve));
			await page.route('**/api/v1/recipes?*', async (route) => {
				await held;
				await route.continue().catch(() => {});
			});
			const box = card(page, 'Kartoffelsalat');
			const stamp = box.getByRole('button', { name: /fehl/ });
			const remove = await page.locator('[data-token] button').first().elementHandle();
			await stamp.evaluate((stamp: HTMLElement, remove) => {
				(remove as HTMLElement).click();
				stamp.focus();
				stamp.click();
			}, remove);
			if (slow) {
				await comeDue(page, SKELETON);
				await expect(page.locator('[data-skeletons]').first()).toBeVisible();
			}
			release();
			await expect(page.locator('[data-layer]')).toHaveCount(1);
			await expect(page.locator('[data-stamp]')).toHaveCount(0);
			await expect(box.getByRole('link').first()).toBeFocused();
		});

	// Cards out of sight stay hidden while the lists dissolve: the one the
	// focus had just come to as well, and the focus fell to the page.
	test('a card far down keeps the focus as the last ingredient goes', async ({ page }) => {
		// First of those with the ingredient, last of them all: far out of sight.
		const token = await recipes(page, 12, 'Ahead');
		const recipe = loadFixture(1);
		recipe.ingredientGroups[0].ingredients.push({
			quantity: 1,
			unit: null,
			name: `${token}nut`,
			note: null
		});
		await createRecipe(page, { ...recipe, title: `Last ${token}`, tags: [token] });
		await page.setViewportSize({ width: 390, height: 844 });
		await openList(page, `/?tags=${token}&ingredients=${token}nut&sort=title`);
		await expect(cards(page)).toHaveCount(1);
		await atRest(page);
		await stretch(page, '[data-layer]');
		const stamp = page.locator('[data-layer] [data-stamp]');
		const remove = await page.locator('[data-token] button').first().elementHandle();
		// In one go: a slow answer's skeleton takes the stamp away, and the
		// scroll to a stamped card soon shows every card.
		await stamp.evaluate((stamp: HTMLElement, remove) => {
			(remove as HTMLElement).click();
			stamp.focus();
			stamp.click();
			return window.until(
				() =>
					[...document.querySelectorAll('[data-layer]:not([inert]) [data-card]')].some(
						(el) => getComputedStyle(el).visibility === 'hidden'
					),
				'a card hidden for the dissolve'
			);
		}, remove);
		// The browser takes the focus from a hidden element as it paints.
		await frames(page, 4);
		const held = await page.evaluate(
			() => document.activeElement?.closest('[data-layer]:not([inert]) [data-card]')?.textContent
		);
		expect(held, 'the card with the focus').toContain(`Last ${token}`);
	});

	// The longest way lies lowest, and the card let go of, ticked to the top
	// of the list, goes the longest: the others covered it all the way.
	test('a card let go of with Done lies over the others on its way up', async ({ page, owner }) => {
		const token = await kitchen(page, owner);
		await openList(page, `/?tags=${token}&ingredients=Zwiebel`);
		const box = card(page, 'Maultaschen in der Brühe');
		await box.scrollIntoViewIfNeeded();
		await page.evaluate(() => window.scrollBy(0, 150));
		await box.getByRole('button', { name: /fehl/ }).click();
		const missing = page
			.getByRole('group', { name: 'Fehlt bei Maultaschen in der Brühe', exact: true })
			.getByRole('button');
		for (const pill of await missing.all()) await pill.click();
		const n = await glideCount(page);
		await done(page, box);
		await atRest(page);
		const id = await box.getAttribute('data-card');
		const all = await page.evaluate(
			(n) => (window as unknown as { glides: Glide[] }).glides.slice(n),
			n
		);
		let moved = 0;
		for (const { named, pictures, cards: at } of all) {
			const z = pictures
				.filter((p) => p.pseudo.startsWith('::view-transition-group(card-'))
				.map((p) => ({ own: p.pseudo === group(`card-${id}`), z: Number(p.zIndex) }))
				.sort((a, b) => b.z - a.z);
			if (!z.some((p) => p.own)) continue;
			expect(z[0].own, 'the card let go of lies on top').toBe(true);
			const from = named.find(({ name }) => name === `card-${id}`)!.rect;
			moved = Math.max(moved, Math.hypot(at[id!][0] - from.x, at[id!][1] - from.y));
		}
		expect(moved, 'it goes a long way').toBeGreaterThan(100);
	});
});

test.describe('the diary composer', () => {
	const diary = (page: Page) => page.getByRole('tabpanel', { name: /^Comments/ });
	const photos = (page: Page) =>
		diary(page)
			.locator('form', { has: page.getByRole('button', { name: 'Send', exact: true }) })
			.getByRole('list', { name: 'Photos in this comment' });

	/**
	 * Holds every slide a photo starts at its first frame, recorded: its key,
	 * where it lands and the offset it starts from. Held, a neighbor stays
	 * where it was for as long as the pointer moves, the hardest case for a
	 * drag that must not take a sliding neighbor for the slot under it.
	 */
	async function holdSlides(page: Page) {
		await page.addInitScript(() => {
			type Slide = { key: string; x: number; y: number; dx: number; dy: number; duration: number };
			const w = window as unknown as { slides: Slide[]; held: Animation[] };
			w.slides = [];
			w.held = [];
			const animate = Element.prototype.animate;
			Element.prototype.animate = function (this: Element, keyframes, options) {
				// Where it lands: read before the slide's first frame moves it.
				const box = this.getBoundingClientRect();
				const animation = animate.call(this, keyframes, options);
				const key = (this as HTMLElement).dataset?.sortableKey;
				const from = Array.isArray(keyframes)
					? String(keyframes[0]?.transform ?? '').match(/^translate\((.+?)px, (.+?)px\)/)
					: null;
				if (key && from) {
					w.slides.push({
						key,
						x: box.x,
						y: box.y,
						dx: Number(from[1]),
						dy: Number(from[2]),
						duration: Number(animation.effect?.getComputedTiming().duration)
					});
					animation.pause();
					w.held.push(animation);
				}
				return animation;
			};
		});
	}

	/** Lets every held slide run, and waits for its end. */
	const playSlides = (page: Page) =>
		page.evaluate(async () => {
			const w = window as unknown as { held: Animation[] };
			w.held.forEach((animation) => animation.play());
			await Promise.all(w.held.map((animation) => animation.finished.catch(() => {})));
		});

	// Neighbors sliding through the pointer are not where it is: the order
	// changes once, when the photo enters the slot it goes to.
	for (const [from, to, order] of [
		[4, 1, '4123'],
		[2, 4, '1342']
	] as const) {
		test(`dragging photo ${from} of 4 onto ${to} moves it once`, async ({ page }) => {
			await holdSlides(page);
			const recipe = await createRecipe(page, {
				...loadFixture(1),
				title: `Drag 4 ${uniqueToken()}`
			});
			await visit(page, `/recipes/${recipe.slug}`);
			await page.getByRole('tab', { name: /^Comments/ }).click();
			await diary(page)
				.getByLabel('Add photos')
				.setInputFiles(
					[1, 2, 3, 4].map((n) => ({
						name: `${n}.png`,
						mimeType: 'image/png',
						buffer: tinyPng([n * 50, 90, 90])
					}))
				);
			const cells = photos(page).getByRole('listitem');
			await expect(cells).toHaveCount(4);
			await photos(page).scrollIntoViewIfNeeded();
			const keys = await cells.evaluateAll((all) =>
				all.map((li) => (li as HTMLElement).dataset.sortableKey!)
			);
			const before = new Map(
				await Promise.all(
					keys.map(async (key, i) => [key, (await cells.nth(i).boundingBox())!] as const)
				)
			);
			// Every new order, as the photos' places before the drag.
			await photos(page).evaluate((ul, keys) => {
				const order = () =>
					[...ul.children]
						.map((li) => keys.indexOf((li as HTMLElement).dataset.sortableKey!) + 1)
						.join('');
				const orders = [order()];
				(window as unknown as { orders: string[] }).orders = orders;
				new MutationObserver(() => {
					if (order() !== orders.at(-1)) orders.push(order());
				}).observe(ul, { childList: true });
			}, keys);

			const [a, b] = [before.get(keys[from - 1])!, before.get(keys[to - 1])!];
			const at = (i: number) => ({
				x: a.x + a.width / 2 + ((b.x - a.x) * i) / 20,
				y: a.y + a.height / 2 + ((b.y - a.y) * i) / 20
			});
			await page.mouse.move(at(0).x, at(0).y);
			await page.mouse.down();
			for (let i = 1; i <= 20; i++) await page.mouse.move(at(i).x, at(i).y);

			// The neighbors slid from where they were, and only once.
			const slides = await page.evaluate(
				() =>
					(
						window as unknown as {
							slides: {
								key: string;
								x: number;
								y: number;
								dx: number;
								dy: number;
								duration: number;
							}[];
						}
					).slides
			);
			expect(slides.length).toBeGreaterThan(0);
			for (const slide of slides) {
				expect(slide.duration, slide.key).toBeGreaterThan(0);
				near(slide.x + slide.dx, before.get(slide.key)!.x, `${slide.key} starts at x`);
				near(slide.y + slide.dy, before.get(slide.key)!.y, `${slide.key} starts at y`);
			}
			expect(new Set(slides.map((s) => s.key)).size).toBe(slides.length);
			await playSlides(page);
			// The drop's own slide into place, held too.
			await page.mouse.up();
			await playSlides(page);

			await expect
				.poll(() => page.evaluate(() => (window as unknown as { orders: string[] }).orders))
				.toEqual(['1234', order]);
		});
	}
});

// The search keeps its box still while someone types: names changing under
// the keys move nothing; once an answer rests, the box follows it in a glide.
test('the staples search holds its height while the names change under the typing', async ({
	page
}) => {
	await page.clock.install();
	// Six names of their own, the search's cap: "x" after them matches none.
	const t = uniqueToken().toLowerCase();
	await createRecipe(page, {
		...loadFixture(0),
		title: `Pie ${t}`,
		ingredientGroups: [
			{
				name: null,
				ingredients: ['one', 'two', 'three', 'four', 'five', 'six'].map((n) => ({
					quantity: 1,
					unit: null,
					name: `zq${t} ${n}`,
					note: null
				}))
			}
		],
		steps: [{ text: 'Mix.', references: [], times: [] }]
	});
	await visit(page, `/plans/${await personalPlanId(page)}`);
	await page.getByRole('main').getByRole('button', { name: 'More actions', exact: true }).click();
	await page.getByRole('menuitem', { name: 'We always have it' }).click();
	const sheet = page.getByRole('dialog', { name: 'We always have it' });
	await sheet.getByRole('button', { name: 'Add ingredient' }).click();
	const field = sheet.getByRole('combobox', { name: 'Search ingredients' });
	await field.fill(`zq${t}`);
	const options = sheet.getByRole('option');
	await expect(options).toHaveCount(7);
	const list = sheet.locator('#staple-options');
	const box = list.locator('..');
	await expect(list).toHaveAttribute('aria-busy', 'false');
	await expect.poll(async () => (await box.boundingBox())?.height).toBeGreaterThan(300);
	await atRest(box);
	const full = (await box.boundingBox())!.height;

	// Every height the box is given, and every glide it starts.
	await box.evaluate((el) => {
		const w = window as unknown as { heights: number[] };
		w.heights = [];
		new MutationObserver(() => w.heights.push(parseFloat(el.style.height))).observe(el, {
			attributeFilter: ['style']
		});
	});
	// The page's time stands still between the keys, 60 ms apart: the search
	// asks 150 ms after the last one, and the box follows names that went
	// after 400 ms, or 180 ms once an answer is in.
	await stopClock(page);
	// A key, and the list's new height told to the box: observers go in order.
	const type = async (text: string) => {
		await field.fill(text);
		await measured();
	};
	const measured = () =>
		list.evaluate((el) =>
			new Promise((done) => new ResizeObserver(done).observe(el)).then(() => {})
		);
	// Typed fast: no answer comes between the keys, the last names stay.
	for (const text of [`zq${t}x`, `zq${t}`, `zq${t}x`, `zq${t}`]) {
		await page.clock.runFor(60);
		await type(text);
	}
	// "x" answered with none, and a key 60 ms later: the names are back in time.
	await page.clock.runFor(60);
	await type(`zq${t}x`);
	await page.clock.runFor(150);
	await expect(options).toHaveCount(1);
	await expect(list).toHaveAttribute('aria-busy', 'false');
	await measured();
	await page.clock.runFor(60);
	await type(`zq${t}`);
	await page.clock.runFor(150);
	// Answered and at rest: the box never let go of its height.
	await expect(options).toHaveCount(7);
	await expect(list).toHaveAttribute('aria-busy', 'false');
	await measured();
	await page.clock.runFor(180);
	const heights = await page.evaluate(() => (window as unknown as { heights: number[] }).heights);
	expect(Math.min(full, ...heights)).toBeGreaterThanOrEqual(full - 1);

	// Once one answer rests, the box glides to it from its full height.
	await page.clock.resume();
	await watchHeight(box);
	await field.press('x');
	await expect(options).toHaveCount(1);
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { shrinks: unknown[] }).shrinks.length))
		.toBe(1);
	const shrink = await page.evaluate(async () => {
		const w = window as unknown as {
			shrinks: { from: number; duration: number }[];
			shrinkDone: Promise<unknown>[];
		};
		await w.shrinkDone[0];
		return w.shrinks[0];
	});
	near(shrink.from, full, 'the glide starts at the full height');
	expect(shrink.duration).toBeGreaterThan(0);
	expect((await box.boundingBox())!.height).toBeLessThan(full / 2);
});

/** Records each height transition `box` starts: its first keyframe and duration. */
const watchHeight = (box: Locator) =>
	box.evaluate((el) => {
		const w = window as unknown as {
			shrinks: { from: number; duration: number }[];
			shrinkDone: Promise<unknown>[];
		};
		w.shrinks = [];
		w.shrinkDone = [];
		(el as HTMLElement).addEventListener('transitionrun', (event) => {
			if (event.target !== el || event.propertyName !== 'height') return;
			const glide = el
				.getAnimations()
				.find((a) => (a as CSSTransition).transitionProperty === 'height');
			if (!glide) return;
			const effect = glide.effect as KeyframeEffect;
			w.shrinks.push({
				from: parseFloat(String(effect.getKeyframes()[0]?.height)),
				duration: Number(effect.getComputedTiming().duration)
			});
			w.shrinkDone.push(glide.finished.catch(() => {}));
		});
	});

/** No transition or animation runs on `box`. */
const atRest = (box: Locator) =>
	expect.poll(() => box.evaluate((el) => el.getAnimations().length)).toBe(0);

// Quick day steps add up while the strip still glides, also on a device
// too slow to paint the glide on time: a step ends where the scroll rests,
// never after a pause between its scroll events.
test('quick day steps on the strip add up, a day each', async ({ page }) => {
	await page.clock.install({ time: new Date('2026-11-20T10:00:00') });
	const id = await personalPlanId(page);
	await visit(page, `/plans/${id}`);
	const where = page.locator('[data-week-from-now]');
	await expect(where).toHaveText('Around today');
	const next = page.getByRole('button', { name: 'One day ahead', exact: true });
	for (let i = 0; i < 3; i++) {
		await next.click();
		// The page's timers run on while the glide has not painted a frame.
		await page.clock.runFor(200);
	}
	await expect(page).toHaveURL(new RegExp(`/plans/${id}\\?from=2026-11-20$`));
	await expect(where).toHaveText('From today');
	await expect(page.getByRole('heading', { level: 2 }).first()).toContainText('November 20–26');
});

// A glide's end is told a moment after its last move: a step asked for in
// between lost its day to it, and the next one counted from there.
test('a step as the last one ends keeps its day', async ({ page }) => {
	await page.clock.setFixedTime(new Date('2026-11-20T10:00:00'));
	const id = await personalPlanId(page);
	// A meal in the loaded weeks, so the days show as the strip.
	const meal = await page.request.post(`/api/v1/meal-plans/${id}/entries`, {
		data: { day: '2026-12-08', title: 'Pizza bestellen' }
	});
	expect(meal.ok(), await meal.text()).toBe(true);
	await visit(page, `/plans/${id}`);
	await expect(page.locator('[data-week-from-now]')).toHaveText('Around today');
	const next = page.getByRole('button', { name: 'One day ahead', exact: true });
	await next.evaluate((button: HTMLElement) =>
		// Ahead of the strip's own listener: the second step is under way as it hears the end.
		addEventListener(
			'scrollend',
			() => {
				button.click();
				setTimeout(() => button.click());
			},
			{ capture: true, once: true }
		)
	);
	await next.click();
	await expect(page).toHaveURL(new RegExp(`/plans/${id}\\?from=2026-11-20$`));
});

// A finger can take the strip back to the very place a step set out from:
// that rest is the step's end too, and the next step counts from there.
test('a step taken back to its start is over', async ({ page }) => {
	await page.clock.setFixedTime(new Date('2026-11-20T10:00:00'));
	const id = await personalPlanId(page);
	// A meal in the loaded weeks, so the days show as the strip.
	const meal = await page.request.post(`/api/v1/meal-plans/${id}/entries`, {
		data: { day: '2026-12-08', title: 'Pizza bestellen' }
	});
	expect(meal.ok(), await meal.text()).toBe(true);
	await visit(page, `/plans/${id}`);
	await expect(page.locator('[data-week-from-now]')).toHaveText('Around today');
	const next = page.getByRole('button', { name: 'One day ahead', exact: true });
	const strip = page.getByRole('region', { name: 'Days', exact: true });
	await next.evaluate(
		(button, strip) =>
			new Promise<void>((over) => {
				const start = strip!.scrollLeft;
				const back = () => {
					if (strip!.scrollLeft === start) return;
					strip!.removeEventListener('scroll', back);
					strip!.addEventListener('scrollend', () => over(), { once: true });
					strip!.scrollTo({ left: start, behavior: 'instant' });
				};
				strip!.addEventListener('scroll', back);
				(button as HTMLElement).click();
			}),
		await strip.elementHandle()
	);
	await next.click();
	await expect(page).toHaveURL(new RegExp(`/plans/${id}\\?from=2026-11-18$`));
});

// The next weeks load once the strip rests near the end of the loaded days,
// and a slow server answers while the next step still glides: the days the
// load brings re-anchor the strip under that glide, which ends on its day,
// never carried past it.
test('a load that lands during a day step keeps the step on its day', async ({ page }) => {
	await page.clock.setFixedTime(new Date('2026-11-20T10:00:00'));
	const id = await personalPlanId(page);
	// A meal in the loaded weeks, so the days show as the strip.
	const meal = await page.request.post(`/api/v1/meal-plans/${id}/entries`, {
		data: { day: '2026-12-08', title: 'Pizza bestellen' }
	});
	expect(meal.ok(), await meal.text()).toBe(true);
	await visit(page, `/plans/${id}`);
	const days = page.getByRole('region', { name: 'Days', exact: true });
	await expect(days).toBeVisible();
	await expect(page.locator('[data-week-from-now]')).toHaveText('Around today');
	const next = page.getByRole('button', { name: 'One day ahead', exact: true });
	await next.click({ modifiers: ['Shift'] });
	await expect(page).toHaveURL(new RegExp(`/plans/${id}\\?from=2026-11-24$`));
	// From here every load waits until the test lets it answer.
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	let asked = 0;
	await page.route(new RegExp(`/api/v1/meal-plans/${id}(\\?|$)`), async (route) => {
		asked++;
		await held;
		await route.continue();
	});
	// A week on rests near the end of the loaded days: its load goes out.
	await next.click({ modifiers: ['Shift'] });
	await expect.poll(() => asked).toBeGreaterThan(0);
	await expect.poll(() => firstDay(days)).toBe('2026-12-01');
	const start = await days.evaluate((el) => el.scrollLeft);
	await next.click();
	// The load answers once the step's glide is under way.
	await page.waitForFunction(
		([el, from]) => (el as HTMLElement).scrollLeft !== from,
		[await days.elementHandle(), start] as const,
		{ polling: 'raf' }
	);
	release();
	await expect(page).toHaveURL(new RegExp(`/plans/${id}\\?from=2026-12-02$`));
	await expect.poll(() => firstDay(days)).toBe('2026-12-02');
	await frames(page);
	expect(await firstDay(days)).toBe('2026-12-02');
});

/** The first day whose left edge is inside the strip. */
const firstDay = (days: Locator) =>
	days.evaluate((el) => {
		const left = el.getBoundingClientRect().left;
		return [...el.querySelectorAll<HTMLElement>('[data-day]')]
			.find((d) => d.getBoundingClientRect().left >= left - 2)
			?.getAttribute('data-day');
	});

/** A size change sends every card in view from its old place, the shorter way on top. */
async function expectSizeGlide(
	page: Page,
	token: string,
	[from, to]: [string, string],
	[fromColumns, toColumns]: [number, number]
) {
	await openList(page, `/?tags=${token}`);
	await expect(cards(page)).toHaveCount(12);
	await page.getByRole('radio', { name: from }).click();
	await expect(page.getByRole('radio', { name: from })).toBeChecked();
	// That size's own glide has ended, or the next would cut it short.
	await glidesFinished(page);
	await expect.poll(() => columnCount(page)).toBe(fromColumns);

	const n = await glideCount(page);
	await page.getByRole('radio', { name: to }).click();
	const glide = await readyGlide(page, n);
	const was = new Map(glide.named.map(({ name, rect }) => [name, rect]));
	await glidesFinished(page, n);
	await expect.poll(() => columnCount(page)).toBe(toColumns);

	// Every card in view now: pictured on its way, from where it was.
	const inView = await page
		.getByRole('main')
		.locator('[data-card]')
		.evaluateAll((all) =>
			all
				.filter((card) => {
					const box = card.getBoundingClientRect();
					return box.bottom > 0 && box.top < window.innerHeight;
				})
				.map((card) => {
					const box = card.getBoundingClientRect();
					return {
						name: `card-${(card as HTMLElement).dataset.card}`,
						x: box.x,
						y: box.y + window.scrollY
					};
				})
		);
	expect(inView.length).toBeGreaterThan(0);
	const pictured = new Set(glide.pictures.map((p) => p.pseudo));
	const order: { z: number; way: number }[] = [];
	for (const card of inView) {
		expect(pictured, `${card.name} slides in`).toContain(`::view-transition-old(${card.name})`);
		const start = was.get(card.name);
		if (!start) continue;
		expectGlidesFrom(glide, card.name, start);
		const picture = glide.pictures.find((p) => p.pseudo === group(card.name))!;
		order.push({ z: Number(picture.zIndex), way: Math.hypot(card.x - start.x, card.y - start.y) });
	}
	// Cards in view before and after: the crossing order is checked on them.
	expect(order.length).toBeGreaterThan(0);
	expect(order.map(({ z }) => Number.isInteger(z))).not.toContain(false);
	const byZ = order.toSorted((a, b) => b.z - a.z);
	for (let i = 1; i < byZ.length; i++) {
		expect(byZ[i].way).toBeGreaterThanOrEqual(byZ[i - 1].way - 0.5);
	}
}

// What lies around something that comes, goes or changes its height moves with
// it. The browser is told so as an animation of `height`, by Svelte's
// `unfold` and by `glideHeight` alike.
test.describe('what unfolds moves its neighbors along', () => {
	type Step = { from: number; to: number; faint: boolean };
	type Watched = { selector: string; heights: Step[] };
	/**
	 * Waits, after `act`, for an animated height of an element `selector`
	 * matches or that holds one; `faint` tells one that fades on its way, past
	 * the last bit where it turns into what it lies on.
	 */
	async function watchHeights(page: Page) {
		await page.addInitScript(() => {
			const w = window as unknown as Watched;
			w.heights = [];
			const animate = Element.prototype.animate;
			Element.prototype.animate = function (frames, options) {
				const all = Array.isArray(frames) ? frames : [];
				const [from, to] = [all[0]?.height, all.at(-1)?.height].map((h) => parseFloat(String(h)));
				// Matched here and now: what folds away is gone from the page soon after.
				const { selector, heights } = w;
				const watched = selector && (this.matches(selector) || this.querySelector(selector));
				if (watched && from !== to && !Number.isNaN(from + to)) {
					const faint = all.some(
						({ opacity, height }) =>
							Number(opacity ?? 1) < 1 &&
							parseFloat(String(height)) - Math.min(from, to) > Math.abs(to - from) / 20
					);
					// Whole pixels: a measured height comes with a float's noise.
					heights.push({ from: Math.round(from), to: Math.round(to), faint });
				}
				return animate.call(this, frames, options);
			};
		});
		return async (selector: string, act: () => Promise<unknown>) => {
			await page.evaluate((selector) => Object.assign(window, { selector, heights: [] }), selector);
			await act();
			const read = () => page.evaluate(() => (window as unknown as Watched).heights[0]);
			await expect.poll(read).toBeTruthy();
			return await read();
		};
	}

	test('the linked recipes before step 1, past the third', async ({ page }) => {
		const glides = await watchHeights(page);
		const token = uniqueToken();
		const parts = await Promise.all(
			[1, 2, 3, 4, 5].map((n) =>
				create(page, {
					title: `Part ${n} ${token}`,
					steps: [{ text: 'Stir.', references: [], times: [] }]
				})
			)
		);
		const whole = await create(page, {
			title: `Whole ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: parts.map((p) =>
						line(p.title, 1, { linkedRecipeId: p.id, linkedAs: 'recipes' })
					)
				}
			],
			steps: [{ text: 'Serve.', references: [], times: [] }]
		});
		await visit(page, `/recipes/${whole.slug}`);
		await glides('[data-fold]', () =>
			page.getByRole('button', { name: '2 more', exact: true }).click()
		);
	});

	test('the group of a linked recipe once the list has enough of it', async ({ page }) => {
		const glides = await watchHeights(page);
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);
		const made = await page.request.post('/api/v1/shopping-lists', { data: { name: 'Market' } });
		const { id } = (await made.json()) as { id: string };
		const put = await page.request.post(`/api/v1/shopping-lists/${id}/recipes`, {
			data: {
				recipeId: tart.id,
				servings: 1,
				ingredients: [
					{ group: 0, index: 1 },
					{ group: 0, index: 0 }
				],
				linked: [{ recipeId: dough.id, whole: true }]
			}
		});
		expect(put.ok(), await put.text()).toBe(true);
		const pizza = await create(page, {
			title: `Pizza ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: [line('Dough', 1, { linkedRecipeId: dough.id, linkedAs: 'servings' })]
				}
			]
		});
		await visit(page, `/recipes/${pizza.slug}`);
		await page.getByRole('button', { name: 'Add to shopping list', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: 'Add to shopping list' });
		const enough = dialog.getByText(/Enough already/);
		await expect(enough).toBeVisible();
		await glides('ul', () => dialog.getByRole('button', { name: 'New list' }).click());
		await expect(enough).toHaveCount(0);
		// Read again, so the group starts anew inside its frame.
		await glides('*', () => dialog.getByRole('button', { name: 'Pick a list' }).click());
		await expect(enough).toBeVisible();
	});

	test('a timer in cook mode, from its start to its end', async ({ page }) => {
		const glides = await watchHeights(page);
		await page.clock.install({ time: new Date('2026-11-20T10:00:00') });
		const recipe = await create(page, {
			title: `Eggs ${uniqueToken()}`,
			steps: [
				{
					text: 'Boil for 2 minutes.',
					references: [],
					times: [{ phrase: '2 minutes', seconds: 120 }]
				}
			]
		});
		await visit(page, `/recipes/${recipe.slug}/cook?step=1`);
		const start = page.getByRole('button', { name: 'Start timer: 2 minutes', exact: true });
		await glides('[data-timer-dock]', () => start.click());
		await glides('[role="alert"]', () => page.clock.fastForward(120_000));
		await glides('*', () => page.getByRole('button', { name: 'Off', exact: true }).click());
		await expect(page.getByRole('alert')).toHaveCount(0);
	});

	test.describe('an admin', () => {
		// Settings → Import & export takes an import from an admin.
		test.use({ account: 'admin' });

		test('what needs a recipe of an import, as it is ticked', async ({ page }) => {
			const glides = await watchHeights(page);
			const token = uniqueToken();
			const dough = await createDough(page, token);
			const tart = await createTart(page, token, dough);
			const zip = await page.request.post('/api/v1/export', {
				data: { recipeIds: [tart.id, dough.id] }
			});
			await visit(page, '/settings/transfer');
			await page
				.getByLabel('Choose a file', { exact: true })
				.setInputFiles({ name: 'tart.zip', mimeType: 'application/zip', buffer: await zip.body() });
			const box = page
				.getByRole('region', { name: 'Import', exact: true })
				.getByRole('checkbox', { name: tart.title });
			await glides('li > * > * > .text-micro', () => box.click());
			await glides('li > * > * > .text-micro', () => box.click());
		});
	});

	test('the own page’s line about the list, once that is known', async ({ page }) => {
		const glides = await watchHeights(page);
		const dough = await createDough(page, uniqueToken());
		const made = await page.request.post('/api/v1/shopping-lists', { data: { name: 'Market' } });
		const { id } = (await made.json()) as { id: string };
		await page.request.post(`/api/v1/shopping-lists/${id}/recipes`, {
			data: { recipeId: dough.id, servings: 3, ingredients: [{ group: 0, index: 0 }] }
		});
		const answer = await holdBack(page, '**/api/v1/shopping-lists');
		await visit(page, `/recipes/${dough.slug}`);
		await page.getByRole('button', { name: 'Add to shopping list', exact: true }).click();
		await expect(page.getByRole('dialog', { name: 'Add to shopping list' })).toBeVisible();
		await glides('p', answer);
	});

	test('the own page’s line about the list comes once, in its last words', async ({ page }) => {
		const glides = await watchHeights(page);
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);
		const made = await page.request.post('/api/v1/shopping-lists', { data: { name: 'Market' } });
		const { id } = (await made.json()) as { id: string };
		for (const recipeId of [dough.id, tart.id])
			await page.request.post(`/api/v1/shopping-lists/${id}/recipes`, {
				data: { recipeId, servings: 3, ingredients: [{ group: 0, index: 0 }] }
			});
		const answer = await holdBack(page, '**/linked-recipes');
		await visit(page, `/recipes/${dough.slug}`);
		await page.getByRole('button', { name: 'Add to shopping list', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: 'Add to shopping list' });
		await expect(dialog.getByRole('button').filter({ hasText: 'Market' })).toBeVisible();
		await expect(dialog.getByText(/^Already/)).toHaveCount(0);
		await glides('p', answer);
		await expect(dialog.getByText(new RegExp(`^Already.*${tart.title}`))).toBeVisible();
	});

	test('the caption of a linked row, as it is unlinked and linked again', async ({ page }) => {
		const glides = await watchHeights(page);
		await holdTimer(page, UNDO);
		const token = uniqueToken();
		const tart = await createTart(page, token, await createDough(page, token));
		await visit(page, `/recipes/${tart.slug}/edit`);
		await page.getByRole('button', { name: /^Linked recipe: / }).click();
		await glides('p.text-micro', () => page.getByRole('menuitem', { name: 'Unlink' }).click());
		await glides('p.text-micro', () =>
			page.getByRole('button', { name: 'Undo', exact: true }).click()
		);
	});

	test('the plan’s recipes, once the preview is there', async ({ page }) => {
		const glides = await watchHeights(page);
		await page.clock.setFixedTime(new Date('2026-11-18T10:00:00'));
		const token = uniqueToken();
		const plan = await personalPlanId(page);
		// More of them than the dialog has room for.
		for (let n = 1; n <= 14; n++) {
			const { id } = await createDough(page, `${n} ${token}`);
			await page.request.post(`/api/v1/meal-plans/${plan}/entries`, {
				data: { day: '2026-11-19', recipeId: id }
			});
		}
		const answer = await holdBack(page, '**/shopping-preview*');
		await visit(page, `/plans/${plan}?from=2026-11-16`);
		await page
			.getByRole('main')
			.getByRole('button', { name: /^Put on the list/ })
			.click();
		const dialog = page.getByRole('dialog', { name: 'Put on the list' });
		await expect(dialog).toBeVisible();
		// Come to rest: it opens a little smaller.
		await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
		const grown = await glides('ul', answer);
		// As far as it shows above the buttons, or it would stop dead on the way.
		const list = dialog.locator('.overflow-clip:has(ul)').first();
		const settled = () =>
			list.evaluate(async (el) => {
				await Promise.all(el.getAnimations().map((a) => a.finished));
				const foot = el.closest('[role=dialog]')!.querySelector('[data-dialog-foot]')!;
				return foot.getBoundingClientRect().top - el.getBoundingClientRect().top;
			});
		expect(Math.abs(grown.to - (await settled()))).toBeLessThanOrEqual(1);
	});

	test('the ingredients, as another list is picked that has some of them', async ({ page }) => {
		const glides = await watchHeights(page);
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);
		const ids: string[] = [];
		for (const name of ['Full', 'Empty']) {
			const made = await page.request.post('/api/v1/shopping-lists', { data: { name } });
			ids.push(((await made.json()) as { id: string }).id);
		}
		await page.request.post(`/api/v1/shopping-lists/${ids[0]}/recipes`, {
			data: {
				recipeId: tart.id,
				servings: 1,
				ingredients: [{ group: 0, index: 0 }],
				linked: [{ recipeId: dough.id, whole: true }]
			}
		});
		await page.addInitScript((id) => localStorage.setItem('rezepte:last-list', id), ids[0]);
		await visit(page, `/recipes/${tart.slug}`);
		await page.getByRole('button', { name: 'Add to shopping list', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: 'Add to shopping list' });
		await expect(dialog.getByText(/Enough already/)).toBeVisible();
		await dialog.getByRole('button').filter({ hasText: 'Full' }).click();
		const frame = await glides('.scroll-fades', () =>
			page.getByRole('option', { name: 'Empty', exact: true }).click()
		);
		expect(frame.to).toBeGreaterThan(frame.from);
	});

	test.describe('on a phone', () => {
		test.use(phone);

		test('a toast leaves at the edge it came in at', async ({ page }) => {
			await holdTimer(page, UNDO);
			const token = uniqueToken();
			const tart = await createTart(page, token, await createDough(page, token));
			await visit(page, `/recipes/${tart.slug}/edit`);
			await page.getByRole('button', { name: /^Linked recipe: / }).click();
			await page.evaluate(() => {
				const w = window as unknown as { edges: Set<string | undefined> };
				w.edges = new Set();
				const look = () => {
					for (const t of document.querySelectorAll<HTMLElement>('[data-sonner-toast]'))
						w.edges.add(t.dataset.yPosition);
				};
				new MutationObserver(look).observe(document, {
					attributes: true,
					childList: true,
					subtree: true
				});
			});
			await page.getByRole('menuitem', { name: 'Unlink' }).click();
			await page.getByRole('button', { name: 'Undo', exact: true }).click();
			await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
			const edges = await page.evaluate(() => [
				...(window as unknown as { edges: Set<string> }).edges
			]);
			expect(edges).toEqual(['top']);
		});

		test('the timers of cook mode, shown and hidden', async ({ page }) => {
			const glides = await watchHeights(page);
			const recipe = await create(page, {
				title: `Eggs ${uniqueToken()}`,
				steps: [
					{
						text: 'Boil for 2 minutes.',
						references: [],
						times: [{ phrase: '2 minutes', seconds: 120 }]
					}
				]
			});
			await visit(page, `/recipes/${recipe.slug}/cook?step=1`);
			await glides('[data-timer-dock]', () =>
				page.getByRole('button', { name: 'Start timer: 2 minutes', exact: true }).click()
			);
			// The panel grows out of the capsule and goes back into it, never see-through.
			const capsule = page.getByRole('button', { name: /^Show all timers/ });
			const height = Math.round((await capsule.boundingBox())!.height);
			const panel = '[aria-label="Hide timers"]';
			const up = await glides(panel, () => capsule.click());
			expect(up).toMatchObject({ from: height, faint: false });
			expect(up.to).toBeGreaterThan(height);
			const down = await glides(panel, () =>
				page.getByRole('button', { name: 'Hide timers', exact: true }).click()
			);
			expect(down).toMatchObject({ to: height, faint: false });
		});

		test('the recipes of cook mode, never see-through, and "Start over"', async ({ page }) => {
			const glides = await watchHeights(page);
			const token = uniqueToken();
			const tart = await createTart(page, token, await createDough(page, token));
			await visit(page, `/recipes/${tart.slug}/cook?step=1`);
			const opened = await glides('[data-rows]', () => page.locator('[data-bar]').click());
			expect(opened.faint).toBe(false);
			const closed = await glides('[data-rows]', () =>
				page.locator('[data-rows] [aria-current]').click()
			);
			expect(closed.faint).toBe(false);
			await visit(page, `/recipes/${tart.slug}/cook?step=0`);
			await page.locator('[data-cook-card]').click();
			await page.getByRole('button', { name: 'Next', exact: true }).click();
			await page.keyboard.press('Escape');
			await glides('button', () =>
				page.getByRole('button', { name: 'Start over', exact: true }).click()
			);
		});

		// The open list's row fades over the bar, whose name may break elsewhere.
		test('a long name in the recipes of cook mode never shows twice', async ({ page }) => {
			await installUntil(page);
			const token = uniqueToken();
			const tart = await createTart(
				page,
				`with roasted tomatoes, garlic, lemon and the herbs of the garden ${token}`,
				await createDough(page, token)
			);
			await visit(page, `/recipes/${tart.slug}/cook?step=1`);
			await page.locator('[data-bar]').click();
			const row = page.locator('[data-rows] [aria-current]');
			await expect(row).toBeVisible();
			await expect
				.poll(() => row.evaluate((el) => el.closest('nav > div')!.getAnimations().length))
				.toBe(0);
			const seen = await row.evaluate(async (button: HTMLElement) => {
				const list = button.closest('nav > div')!;
				const name = button.querySelector('[data-name]')!;
				// Paused in the frame it starts in, then read all the way.
				button.click();
				const glide = await window.until(() => list.getAnimations()[0], 'the list folding');
				glide.pause();
				const end = Number(glide.effect!.getComputedTiming().endTime);
				return Array.from({ length: 100 }, (_, i) => {
					glide.currentTime = (end * i) / 100;
					const over = Number(getComputedStyle(list).opacity);
					const inRow = over * Number(getComputedStyle(name).opacity);
					return Math.min(inRow, 1 - over);
				});
			});
			expect(Math.max(...seen)).toBeLessThan(0.05);
		});
	});
});

// Counted in what the page does, never in time, which measures the machine.
test.describe('what a motion costs', () => {
	// WebKit lays out every row on the list's subgrid again for each frame of
	// a fold: the rows hold the measured columns meanwhile, and an inherited
	// `--unfold` would restyle all that is in the fold on each frame.
	test('a linked line folds on rows that hold their columns, and frees them', async ({ page }) => {
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);
		await visit(page, `/recipes/${tart.slug}`);
		const fold = lineOf(page, dough.title);
		await expect(fold).toBeVisible();
		await page.evaluate(() => {
			const w = window as unknown as { held: string[]; animated: string[] };
			w.held = [];
			w.animated = [];
			new MutationObserver((all) => {
				for (const { target } of all)
					if (target instanceof HTMLLIElement) w.held.push(target.style.gridTemplateColumns);
			}).observe(document.querySelector('main')!, { attributeFilter: ['style'], subtree: true });
			const animate = Element.prototype.animate;
			Element.prototype.animate = function (keyframes, options) {
				if (this.matches('[data-thread-panel]') && Array.isArray(keyframes))
					w.animated.push(...keyframes.flatMap((frame) => Object.keys(frame)));
				return animate.call(this, keyframes, options);
			};
		});
		const rows = await fold.evaluate(
			(el) => el.closest('ul')!.parentElement!.querySelectorAll(':scope > ul > li').length
		);
		await fold.click();
		await expect(fold).toHaveAttribute('aria-expanded', 'true');
		const seen = () =>
			page.evaluate(() => {
				const w = window as unknown as { held: string[]; animated: string[] };
				return { held: w.held, animated: [...new Set(w.animated)] };
			});
		await expect.poll(async () => (await seen()).held.length).toBe(2 * rows);
		const { held, animated } = await seen();
		// Every row the same measured columns, then every row its subgrid again.
		expect(new Set(held.slice(0, rows)).size).toBe(1);
		expect(held[0]).toMatch(/^22px [\d.]+px minmax\(0(px)?, 1fr\)$/);
		expect(held.slice(rows)).toEqual(Array(rows).fill(''));
		expect(animated).toContain('height');
		expect(animated).not.toContain('--unfold');
	});

	// A `:has()` on the box around a group's rows restyled every row for each
	// row added: 2,000 elements for the 37th line.
	test('a line added to a long recipe does not restyle the lines it has', async ({
		page,
		browser
	}) => {
		const recipe = await create(page, {
			title: `Long ${uniqueToken()}`,
			ingredientGroups: [
				{ name: null, ingredients: Array.from({ length: 40 }, (_, i) => line(`Thing ${i}`, i + 1)) }
			]
		});
		await visit(page, `/recipes/${recipe.slug}/edit`);
		const names = page.locator('input[id^="ingredient-name-"]');
		await expect(names).toHaveCount(40);
		const inRows = await names
			.first()
			.evaluate((el) => el.closest('ul')!.querySelectorAll('*').length);
		await browser.startTracing(page, { categories: ['devtools.timeline'] });
		await page.getByRole('button', { name: 'Add ingredient', exact: true }).first().click();
		await expect(names).toHaveCount(41);
		await frames(page);
		const trace = JSON.parse((await browser.stopTracing()).toString()) as {
			traceEvents: { name: string; args: { elementCount?: number } }[];
		};
		const styled = trace.traceEvents
			.filter((event) => event.name === 'UpdateLayoutTree')
			.map((event) => event.args.elementCount ?? 0);
		expect(Math.max(...styled)).toBeGreaterThan(0);
		expect(Math.max(...styled), 'elements styled in one pass').toBeLessThan(inRows / 4);
	});
});
