import type { ErrorCode } from '../src/lib/api/limits.gen';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import {
	expect,
	request as playwrightRequest,
	test as base,
	type APIRequestContext,
	type APIResponse,
	type Browser,
	type Locator,
	type Page,
	type TestInfo
} from '@playwright/test';
import type { Editor } from '@tiptap/core';
// Type-only, so the relative hop into `src` is erased at runtime and the e2e
// suite still speaks the same contract as the app.
import type { Collection, CollectionInput } from '../src/lib/api/collections';
import type { Image, Recipe, RecipeInput } from '../src/lib/api/recipes';
import type { UserAccount } from '../src/lib/api/users';
import { SLOW, slowDown } from '../scripts/slow-down';

export { expect };

/** Where the instance answers: the config's `baseURL`, for what runs without a page. */
const BASE_URL =
	process.env.E2E_BASE_URL ?? `http://localhost:${process.env.RZP_BACKEND_PORT ?? 8060}`;

/** Whoever an API helper acts as: a page, a context, or the `owner` fixture. */
export type Caller = { request: APIRequestContext };

/** The ids of the people the running test made, for the `sweep` fixture. */
const made: string[] = [];

/**
 * The suite's `test`. Every test's page is signed in as `me`, a new account of
 * its own, before the first line runs (playwright.dev/docs/auth: the
 * `storageState` fixture, through the API).
 *
 * - `test.use({ account: 'admin' })`: the new account manages people too.
 * - `test.use({ account: 'owner' })`: the page is the instance's one owner,
 *   whom every test shares. Only for what the owner alone may do.
 * - `test.use({ storageState: SIGNED_OUT })`: the page is nobody.
 * - `owner` acts as the owner through the API beside the page: more people come
 *   from `createUser(owner)`, and `signedInAs` or `signInAs` opens their page.
 */
export const test = base.extend<
	{ account: 'member' | 'admin' | 'owner'; me: UserAccount; sweep: void },
	{ owner: Caller; janitor: Caller }
>({
	browser: [
		async ({ browser }, use) => {
			if (SLOW) slowDown(browser, SLOW);
			await use(browser);
		},
		{ scope: 'worker' }
	],
	account: ['member', { option: true }],
	owner: [
		// eslint-disable-next-line no-empty-pattern -- Playwright reads the fixtures a fixture needs from this pattern
		async ({}, use) => {
			const request = await apiSession('admin');
			await use({ request });
			await request.dispose();
		},
		{ scope: 'worker' }
	],
	janitor: [
		async ({ owner }, use) => {
			const { username } = await createUser(owner, { username: 'janitor', role: 'admin' });
			made.pop();
			const request = await apiSession(username);
			await use({ request });
			await request.dispose();
		},
		{ scope: 'worker' }
	],
	// The people a test made go with it: a page that lists everyone would grow by
	// a row with every test and end up seconds slow. Their recipes and collections
	// pass to whoever deletes them, so to the janitor and never to the owner.
	sweep: [
		async ({ owner, janitor }, use) => {
			await use();
			for (const id of made.splice(0)) {
				const person = `/api/v1/users/${id}`;
				let gone = await janitor.request.delete(person);
				if (gone.status() === 403) {
					// An admin: only the owner may touch one.
					await owner.request.patch(person, { data: { role: 'user' } });
					gone = await janitor.request.delete(person);
				}
				// 404: the test deleted them itself.
				expect([204, 404], `DELETE ${person}: ${await gone.text()}`).toContain(gone.status());
			}
		},
		{ auto: true }
	],
	me: async ({ account, owner }, use) => {
		if (account !== 'owner')
			return use(await createUser(owner, { role: account === 'admin' ? 'admin' : 'user' }));
		await use((await (await owner.request.get('/api/v1/auth/me')).json()) as UserAccount);
	},
	page: async ({ page }, use) => {
		await use(page);
		// A stub still awaiting `route.fetch()` would fail the teardown.
		if (!page.isClosed()) await page.unrouteAll({ behavior: 'ignoreErrors' });
	},
	storageState: async ({ me }, use) => {
		const request = await apiSession(me.username);
		const state = await request.storageState();
		await request.dispose();
		await use(state);
	}
});

/** For `test.use({ storageState })`, and a second context nobody is signed in to. */
export const SIGNED_OUT = { cookies: [], origins: [] };

/**
 * The password of every user this suite bootstraps: the username with `1234`
 * appended, the repository's rule for development credentials (see
 * docs/memory/content/conventions/dev-credentials.mdx). Derived rather than
 * written out, so no test has to invent one and none has to be looked up.
 */
export function devPassword(username: string): string {
	return `${username}1234`;
}

/** The replacement password where a test rotates one. Same rule, `5678`. */
export function devPasswordNext(username: string): string {
	return `${username}5678`;
}

/**
 * Pins the interface language for one browser context, so a test says which
 * language it is reading before it navigates rather than inheriting whatever
 * the browser or a previous account left behind. Writing the cookie directly
 * rather than clicking through settings keeps this out of the tests that are
 * not about language - `locale.test.ts` drives the real switch.
 */
export async function pinLocale(page: Page, locale: 'en' | 'de' = 'en'): Promise<void> {
	// Not from page.url(), which is still about:blank before the first
	// navigation - and the cookie has to be in place before that.
	await page
		.context()
		.addCookies([{ name: 'PARAGLIDE_LOCALE', value: locale, url: new URL(BASE_URL).origin }]);
}

/**
 * How long a sign-in asks again while the service answers 429 or 503, and
 * how often. The workers' first sign-ins of `admin` race the throttle (it
 * counts an attempt when it begins and locks a name at the fifth in flight),
 * and the first success unlocks it again, so the lock's Retry-After (30 s)
 * is ignored. A 503 is the password hasher's full queue.
 */
const SIGN_IN_INTERVALS = [250, 500, 1_000];
const SIGN_IN_BUDGET = 15_000;

/** Sends what needs the password hasher, again while the service answers 429 or 503. */
async function askHasher(send: () => Promise<APIResponse>, what: string): Promise<APIResponse> {
	let response: APIResponse | undefined;
	await expect
		.poll(
			async () => {
				response = await send();
				return [429, 503].includes(response.status());
			},
			{
				message: `${what}: the throttle race or a busy password hasher`,
				intervals: SIGN_IN_INTERVALS,
				timeout: SIGN_IN_BUDGET
			}
		)
		.toBe(false);
	expect(response!.ok(), `${what}: ${response!.status()} ${await response!.text()}`).toBe(true);
	return response!;
}

/** Signs `username` in with its development password, on the cookies of `request`. */
const postLogin = (request: APIRequestContext, username: string) =>
	askHasher(
		() =>
			request.post('/api/v1/auth/login', { data: { username, password: devPassword(username) } }),
		`POST /api/v1/auth/login as ${username}`
	);

/** An API session of its own, without a browser. */
async function apiSession(username: string): Promise<APIRequestContext> {
	const request = await playwrightRequest.newContext({
		baseURL: BASE_URL,
		storageState: SIGNED_OUT
	});
	await postLogin(request, username);
	return request;
}

