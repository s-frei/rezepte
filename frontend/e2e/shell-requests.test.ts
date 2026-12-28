import type { Page } from '@playwright/test';
import {
	apiRequests,
	createRecipe,
	expect,
	frames,
	loadFixture,
	test,
	uniqueToken,
	visit
} from './helpers';

// What the shell sends by itself, in counts: the invitation dot reads the
// lists and the plans, and the scans stream carries the member's AI jobs.
// Neither asks again for what a page or the stream just brought.

const LISTS = 'GET /shopping-lists';
const PLANS = 'GET /meal-plans';
const STREAM = 'GET /recipe-drafts/scans/events';
const SCANS = 'GET /recipe-drafts/scans';
const dot = (sent: string[]) => sent.filter((request) => request === LISTS || request === PLANS);

/** The tab goes to the background, or comes back, as the browser tells the page. */
const show = (page: Page, shown: boolean) =>
	page.evaluate((shown) => {
		Object.defineProperty(document, 'hidden', { configurable: true, get: () => !shown });
		Object.defineProperty(document, 'visibilityState', {
			configurable: true,
			get: () => (shown ? 'visible' : 'hidden')
		});
		document.dispatchEvent(new Event('visibilitychange'));
		window.dispatchEvent(new Event(shown ? 'focus' : 'blur'));
	}, shown);

test('an overview and the dot share one read of its lists or plans', async ({ page }) => {
	const sent = apiRequests(page);
	await page.goto('/lists');
	await expect.poll(() => sent).toContain(PLANS);
	await frames(page);
	expect(dot(sent)).toEqual([LISTS, PLANS]);

	// The plans overview reads its week, invitations included: the dot asks for the lists alone.
	sent.length = 0;
	await page.goto('/plans');
	await expect.poll(() => sent).toContain(LISTS);
	await expect.poll(() => sent).toContain('GET /meal-plans/week');
	await frames(page);
	expect(dot(sent)).toEqual([LISTS]);
	expect(sent.filter((request) => request === 'GET /meal-plans/week')).toHaveLength(1);
});

test('a return to the tab asks once for the dot, the stream and the scans', async ({ page }) => {
	const sent = apiRequests(page, { streams: true });
	await page.goto('/');
	await expect.poll(() => dot(sent)).toHaveLength(2);
	await expect.poll(() => sent).toContain(STREAM);
	await frames(page);

	sent.length = 0;
	await show(page, false);
	await frames(page);
	expect(sent).toEqual([]);
	await show(page, true);
	const all = [PLANS, STREAM, SCANS, LISTS].sort();
	await expect.poll(() => sent.toSorted()).toEqual(all);
	await frames(page);
	expect(sent).toHaveLength(all.length);
});

test('a return to the tab brings a new invitation, an earlier read still out', async ({ page }) => {
	let reads = 0;
	await page.route('**/api/v1/meal-plans', async (route) => {
		// The first read hangs.
		if (++reads > 1) await route.fulfill({ json: { plans: [], invitations: [{}] } });
	});
	await page.goto('/');
	await expect.poll(() => reads).toBe(1);
	const dropped = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/api/v1/meal-plans'));
	await show(page, false);
	// A hidden tab keeps no connection busy.
	await dropped;
	await show(page, true);
	const place = page.getByRole('navigation').getByRole('link', { name: /1 invitation/ });
	await expect(place).toBeVisible();
});

// The browser's few connections per host are shared by its tabs: over
// HTTP/1.1 six hidden ones holding a stream would leave none for the seventh.
test('a tab closes the scans stream the moment it hides', async ({ page }) => {
	await page.addInitScript(() => {
		const open = new Set<string>();
		const Real = EventSource;
		Object.assign(window, { openStreams: open });
		window.EventSource = class extends Real {
			constructor(url: string | URL, init?: EventSourceInit) {
				super(url, init);
				open.add(this.url);
			}
			close() {
				open.delete(this.url);
				super.close();
			}
		};
	});
	const streams = () =>
		page.evaluate(() => (window as unknown as { openStreams: Set<string> }).openStreams.size);
	await visit(page, '/');
	await expect.poll(streams).toBe(1);
	await show(page, false);
	await frames(page);
	expect(await streams()).toBe(0);
	await show(page, true);
	await expect.poll(streams).toBe(1);
});

test('leaving cook mode reads the dot once', async ({ page }) => {
	const recipe = await createRecipe(page, {
		...loadFixture(0),
		title: `Shell ${uniqueToken()}`
	});
	const sent = apiRequests(page);
	await page.goto(`/recipes/${recipe.slug}`);
	await expect.poll(() => dot(sent)).toHaveLength(2);
	await page
		.getByRole('link', { name: /^(Start cook|Cook) mode$/ })
		.filter({ visible: true })
		.first()
		.click();
	await expect(page).toHaveURL(/\/cook\?step=1$/);
	sent.length = 0;
	await page.goBack();
	await expect(page.getByRole('heading', { level: 1, name: recipe.title })).toBeVisible();
	await expect.poll(() => dot(sent).length).toBeGreaterThanOrEqual(2);
	await frames(page);
	expect(dot(sent).toSorted()).toEqual([PLANS, LISTS]);
});