/**
 * Signs `username` in with its development password, through the API, and
 * does not navigate: for a test whose next step is its own `page.goto`.
 * `page.request` shares the context's cookie jar, so the session cookie the
 * response sets signs the page in. Pins English first: `mise run e2e` starts
 * an instance with English as the default, so every account the suite creates
 * without naming a locale agrees with the pin (`locale.test.ts` is where
 * accounts say otherwise). A refusal other than 429 or 503 fails here, with
 * its status: a test about a refused sign-in uses `signInByForm`.
 */
export async function signIn(page: Page, username: string): Promise<void> {
	await pinLocale(page, 'en');
	await postLogin(page.request, username);
}

/**
 * Signs `username` in (`signIn`) and opens the overview, returning once
 * `main` renders, so a test does not repeat that.
 */
export async function login(page: Page, username: string) {
	await signIn(page, username);
	await page.goto('/');
	await expect(page).toHaveURL('/');
	await page.getByRole('main').waitFor();
}

/**
 * Opens `path` and waits for `there`, a part of the page, or for the app to
 * stand. The first page of a fresh browser loads the whole app: arriving is
 * setup and takes the test's own time, not one expectation's.
 */
export async function visit(page: Page, path: string, there = page.locator('[data-app]')) {
	await page.goto(path);
	await there.waitFor();
}

/**
 * Opens the overview, narrowed to `token` (a search, or `query` for tags and
 * chips), and returns once the list's answer is in. What a test then expects of
 * the cards waits for the cards alone: a loaded WebKit takes four seconds to
 * start the app and ask, which left the first look at a card one of its five.
 */
export async function openList(
	page: Page,
	token = '',
	query = token && `q=${token}`,
	options?: Parameters<Page['goto']>[1]
) {
	const answer = page.waitForResponse((r) => {
		const { pathname, search } = new URL(r.url());
		return pathname === '/api/v1/recipes' && search.includes(token);
	});
	await page.goto(query ? `/?${query}` : '/', options);
	await answer;
}

/**
 * Signs in through the form on /login with any password, for a test about the
 * form or a refusal; returns on the click, so the caller reads the outcome.
 * Never `admin`: a wrong attempt counts toward the name's lock, and every
 * worker's `owner` signs in to that account. Use a user of the test's own or a
 * name nobody has.
 */
export async function signInByForm(page: Page, username: string, password: string) {
	if (username === 'admin')
		throw new Error('signInByForm: a user of the test’s own, never the shared admin');
	await pinLocale(page, 'en');
	await page.goto('/login');
	await openLoginSheet(page);
	await page.getByLabel('Username', { exact: true }).fill(username);
	await page.getByLabel('Password', { exact: true }).fill(password);
	await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/**
 * Signs whoever is in out and `username` in, by dropping the session cookie
 * and the device's account list: kept, the list would hand the one before
 * over, and a later sign-out would land on /switch instead of /login.
 */
export async function switchTo(page: Page, username: string) {
	await page.context().clearCookies({ name: 'rezepte_session' });
	await page.context().clearCookies({ name: 'rezepte_accounts' });
	await login(page, username);
}

/**
 * `switchTo` without opening the overview: for a test whose next step is its
 * own `page.goto` or an API call.
 */
export async function signInAs(page: Page, username: string) {
	await page.context().clearCookies({ name: /^rezepte_/ });
	await signIn(page, username);
}

/**
 * Below `lg` the login opens on a cover with one "Sign in" button, and the
 * form waits in a sheet behind it. Raises the sheet; a no-op on desktop and
 * on URLs that start open (`?add=1`, `?username=`), where there is no cover.
 */
export async function openLoginSheet(page: Page) {
	const cover = page.locator('[data-auth-cover]');
	// Wait for the page to settle on one of its two states, or a cover that has
	// not mounted yet would be taken for its absence. Both are in the DOM on a
	// phone (the form waits hidden behind the cover), so only the shown one counts.
	await expect(
		cover.or(page.getByLabel('Username', { exact: true })).filter({ visible: true })
	).toHaveCount(1);
	// Retried until the field shows: right after a back navigation the page
	// change can still show the old page, so one look can miss a cover that
	// mounts a moment later, and the form then stays hidden behind it.
	const field = page.getByLabel('Username', { exact: true });
	await expect
		.poll(async () => {
			// eslint-disable-next-line no-restricted-syntax -- one look per attempt; the retry decides
			if (await cover.isVisible()) {
				await cover.getByRole('button', { name: 'Sign in' }).click();
				await expect(field).toBeVisible();
			}
			// eslint-disable-next-line no-restricted-syntax -- one look per attempt; the retry decides
			return field.isVisible();
		})
		.toBe(true);
}

/**
 * Signs out through the menu that holds "Settings" and "Sign out". The two
 * viewports build it differently - a Bits UI dropdown behind the avatar on
 * desktop, whose entries are `menuitem`s, and the bottom nav's "You" sheet
 * with a real button on phones, since the top bar is `md:` only - so the walk
 * depends on the project the test runs in. `locale` is the language the
 * signed-in account reads, for the one spec that signs a German account out.
 * Returns once the app has reached /login, so the session is gone by then.
 */
export async function signOut(
	page: Page,
	testInfo: TestInfo,
	locale: 'en' | 'de' = 'en'
): Promise<void> {
	const labels = {
		en: {
			nav: 'Main',
			you: 'You',
			accountMenu: 'Account menu',
			signOut: 'Sign out'
		},
		de: {
			nav: 'Hauptmenü',
			you: 'Du',
			accountMenu: 'Kontomenü',
			signOut: 'Abmelden'
		}
	}[locale];
	if (testInfo.project.name.startsWith('mobile')) {
		const nav = page.getByRole('navigation', { name: labels.nav });
		await nav.getByRole('button', { name: labels.you, exact: true }).click();
		await page.getByRole('dialog').getByRole('button', { name: labels.signOut }).click();
	} else {
		await page.getByRole('button', { name: labels.accountMenu }).click();
		await page.getByRole('menuitem', { name: labels.signOut }).click();
	}
	// The app opens /login once the logout request has come back. Returning
	// on the click left that request out while the next `login` began, and a
	// test found itself on /login right after signing in.
	await page.waitForURL((url) => url.pathname === '/login');
}

/**
 * A token unique to one test, used to keep recipes apart: the whole suite
 * runs against a single binary with a single database, and the desktop and
 * mobile projects run at the same time, so every test titles and tags its
 * own recipes with one of these instead of assuming it is alone.
 *
 * After `e2e` come only consonants before `x`, so no number, no word and none of
 * the nonsense tests search for (`xyz`) can stand inside one: the search finds a
 * word anywhere in a title.
 */
export function uniqueToken(): string {
	const letter = () => 'bcdfghjklmnpqrstvw'[Math.floor(Math.random() * 18)];
	return `e2e${Array.from({ length: 10 }, letter).join('')}`;
}

/**
 * `name` with a token of its own at the end, or as it is when it carries one.
 * Recipes, collections, tags and people are seen by the whole instance, so the
 * helpers that create them name them through this: read the name they return.
 */
const ownName = (name: string, between = ' ') =>
	/e2e[a-z0-9]{5}/.test(name) ? name : `${name}${between}${uniqueToken()}`;

const fixtures: Partial<Record<'en' | 'de', RecipeInput[]>> = {};

/**
 * Returns a copy of one of the recipes the service tests are seeded with
 * (`service/internal/recipe/testdata/recipes.<locale>.json`), so the e2e
 * suite exercises the same realistic data - ingredient groups and all.
 * English by default, like the rest of the suite; a test asks for `de` only
 * when German content is what it is about - umlauts, or German's long
 * compound words - and says so where it does. A test creates it on its own,
 * so the links to other samples are taken off, which the set names by slug, and
 * the tags, which all recipes of the instance would share: a test names its own.
 */
export function loadFixture(index: number, locale: 'en' | 'de' = 'en'): RecipeInput {
	const set = recipeSet(locale);
	const fixture = set[index];
	if (!fixture) {
		throw new Error(`no ${locale} recipe fixture at index ${index}`);
	}
	const recipe = structuredClone(fixture);
	for (const line of recipe.ingredientGroups.flatMap((g) => g.ingredients)) {
		delete line.linkedRecipeId;
		delete line.linkedAs;
	}
	recipe.tags = [];
	return recipe;
}

/** How many sample recipes `loadFixture` has in `locale`: the demo's set, which grows. */
export function fixtureCount(locale: 'en' | 'de' = 'en'): number {
	return recipeSet(locale).length;
}

function recipeSet(locale: 'en' | 'de'): RecipeInput[] {
	let set = fixtures[locale];
	if (set === undefined) {
		const file = new URL(
			`../../service/internal/recipe/testdata/recipes.${locale}.json`,
			import.meta.url
		);
		set = fixtures[locale] = JSON.parse(readFileSync(file, 'utf8')) as RecipeInput[];
	}
	return set;
}

/**
 * Creates a recipe straight through the API, reusing the session cookie the
 * page logged in with (`page.request` shares the browser context's cookie
 * jar). It sends no `Origin`: the server rejects only a mutating call whose
 * Origin names another host, and lets one without the header through.
 *
 * Everyone on the instance sees it, so its title and tags get a token where they
 * carry none: read them from what it returns. `verbatim` is for a test of how
 * just that title is laid out, which narrows its list to a tag of its own.
 */
export async function createRecipe(
	caller: Caller,
	input: RecipeInput,
	{ verbatim = false } = {}
): Promise<Recipe> {
	const response = await caller.request.post('/api/v1/recipes', {
		data: {
			// Not the instance's default, which editing-rights.test.ts flips meanwhile.
			editPolicy: 'open',
			...input,
			...(!verbatim && {
				title: ownName(input.title),
				tags: input.tags.map((tag) => ownName(tag))
			})
		}
	});
	expect(
		response.ok(),
		`POST /api/v1/recipes failed: ${response.status()} ${await response.text()}`
	).toBeTruthy();
	return (await response.json()) as Recipe;
}

/**
 * Holds the web fonts until the returned function is called, as on a slow
 * line. Open the page with `waitUntil: 'commit'`: the load event may wait
 * for them.
 */
export async function holdFonts(page: Page): Promise<() => void> {
	let release = () => {};
	const held = new Promise<void>((done) => (release = done));
	await page.route('**/*.woff2', async (route) => {
		await held;
		await route.continue();
	});
	return release;
}

/** Creates a collection through the API, as `caller`, named like `createRecipe`'s. */
export async function createCollection(
	caller: Caller,
	input: Partial<CollectionInput> & { title: string },
	{ verbatim = false } = {}
): Promise<Collection> {
	const title = verbatim ? input.title : ownName(input.title);
	const response = await caller.request.post('/api/v1/collections', {
		// `open` for the same reason: collection-editing-rights.test.ts flips the default.
		data: { description: '', recipeIds: [], editPolicy: 'open', ...input, title }
	});
	expect(
		response.ok(),
		`POST /api/v1/collections failed: ${response.status()} ${await response.text()}`
	).toBeTruthy();
	return (await response.json()) as Collection;
}

/**
 * Narrows the plain list of collections to one test's own: tests beside it
 * make enough to push them off the first page.
 */
export const listOnly = (page: Page, token: string) =>
	page.route(/\/api\/v1\/collections(\?(?!(.*&)?q=).*)?$/, async (route) => {
		if (route.request().method() !== 'GET') return route.fallback();
		await route.continue({ url: `${route.request().url()}&q=${token}` });
	});

/** The overview stands in its collections scope, `card`'s collection listed. */
export async function expectCollectionsScope(page: Page, card: Collection) {
	await expect(page.getByRole('radio', { name: 'Collections' })).toBeChecked();
	await expect(page.locator('main .collection-card').filter({ hasText: card.title })).toBeVisible();
	// The list is here, and its own write to the address has kept the scope.
	await expect(page).toHaveURL('/?scope=collections');
}

/** Stars a recipe through the API, as `caller`. A
 * card shows its star only on a favorite, and never as a button. */
export async function starRecipe(caller: Caller, recipeId: string) {
	const response = await caller.request.put(`/api/v1/recipes/${recipeId}/favorite`);
	expect(response.ok(), await response.text()).toBeTruthy();
}

/** Opens the recipe editor through whichever "new recipe" entry point the viewport shows. */
export async function openNewRecipe(page: Page) {
	const topBar = page.getByRole('link', { name: 'New recipe', exact: true });
	const bottomNav = page.getByRole('button', { name: 'New', exact: true });
	const write = page.getByRole('dialog').getByRole('button', { name: /^Write it yourself/ });
	await topBar.or(bottomNav).first().click();
	// The phone's "+" opens a sheet with two ways to a new recipe. An empty
	// overview's own "New recipe" link comes first in the page and goes
	// straight to the editor, while the bottom nav is still on screen - so
	// whether a sheet is coming is read from what happens, not from the nav:
	// the sheet's button or the editor's title field, whichever settles.
	const title = page.getByRole('textbox', { name: 'Title', exact: true });
	await write.or(title).waitFor();
	// eslint-disable-next-line no-restricted-syntax -- the wait above settled which of the two shows
	if (await write.isVisible()) await write.click();
	// The editor's own code loads only now, on the test's time.
	await title.waitFor();
	await expect(page).toHaveURL(/\/recipes\/new$/);
}

/** Opens the import dialog (desktop) or sheet (phone) through the viewport's own entry point. */
export async function openImport(page: Page) {
	const topBar = page.getByRole('banner').getByRole('button', { name: 'Import', exact: true });
	const bottomNav = page.getByRole('button', { name: 'New', exact: true });
	await topBar.or(bottomNav).first().click();
	// eslint-disable-next-line no-restricted-syntax -- the click above settled which of the two entry points the viewport has
	if (await bottomNav.isVisible()) {
		await page
			.getByRole('dialog')
			.getByRole('button', { name: /^Import/ })
			.click();
	}
	// The dialog opens only once its lazy form has loaded; a failed load closes
	// it again and leaves a toast, which the failure names. A busy machine takes
	// any time to load it, which counts toward the test's budget.
	const dialog = page.getByRole('dialog', { name: 'Import recipe' });
	const failed = page.getByText('The import did not work. Please try again.', { exact: true });
	await dialog.or(failed).waitFor();
	// One look: the toast is either there now or never.
	const failures = await failed.count();
	expect(failures, 'the import form failed to load (import_error toast)').toBe(0);
	await expect(dialog).toBeVisible();
}

/**
 * The overview's recipe cards, by their titles. Card titles are the only
 * level-3 headings inside `main` - the filter panel (a portaled dialog,
 * rendered outside `main`) has a level-3 heading per section under its
 * "Filters" level-2 title, so scoping to `main` is what keeps counting them
 * equivalent to counting the grid once that panel can be open at the same time.
 */
export const cards = (page: Page) => page.getByRole('main').getByRole('heading', { level: 3 });

/**
 * An ISO timestamp `days` before `now`, the instant the test pins the page
 * clock to (`page.clock.setFixedTime(now)`), so the page counts from it too.
 */
export const daysAgo = (days: number, now: Date) =>
	new Date(now.getTime() - days * 86_400_000).toISOString();

/**
 * Resolves after `n` animation frames inside the page: frame-bound, never
 * time-bound. Legal only after a signal that the action was handled (the
 * control's new state, an awaited response), before a negative check or a
 * measure of the settled page.
 */
export const frames = (page: Page, n = 2) =>
	page.evaluate(async (n) => {
		for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
	}, n);

/**
 * Cook mode shows the step whole: its text does not scroll, and no "Whole
 * step" says otherwise. The two are read together, since the button comes from
 * an observer: no button alone may only mean that it has not measured yet.
 */
export const expectStepWhole = (page: Page, message?: string) =>
	expect
		.poll(
			() =>
				page.locator('section[data-step]').evaluate((el) => ({
					hidden: Math.max(0, el.scrollHeight - el.clientHeight - 1),
					button: !!document.querySelector('[data-whole-step]')
				})),
			message
		)
		.toEqual({ hidden: 0, button: false });

/**
 * Stops the page's clock, so no toast or timer runs out before the test has
 * seen it, however slow the machine. Needs `page.clock.install()` before the
 * first navigation; `page.clock.resume()` lets time go on.
 */
export async function stopClock(page: Page): Promise<void> {
	// A minute ahead, more than a busy machine takes to send it: the clock cannot
	// stop at an instant it has already passed.
	await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
}

/**
 * Waits for `target`, a toast say, on a stopped clock. Each look moves the
 * clock on a little first, for the timers and frames the app needs to show
 * it; a toast's seconds are never used up before a look has seen it.
 */
export async function expectOnStoppedClock(page: Page, target: Locator): Promise<void> {
	await expect
		.poll(
			async () => {
				await page.clock.runFor(100);
				return target.count();
			},
			{ intervals: [100] }
		)
		.toBe(1);
	await expect(target).toBeVisible();
}

/** The toasts that say `text` and are not on their way out. */
export const liveToasts = (page: Page, text: string) =>
	page.locator('[data-sonner-toast][data-removed="false"]').filter({ hasText: text });

/**
 * The toast saying `text`, seen before, was taken away. Only under
 * `holdToasts` does that prove the app did it: otherwise it also runs out.
 */
export async function expectNoToast(page: Page, text: string) {
	await expect(liveToasts(page, text)).toHaveCount(0);
}

/**
 * Keeps every toast until the app or the test takes it away. Sonner closes
 * one some seconds after it appeared, and on a busy machine those run out
 * before a click on its button lands, or before anyone read it. Call it before
 * the first navigation, after `page.clock.install()` where a test has both. A
 * test about the lifetime itself drives the page clock instead (`stopClock`).
 */
export async function holdToasts(page: Page) {
	await page.addInitScript(() => {
		const timeout = window.setTimeout.bind(window);
		// Sonner's close timer is the one whose callback asks for `onAutoClose`.
		const closes = (run: TimerHandler) => String(run).includes('onAutoClose');
		window.setTimeout = ((run: TimerHandler, ms?: number, ...args: unknown[]) =>
			timeout(run, closes(run) ? 2 ** 31 - 1 : ms, ...args)) as typeof setTimeout;
	});
}

/**
 * The app's timers of `ms` wait for `comeDue` in the pages opened from here on.
 * What the app does once an answer took that long (the skeleton, a toast's
 * end) is another test's matter, and on a busy machine any answer may.
 */
export const holdTimer = (page: Page, ms: number) =>
	page.addInitScript((ms) => {
		const w = window as unknown as { held?: Map<number, { ms: number; run: () => void }> };
		const held = (w.held ??= new Map());
		const [wait, clear] = [window.setTimeout.bind(window), window.clearTimeout.bind(window)];
		window.setTimeout = ((run: () => void, at = 0, ...args: unknown[]) => {
			if (at !== ms) return wait(run, at, ...args);
			// An id of its own, which never comes due by itself.
			const id = wait(() => {}, 600_000);
			held.set(id, { ms, run });
			return id;
		}) as typeof window.setTimeout;
		window.clearTimeout = (id) => {
			held.delete(id as number);
			clear(id);
		};
	}, ms);

/** Returns once the app has started a timer of `ms`, held by `holdTimer`. Needs `installUntil`. */
export const timerHeld = (page: Page, ms: number) =>
	page.evaluate(
		(ms) =>
			window.until(() => {
				const { held } = window as unknown as { held: Map<number, { ms: number }> };
				return [...held.values()].some((timer) => timer.ms === ms);
			}, `a timer of ${ms} ms`),
		ms
	);

/**
 * Lets the held timers of `ms` come due, once the app has started one. Needs
 * `installUntil`. `dropped`: the app may have cleared its timer since
 * (`timerHeld` saw it start), so none left is fine.
 */
export const comeDue = (page: Page, ms: number, { dropped = false } = {}) =>
	page.evaluate(
		([ms, dropped]) =>
			window.until(() => {
				const { held } = window as unknown as {
					held: Map<number, { ms: number; run: () => void }>;
				};
				const due = [...held].filter(([, timer]) => timer.ms === ms);
				for (const [id, timer] of due) {
					// One that came due before it may have cleared it.
					if (held.delete(id)) timer.run();
				}
				return dropped || due.length > 0;
			}, `a timer of ${ms} ms`),
		[ms, dropped] as const
	);

/**
 * Answers whether single sign-on is on, so /login renders the same on a
 * laptop as on CI, where Dex runs and `oidc.test.ts` switches it while other
 * workers render the page: without `name` there is no "Continue with" button.
 * Call it before the first navigation to /login. A `page.route` stub: on
 * WebKit it needs service workers blocked, or the app's worker answers first.
 */
export async function stubOidc(page: Page, name?: string) {
	await page.route('**/api/v1/auth/oidc', (route) =>
		route.fulfill({ json: name ? { enabled: true, name } : { enabled: false } })
	);
}

// Assertion budgets above the config's default, each named after what is
// slow; never a number at the call site, never a budget below the default.
/** A mail through the service's queue into Mailpit. */
export const MAIL = 20_000;
/** A scan's reading of a page, OCR in the browser. */
export const OCR = 30_000;
/** A toast's own lifetime (Sonner's 4 s) and its exit, before it is gone. */
export const TOAST = 15_000;
/**
 * Drawing the share card into a PNG. Linux WebKit paints on the CPU and draws
 * the card once more per picture in it (modern-screenshot's Safari decode
 * fix): 0.7 to 5.4 s measured at one CPU, where Chromium takes under one.
 */
export const DRAW = 20_000;

/** The stored sign-in configuration, without the connection counts other specs change in parallel. */
export function configured({ source, issuer, clientId, secretSet, name }: Record<string, unknown>) {
	return { source, issuer, clientId, secretSet, name };
}

/**
 * Skips a test whose test service (Mailpit, Dex) is not running, but fails it
 * on CI: the e2e job starts every service, so a missing one there is a broken
 * job, not a choice to make.
 */
export function requireService(running: boolean, what: string): void {
	if (running) return;
	if (process.env.CI)
		throw new Error(`${what} is not running; the CI e2e job starts it as a service`);
	test.skip(true, `${what} is not running`);
}

/** Whether the test runs on a phone project (mobile, or WebKit's iPhone). */
export const isPhone = (testInfo: TestInfo) => Boolean(testInfo.project.use.isMobile);

/**
 * The room, in px, beside an AI glow before the nearest box that clips it
 * (a dialog's scroll area), on its narrower side. The halo needs about 34px
 * to fade out before that edge, as the scan's stage leaves it.
 */
export const haloRoom = (glow: Locator) =>
	glow.evaluate((g) => {
		const r = g.getBoundingClientRect();
		for (let e = g.parentElement; e; e = e.parentElement) {
			const css = getComputedStyle(e);
			if (css.overflowX === 'visible' && css.overflowY === 'visible') continue;
			const b = e.getBoundingClientRect();
			return Math.min(r.left - b.left, b.right - r.right);
		}
		return Infinity;
	});

/** Opens the account menu (desktop) or the You sheet (phone); returns its surface. */
export async function openAccountMenu(page: Page, phone: boolean): Promise<Locator> {
	if (phone) {
		await page
			.getByRole('navigation', { name: 'Main' })
			.getByRole('button', { name: 'You', exact: true })
			.click();
		return page.getByRole('dialog');
	}
	await page.getByRole('button', { name: 'Account menu', exact: true }).click();
	return page.getByRole('menu');
}

/**
 * Returns once `surface`, a menu or a dialog just opened, takes keys. Bits
 * moves the focus in twice: a tick after opening, and again from its focus
 * scope's `requestAnimationFrame`, which would undo a pick made in between.
 * So: wait for the focus to be inside, then for one frame - a frame callback
 * asked for now runs after the scope's, asked for as the surface opened.
 */
export async function focusInside(surface: Locator) {
	await expect.poll(() => surface.evaluate((el) => el.contains(document.activeElement))).toBe(true);
	await frames(surface.page(), 1);
}

/** Takes the Web Share API away, so the page falls back to its download path. */
export async function noShareSheet(page: Page) {
	await page.addInitScript(() => {
		Object.defineProperty(Navigator.prototype, 'canShare', { value: undefined });
		Object.defineProperty(Navigator.prototype, 'share', { value: undefined });
	});
}

/** A browser context of its own, signed in as name. */
export async function signedInAs(browser: Browser, name: string) {
	const context = await browser.newContext({ storageState: SIGNED_OUT });
	const page = await context.newPage();
	await login(page, name);
	return { context, page };
}

/** The overview's search plate: field, filters, sort and card size in one landmark. */
export function plate(page: Page) {
	return page.getByRole('search', { name: 'Search and filter' });
}

/**
 * What runs sideways in a region: a scroller wider than its box, a visible
 * element past the region's edges, and the page itself. Empty when nothing
 * does; poll it, since a row folds after it is laid out.
 */
export function sideways(region: Locator): Promise<string[]> {
	return region.evaluate((root) => {
		const edge = root.getBoundingClientRect();
		const wide = [...root.querySelectorAll<HTMLElement>('*')]
			.filter((el) => !el.closest('[aria-hidden="true"]'))
			.filter((el) => {
				const { overflowX } = getComputedStyle(el);
				if (/auto|scroll/.test(overflowX)) return el.scrollWidth > el.clientWidth + 1;
				if (!el.checkVisibility({ visibilityProperty: true })) return false;
				const box = el.getBoundingClientRect();
				return box.width > 1 && (box.left < edge.left - 1 || box.right > edge.right + 1);
			})
			.map((el) => `${el.localName}.${el.className}`.slice(0, 80));
		const page = document.scrollingElement!;
		return page.scrollWidth > page.clientWidth ? [...wide, 'the page'] : wide;
	});
}

/** The overview's "Already at home" row. */
export function tickRow(page: Page) {
	return page.locator('[data-tick-row]');
}

/** The overview's search field - a combobox, since it suggests tags. */
export function searchField(page: Page) {
	return page.getByRole('combobox', { name: 'Search recipes' });
}

/**
 * Types into the overview's search field and submits it with Enter, which
 * searches at once instead of after the debounce and closes the tag
 * suggestions that would otherwise lie over the grid.
 */
export async function search(page: Page, term: string) {
	const field = searchField(page);
	await field.fill(term);
	await field.press('Enter');
	await expect(field).toHaveValue(term);
	await expect(page.getByRole('listbox', { name: 'Suggestions' })).toHaveCount(0);
}

/**
 * Records every `print()` in the top window as `page` or `frame`. A PDF
 * frame runs it only in a Chromium with its PDF viewer: the `chromium`
 * channel, not the default headless shell, which downloads the PDF instead.
 */
export async function observePrints(page: Page) {
	await page.addInitScript(() => {
		const top = window.top as unknown as { prints?: string[] };
		window.print = () => {
			(top.prints ??= []).push(window === window.top ? 'page' : 'frame');
		};
	});
}

export const prints = (page: Page) =>
	page.evaluate(() => (window as unknown as { prints?: string[] }).prints ?? []);

/** Opens the detail page's "..." menu - the only entry point both viewports share. */
export async function openRecipeMenu(page: Page) {
	await page.getByRole('button', { name: 'More actions', exact: true }).click();
	await expect(page.getByRole('menu')).toBeVisible();
}

/**
 * Opens the pass-on sheet on its Link tab. A phone (below 768px) opens it
 * from "Share", where its primary is "Share link" with a share sheet and
 * "Copy link" without one; from 768px it is the dialog behind "Pass on",
 * whose primary is "Copy link".
 */
export async function openLinkTab(page: Page): Promise<Locator> {
	const phone = (page.viewportSize()?.width ?? 1280) < 768;
	await page.getByRole('button', { name: phone ? 'Share' : 'Pass on', exact: true }).click();
	const sheet = page.getByRole('dialog', { name: 'Pass on recipe' });
	await sheet.getByRole('radio', { name: 'Link', exact: true }).click();
	return sheet;
}

/**
 * A valid RGB PNG, 64×64 unless told otherwise, built in-process (signature,
 * IHDR, one deflated IDAT, IEND), so the suite needs no binary fixtures.
 * `tint` picks the color so two uploads are distinguishable in a screenshot.
 *
 * 64 px is deliberate: the service rejects anything smaller than 64 px on
 * either side (`image.minSide`), so this is the cheapest picture it accepts.
 */
export function tinyPng(
	tint: [number, number, number] = [200, 120, 40],
	width = 64,
	height = 64
): Buffer {
	const raw = Buffer.alloc(height * (1 + width * 3));
	for (let y = 0; y < height; y++) {
		const row = y * (1 + width * 3);
		raw[row] = 0; // filter: none
		for (let x = 0; x < width; x++) {
			raw.set(tint, row + 1 + x * 3);
		}
	}
	const chunk = (type: string, data: Buffer) => {
		const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
		const out = Buffer.alloc(8 + data.length + 4);
		out.writeUInt32BE(data.length, 0);
		typeAndData.copy(out, 4);
		out.writeUInt32BE(crc32(typeAndData), 8 + data.length);
		return out;
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr.set([8, 2, 0, 0, 0], 8); // depth 8, RGB, deflate, filter 0, no interlace
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(raw)),
		chunk('IEND', Buffer.alloc(0))
	]);
}

// CRC-32 (IEEE) as PNG requires; small enough to inline rather than pull a
// dependency or lean on node:zlib's crc32, which older Node versions lack.
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) {
		c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	}
	return c >>> 0;
});

function crc32(data: Buffer): number {
	let crc = 0xffffffff;
	for (const byte of data) {
		crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

/** Makes one of a recipe's images its cover, through the API with the page's session. */
export async function setCover(caller: Caller, recipeId: string, imageId: string): Promise<void> {
	const response = await caller.request.put(`/api/v1/recipes/${recipeId}/cover`, {
		data: { imageId }
	});
	expect(
		response.ok(),
		`PUT /api/v1/recipes/${recipeId}/cover failed: ${response.status()} ${await response.text()}`
	).toBeTruthy();
}

/** Uploads a PNG through the API with the page's session (multipart, part "file"). */
export async function uploadImage(caller: Caller, recipeId: string, png: Buffer): Promise<Image> {
	const response = await caller.request.post(`/api/v1/recipes/${recipeId}/images`, {
		multipart: { file: { name: 'photo.png', mimeType: 'image/png', buffer: png } }
	});
	expect(
		response.ok(),
		`POST /api/v1/recipes/${recipeId}/images failed: ${response.status()} ${await response.text()}`
	).toBeTruthy();
	return (await response.json()) as Image;
}

/**
 * Creates a person through the API as `caller`, an admin: the `owner` fixture. The
 * username gets a token where it carries none; read it from what this returns.
 * `locale` defaults to the instance's own, English, which the login pin expects.
 */
export async function createUser(
	caller: Caller,
	{
		username = 'fresh',
		...input
	}: {
		username?: string;
		password?: string;
		role?: 'admin' | 'user';
		locale?: 'en' | 'de';
		email?: string;
		displayName?: string;
		color?: string;
	} = {}
): Promise<UserAccount> {
	const name = ownName(username, '');
	const response = await askHasher(
		() =>
			caller.request.post('/api/v1/users', {
				data: { role: 'user', password: devPassword(name), ...input, username: name }
			}),
		'POST /api/v1/users'
	);
	const person = (await response.json()) as UserAccount;
	made.push(person.id);
	return person;
}

/**
 * Creates a user without a password through the API, as the signed-in admin,
 * named like `createUser`'s, with the setup link's path (`/welcome#<token>`) they
 * would get. The dialog that hands it out is setup-links.test.ts's first test.
 */
export async function createInvited(
	caller: Caller,
	prefix = 'guest'
): Promise<{ username: string; path: string }> {
	const username = ownName(prefix, '');
	const response = await caller.request.post('/api/v1/users', { data: { username, role: 'user' } });
	expect(
		response.ok(),
		`POST /api/v1/users failed: ${response.status()} ${await response.text()}`
	).toBeTruthy();
	const { id, setupLink } = (await response.json()) as { id: string; setupLink: { path: string } };
	made.push(id);
	return { username, path: setupLink.path };
}

/**
 * Changes instance settings through the API, as the signed-in owner. The
 * suite shares one instance, so a test that switches one on switches it off
 * again.
 */
export async function patchSettings(caller: Caller, data: Record<string, unknown>): Promise<void> {
	const response = await caller.request.patch('/api/v1/settings', { data });
	expect(
		response.ok(),
		`PATCH /api/v1/settings failed: ${response.status()} ${await response.text()}`
	).toBeTruthy();
}

/** Switches link previews, with how long a preview link lasts. */
export async function setLinkPreviews(
	caller: Caller,
	on: boolean,
	minutes: 15 | 60 | 1440 = 15
): Promise<void> {
	await patchSettings(caller, { linkPreviews: on, linkPreviewMinutes: minutes });
}

/**
 * Switches public sharing. `null` for either lifetime means no maximum /
 * permanent by default, matching the settings API.
 */
export async function setPublicShares(
	caller: Caller,
	on: boolean,
	defaultDays: 1 | 7 | 30 | 365 | null = null,
	maxDays: 1 | 7 | 30 | 365 | null = null
): Promise<void> {
	await patchSettings(caller, {
		publicShares: on,
		publicShareDefaultDays: defaultDays,
		publicShareMaxDays: maxDays
	});
}

/** A public link, as `POST /recipes/{id}/public-share` hands it out. */
export type PublicShare = {
	id: string;
	recipe: { id: string; slug: string; title: string };
	path: string;
	createdAt: string;
	expiresAt: string | null;
	status: string;
};

/**
 * Opens a public link to a recipe through the API, as the signed-in owner.
 * `days` follows the API: 1, 7, 30 or 365, `null` (the default) for
 * permanent.
 */
export async function createPublicShare(
	caller: Caller,
	recipeId: string,
	days: 1 | 7 | 30 | 365 | null = null
): Promise<PublicShare> {
	const response = await caller.request.post(`/api/v1/recipes/${recipeId}/public-share`, {
		data: { days }
	});
	expect(
		response.ok(),
		`POST /api/v1/recipes/${recipeId}/public-share failed: ${response.status()} ${await response.text()}`
	).toBeTruthy();
	return (await response.json()) as PublicShare;
}

/** Writes a comment on a recipe through the API, as the signed-in person. */
export async function addDiaryEntry(caller: Caller, recipeId: string, body: string): Promise<void> {
	const response = await caller.request.post(`/api/v1/recipes/${recipeId}/comments`, {
		data: { body }
	});
	expect(
		response.status(),
		`POST /api/v1/recipes/${recipeId}/comments: ${await response.text()}`
	).toBe(201);
}

/** Writes a comment with one photo through the API; returns the photo's id. */
export async function addDiaryPhoto(
	caller: Caller,
	recipeId: string,
	body: string,
	png: Buffer
): Promise<string> {
	const up = await caller.request.post(`/api/v1/recipes/${recipeId}/comment-images`, {
		multipart: { file: { name: 'photo.png', mimeType: 'image/png', buffer: png } }
	});
	expect(up.status(), `POST comment-images: ${await up.text()}`).toBe(201);
	const { id } = (await up.json()) as { id: string };
	const response = await caller.request.post(`/api/v1/recipes/${recipeId}/comments`, {
		data: { body, imageIds: [id] }
	});
	expect(response.status(), `POST comments: ${await response.text()}`).toBe(201);
	return id;
}

/**
 * Allows or withdraws a person's right to create public links, through the
 * API as the signed-in admin. Withdrawing pauses their existing links -
 * see the share validity rules.
 */
export async function setCanSharePublicly(
	caller: Caller,
	userId: string,
	on: boolean
): Promise<void> {
	const response = await caller.request.patch(`/api/v1/users/${userId}`, {
		data: { canSharePublicly: on }
	});
	expect(
		response.ok(),
		`PATCH /api/v1/users/${userId} failed: ${response.status()} ${await response.text()}`
	).toBeTruthy();
}

/** Sets the signed-in account's picture through the API (centered crop). */
export async function setOwnAvatarViaApi(caller: Caller, png: Buffer): Promise<string> {
	const response = await caller.request.put('/api/v1/auth/me/avatar', {
		multipart: { file: { name: 'me.png', mimeType: 'image/png', buffer: png } }
	});
	expect(response.ok(), `PUT /api/v1/auth/me/avatar failed: ${response.status()}`).toBeTruthy();
	return ((await response.json()) as { avatarId: string }).avatarId;
}

/**
 * Selects `word` in a step field, or puts the caret in front of it.
 *
 * The selection goes through the editor, not through the DOM selection: the
 * editor reads a DOM selection only on the `selectionchange` event that follows
 * it, and a key pressed before that event is handled at the old selection -
 * where the click landed. Under a loaded full run that window is wide enough to
 * hit. The word's text node is searched for, because a linked word sits in its
 * own decoration span.
 */
export async function selectInStep(step: Locator, word: string, what: 'word' | 'caret') {
	// A tap on a field that already has focus moves the caret to where it
	// landed, and on a phone that can arrive after the selection set below.
	if (!(await step.evaluate((field) => field.contains(document.activeElement)))) await step.click();
	await step.evaluate(
		(field, [wanted, what]) => {
			const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
			let text: Node | null = walker.nextNode();
			while (text && !text.textContent?.includes(wanted)) text = walker.nextNode();
			const at = text?.textContent?.indexOf(wanted) ?? -1;
			if (!text || at < 0) throw new Error(`"${wanted}" is not in the step`);
			const { editor } = field as HTMLElement & { editor: Editor };
			const from = editor.view.posAtDOM(text, at);
			const to = what === 'word' ? from + wanted.length : from;
			editor.chain().focus().setTextSelection({ from, to }).run();
		},
		[word, what] as const
	);
}

/**
 * Whether the step editor has the phone's layout: below `md` a marked word's
 * card is a bottom sheet that a tap opens, never a card at the caret.
 */
export async function phoneLayout(page: Page): Promise<boolean> {
	return page.evaluate(() => !matchMedia('(min-width: 48rem)').matches);
}

/** Two layout measurements agree within 2px; `what` names them in a failure. */
export function near(a: number, b: number, what: string) {
	expect(Math.abs(a - b), `${what}: ${a} vs ${b}`).toBeLessThanOrEqual(2);
}

/**
 * The edges of the recipe page's parts as laid out now: the desktop photo
 * column (`cover`, its bottom the thumbnail row's, the photo's or the drawn
 * cover's) and the photo itself (`photo`), the facts card with its plan row,
 * the ingredients and the method. A part not on screen is `null`; `band` says whether the
 * phone's photo band shows, with a photo or its placeholder.
 */
export async function recipeEdges(page: Page) {
	return page.evaluate(() => {
		const edges = (el: Element | null | undefined) => {
			if (!el) return null;
			const { left, right, top, bottom } = el.getBoundingClientRect();
			return { left, right, top, bottom };
		};
		const shown = (selector: string) =>
			[...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.offsetParent !== null);
		const section = (name: string) =>
			[...document.querySelectorAll('main h2')]
				.find((h) => h.textContent?.trim() === name)
				?.closest('section');
		const gallery = shown('[data-recipe-cover]')?.firstElementChild;
		// The drawn cover is the cover itself, no gallery with a thumbnail row.
		const last = gallery?.matches('[data-cover]') ? gallery : gallery?.lastElementChild;
		return {
			cover: gallery ? { ...edges(gallery)!, bottom: edges(last)!.bottom } : null,
			photo: edges(gallery?.querySelector('[data-cover]')),
			band: shown('[data-recipe-band]') !== undefined,
			card: edges(shown('[data-testid="recipe-facts"]')),
			ingredients: edges(section('Ingredients')),
			method: edges(section('Method')),
			scrollWidth: document.documentElement.scrollWidth
		};
	});
}

/**
 * Opens the card of the marked `word` in `step` the way the layout does: a
 * tap on a phone, which gets a sheet (a dialog), elsewhere the caret put
 * strictly inside the word at `inside`, which gets a card (a group). Returns
 * the card, found by its accessible `name`.
 */
export async function openWordCard(
	page: Page,
	step: Locator,
	word: string,
	inside: string,
	name: string
): Promise<Locator> {
	if (await phoneLayout(page)) {
		await step.locator(`[data-ref-word="${word}"]`).tap();
		return page.getByRole('dialog', { name });
	}
	await selectInStep(step, inside, 'caret');
	return page.getByRole('group', { name });
}

/**
 * Clicks `trigger` and returns the dialog called `name` once focus sits inside
 * it. Bits UI focuses a dialog's first field a frame after it opens, and
 * `fill` focuses, then types: a fill of a later field that frame lands in
 * would type into the first one. Open every dialog a test types into here.
 */
export async function openDialog(
	page: Page,
	trigger: Locator,
	name?: string | RegExp
): Promise<Locator> {
	await trigger.click();
	const dialog = page.getByRole('dialog', name === undefined ? {} : { name });
	await expect(dialog).toBeVisible();
	await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
	return dialog;
}

/** Opens a person's page from their card in the people list: the card is one link. */
export async function openFromPeopleList(row: Locator): Promise<void> {
	await row.getByRole('link').click();
}

/**
 * The open phone sheet's dim leaves `subject` lit: its hole (the overlay's
 * clip path, after the outer rectangle) stands `margin` clear of the subject
 * and of its `data-spotlight-with` elements, except where the bars pinned to
 * the top (`data-covers-top`) cut it, and never reaches into those bars.
 * Polled, as the page scrolls smoothly under the sheet; the result names
 * every edge that is off.
 */
export async function expectSpotlight(subject: Locator, margin = 8) {
	await expect
		.poll(() =>
			subject.evaluate((element, margin) => {
				const overlay = document.querySelector('[data-dialog-overlay]');
				if (!overlay) return ['no overlay'];
				const hole = getComputedStyle(overlay).clipPath.split('Z')[1] ?? '';
				const tokens = hole.match(/[MHVA]|-?[\d.]+(?:e[-+]?\d+)?/g) ?? [];
				const xs: number[] = [];
				const ys: number[] = [];
				for (let i = 0; i < tokens.length; i++) {
					const take = () => Number(tokens[++i]);
					if (tokens[i] === 'H') xs.push(take());
					else if (tokens[i] === 'V') ys.push(take());
					else if (tokens[i] === 'M' || tokens[i] === 'A') {
						// An arc's radii, rotation and flags come before its end point.
						if (tokens[i] === 'A') i += 5;
						xs.push(take());
						ys.push(take());
					}
				}
				if (xs.length === 0) return ['no hole'];
				const scope = element.closest('[data-spotlight-scope]');
				const boxes = [element, ...(scope?.querySelectorAll('[data-spotlight-with]') ?? [])].map(
					(part) => part.getBoundingClientRect()
				);
				const lit = {
					left: Math.min(...boxes.map((box) => box.left)),
					top: Math.min(...boxes.map((box) => box.top)),
					right: Math.max(...boxes.map((box) => box.right)),
					bottom: Math.max(...boxes.map((box) => box.bottom))
				};
				// The same rule as `coveredTop` in BottomSheet.svelte: a bar's `data-covers-top`
				// caps it in rem, and only bars pinned one below the other count.
				const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
				const bars = [...document.querySelectorAll<HTMLElement>('[data-covers-top]')]
					.map((bar) => {
						const box = bar.getBoundingClientRect();
						const cap = parseFloat(bar.dataset.coversTop ?? '') * rem;
						return { top: box.top, bottom: cap ? Math.min(box.bottom, box.top + cap) : box.bottom };
					})
					.filter((box) => box.bottom > box.top)
					.sort((a, b) => a.top - b.top);
				let covered = 0;
				for (const box of bars) if (box.top <= covered + 1) covered = Math.max(covered, box.bottom);
				const off: string[] = [];
				if (Math.min(...ys) < covered - 0.5) off.push('hole reaches into the top bar');
				if (Math.min(...ys) > Math.max(lit.top - margin, covered) + 0.5) off.push('top');
				if (Math.max(...ys) < lit.bottom + margin - 0.5) off.push('bottom');
				if (Math.min(...xs) > lit.left - margin + 0.5) off.push('left');
				if (Math.max(...xs) < lit.right + margin - 0.5) off.push('right');
				return off;
			}, margin)
		)
		.toEqual([]);
}

/**
 * One entry of a problem body a spec fakes. The type keeps a faked code one
 * the API can send, so a spec cannot pass on a refusal that does not exist.
 */
export type Refusal = {
	location: string;
	code: ErrorCode;
	limit?: number;
	line?: number;
	message?: string;
	/** A page's own text, sent with `no_recipe`. */
	pageText?: string;
};

/** The id of the signed-in person's own plan. */
export async function personalPlanId(caller: Caller): Promise<string> {
	const overview = (await (await caller.request.get('/api/v1/meal-plans')).json()) as {
		plans: { id: string; personal: boolean }[];
	};
	return overview.plans.find((p) => p.personal)!.id;
}

export const historyLength = (page: Page) => page.evaluate(() => history.length);

/**
 * A dialog's foot as [first content under the hairline, buttons over the
 * card's edge, hairline inset left, right]: [20, 20, 0, 0] in every dialog
 * and sheet ([Dialog footers](/architecture/design-dialog-footers)).
 * `button` names one of the foot's buttons; the hairline is the first
 * bordered box above its row, and a fade laid over the line (absolute) is
 * not content.
 */
export function footGaps(dialog: Locator, button: string) {
	return dialog.evaluate((box, name) => {
		const target = [...box.querySelectorAll('button')].find(
			(b) => b.textContent?.trim() === name && b.offsetParent
		)!;
		let line: Element | null = target.parentElement;
		while (line && parseFloat(getComputedStyle(line).borderTopWidth) === 0)
			line = line.parentElement;
		const first = [...line!.children].find(
			(e) => getComputedStyle(e).position !== 'absolute' && e.getBoundingClientRect().height > 0
		)!;
		const [c, b, l, f] = [box, target, line!, first].map((e) => e.getBoundingClientRect());
		return [
			Math.round(f.top - l.top - 1),
			Math.round(c.bottom - b.bottom),
			Math.round(l.left - c.left),
			Math.round(c.right - l.right)
		];
	}, button);
}

/** How many columns the overview's cards fill, once they stopped moving. */
export async function columnCount(page: Page) {
	let last = '';
	await expect
		.poll(async () => {
			const now = JSON.stringify(
				await page
					.getByRole('main')
					.getByRole('article')
					.evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().left))
			);
			const same = now === last;
			last = now;
			return same;
		})
		.toBe(true);
	return new Set(JSON.parse(last) as number[]).size;
}

/** The editor's photo tiles, in their order. */
export const tiles = (page: Page) => page.locator('#editor-section-images li[data-sortable-key]');

/** Gives a collection a picture of its own. */
export async function setCollectionPicture(caller: Caller, id: string) {
	const response = await caller.request.put(`/api/v1/collections/${id}/picture`, {
		multipart: { file: { name: 'p.png', mimeType: 'image/png', buffer: tinyPng() } }
	});
	expect(response.ok(), await response.text()).toBeTruthy();
}

declare global {
	interface Window {
		until<T>(look: () => T, what: string): Promise<NonNullable<T>>;
	}
}

/**
 * Gives every page opened from here on `until(look, what)`: resolves with the
 * first truthy `look()`, fails after 10 s naming `what` never came. It looks
 * at every change of the document as well as in every frame, so a state a busy
 * machine paints no frame of is still seen.
 */
export async function installUntil(page: Page) {
	await page.addInitScript(() => {
		window.until = (look, what) =>
			new Promise((resolve, reject) => {
				const start = performance.now();
				let done = false;
				const settle = (end: () => void) => {
					done = true;
					changes.disconnect();
					end();
				};
				const check = () => {
					if (done) return;
					const found = look();
					if (found) settle(() => resolve(found));
					else if (performance.now() - start > 10_000)
						settle(() => reject(new Error(`Never seen within 10 s: ${what}`)));
				};
				const changes = new MutationObserver(check);
				changes.observe(document, { attributes: true, childList: true, subtree: true });
				const frame = () => {
					check();
					if (!done) requestAnimationFrame(frame);
				};
				frame();
			});
	});
}

/**
 * The API requests the page sends from here on, each as
 * "GET /shopping-lists/:id": what a tap or a page costs, in counts. A stream
 * carries no answer and stays out, unless `streams` asks for them too.
 */
export function apiRequests(page: Page, { streams = false } = {}): string[] {
	const sent: string[] = [];
	page.on('request', (r) => {
		const path = new URL(r.url()).pathname;
		if (!path.startsWith('/api/v1/') || (!streams && path.endsWith('/events'))) return;
		sent.push(`${r.method()} ${path.slice(7).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')}`);
	});
	return sent;
}
