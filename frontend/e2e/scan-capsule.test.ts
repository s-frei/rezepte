import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page, Route } from '@playwright/test';
import type { ScanJob } from '../src/lib/api/scan';
import {
	type Caller,
	createRecipe,
	createUser,
	expect,
	isPhone,
	loadFixture,
	signInAs,
	stopClock,
	test,
	tinyPng,
	visit
} from './helpers';
import {
	capsule,
	dialog,
	editorPhotos,
	expectEditor,
	flushed,
	gemma,
	openRecipe,
	qwen,
	scansFeed,
	stubAi,
	openToCapsule
} from './scan-helpers';

// The scan capsule: a member's background scan on every page. The scan
// endpoints are stubbed; the elapsed clock runs on a paused page clock.

const FIXTURES = join(import.meta.dirname, 'fixtures', 'scan');
const ANSWER = readFileSync(join(FIXTURES, 'answer.sse'), 'utf8');
const FAILED = 'event: error\ndata: {"reason":"no-recipe-in-text"}\n\n';
/** Portrait, then landscape: the editor's order tells them apart. */
const PHOTOS = [readFileSync(join(FIXTURES, 'page.jpg')), tinyPng([240, 236, 228], 300, 200)];
const NOW = new Date('2026-12-02T10:00:00Z').getTime();

function job(state: ScanJob['state'], over: Partial<ScanJob> = {}): ScanJob {
	return {
		id: `job-${state}`,
		state,
		title: state === 'failed' ? '' : 'Omas Apfelkuchen',
		startedAt: new Date(NOW - 221_000).toISOString(),
		finishedAt: state === 'running' ? null : new Date(NOW - 10_000).toISOString(),
		reason: state === 'failed' ? 'no-recipe-in-text' : null,
		photos: 2,
		mode: 'photo',
		model: gemma,
		regions: [null, null],
		...over
	};
}

/**
 * The member's jobs, each watch answered with `events` (or held), the
 * photos served in order; records the DELETEs and drops the job.
 */
async function stubJobs(
	page: Page,
	jobs: ScanJob[],
	events: string | 'hold' | ((id: string) => string | 'hold') = ANSWER
) {
	const feed = await scansFeed(page, () => {
		const own = jobs.some((j) => j.state === 'running') ? 'own' : 'free';
		return { room: { photo: own, text: own }, jobs };
	});
	const seen = {
		deletes: [] as string[],
		held: [] as Route[],
		starts: [] as string[],
		/** The service's push after the test changed `jobs`. */
		push: feed.push
	};
	await page.route(/\/api\/v1\/recipe-drafts\/scans(\/|$|\?)/, async (route) => {
		const request = route.request();
		const path = new URL(request.url()).pathname;
		const id = path.split('/scans/')[1]?.split('/')[0];
		if (request.method() === 'DELETE') {
			seen.deletes.push(id);
			jobs.splice(
				jobs.findIndex((j) => j.id === id),
				1
			);
			feed.push();
			return route.fulfill({ status: 204 });
		}
		if (path.endsWith('/seen')) return route.fulfill({ status: 204 });
		if (path.endsWith('/scans/events')) return feed.route(route);
		if (path.endsWith('/events')) {
			const answer = typeof events === 'function' ? events(id) : events;
			if (answer === 'hold') return void seen.held.push(route);
			return route.fulfill({ contentType: 'text/event-stream', body: answer });
		}
		if (request.method() === 'POST') {
			seen.starts.push(request.postDataBuffer()?.toString('latin1') ?? '');
			return route.fulfill({ status: 202, json: { id: 'job-new' } });
		}
		const photo = path.match(/\/photos\/(\d)$/);
		if (photo) {
			const n = Number(photo[1]);
			return route.fulfill({ contentType: n ? 'image/png' : 'image/jpeg', body: PHOTOS[n] });
		}
		return route.fulfill({ json: jobs });
	});
	return seen;
}

/** A page's lower half, as a region. */
const LOWER = { x: 0, y: 0.5, w: 1, h: 0.5 };

/** A text and an image model, so both modes are offered. */
const both = { text: qwen, image: gemma };

async function phone(page: Page) {
	if (isPhone(test.info())) {
		await page.setViewportSize({ width: 360, height: 780 });
	}
}

/** The job's two photos in the editor, in their order. */
async function expectJobEditor(page: Page) {
	await expectEditor(page, 'Omas Apfelkuchen', 2);
	const wide = (n: number) =>
		editorPhotos(page)
			.nth(n)
			.locator('img')
			.evaluate((img: HTMLImageElement) => img.naturalWidth > img.naturalHeight);
	await expect.poll(() => wide(0)).toBe(false);
	await expect.poll(() => wide(1)).toBe(true);
}

async function box(locator: Locator) {
	const b = await locator.boundingBox();
	expect(b).not.toBeNull();
	return b!;
}

test(
	'a running scan shows its clock on a recipe page',
	{ tag: '@webkit-phone' },
	async ({ page }) => {
		await phone(page);
		await stubAi(page, both);
		const recipe = await createRecipe(page, loadFixture(0));
		await stubJobs(page, [job('running')], 'hold');
		await page.clock.install({ time: NOW - 5_000 });
		await page.clock.pauseAt(NOW);
		const c = await openToCapsule(page, `/recipes/${recipe.slug}`);
		await expect(c).toHaveAttribute('data-scan-capsule', 'running');
		await expect(c.getByRole('button')).toContainText('3:41');
		await expect(c.getByRole('button')).toContainText('Omas Apfelkuchen');
		await expect(c.getByRole('button')).toContainText('being written');
		await page.clock.runFor(2000);
		await expect(c.getByRole('button')).toContainText('3:43');
	}
);

test(
	"a running scan shows on the overview, above the phone's nav",
	{ tag: '@webkit-phone' },
	async ({ page }) => {
		await phone(page);
		await stubAi(page, both);
		await stubJobs(page, [job('running')], 'hold');
		const c = await openToCapsule(page, '/');
		await expect(c).toHaveAttribute('data-scan-capsule', 'running');
		if (isPhone(test.info())) {
			// Above the phone's nav, not on it.
			const nav = page.getByRole('navigation').last();
			await expect
				.poll(async () => (await box(nav)).y - (await box(c)).y - (await box(c)).height)
				.toBeGreaterThanOrEqual(0);
		}
	}
);

test(
	'the capsule of a running scan leads back to it',
	{ tag: '@webkit-phone' },
	async ({ page }) => {
		await phone(page);
		await stubAi(page, both);
		const seen = await stubJobs(page, [job('running')], 'hold');
		const c = await openToCapsule(page, '/');
		await c.getByRole('button').click();
		const d = dialog(page);
		await expect(d).toBeVisible();
		// The job's watch is held by the stub: the poll ends when the route has it.
		await expect.poll(() => seen.held.length).toBe(1);
		await expect(d.getByRole('img', { name: 'Page 1' })).toBeVisible();
		// The job says its mode, so the chip names the model it went to.
		await expect(d.getByText('Gemma').first()).toBeVisible();
		await expect(c).toBeHidden();
	}
);

test(
	'a scan started on another device shows in the capsule and ends there, without a reload',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await stubAi(page, both);
		const jobs: ScanJob[] = [];
		const seen = await stubJobs(page, jobs, 'hold');
		await visit(page, '/');
		const c = capsule(page);
		await expect(c).toHaveCount(0);
		// The scans stream brings the other device's start, then its end.
		jobs.push(job('running'));
		seen.push();
		await expect(c).toHaveAttribute('data-scan-capsule', 'running');
		jobs[0] = job('done', { id: 'job-running' });
		seen.push();
		await expect(c).toHaveAttribute('data-scan-capsule', 'done');
	}
);

test('a long title stays inside the viewport, running and done', async ({ page }) => {
	await phone(page);
	await stubAi(page, both);
	const title =
		'Omas allerbester gedeckter Apfelkuchen mit Zimtstreuseln, Mandelblättchen und Vanillesoße vom Blech';
	const jobs = [job('running', { title })];
	const seen = await stubJobs(page, jobs, 'hold');
	const c = await openToCapsule(page, '/');
	// The chevron is the row's last thing: in view, nothing ran past the edge.
	const chevron = c.getByRole('button').locator('svg').last();
	await expect(c).toHaveAttribute('data-scan-capsule', 'running');
	await expect(chevron).toBeInViewport({ ratio: 1 });
	jobs[0] = job('done', { id: 'job-running', title });
	seen.push();
	await expect(c).toHaveAttribute('data-scan-capsule', 'done');
	await expect(c.getByText('View')).toBeInViewport({ ratio: 1 });
	await expect(chevron).toBeInViewport({ ratio: 1 });
});

test(
	'a done scan opens the editor with its photos and is discarded once',
	{ tag: ['@desktop-only', '@webkit-phone'] },
	async ({ page }) => {
		await phone(page);
		const seen = await stubJobs(page, [job('done')]);
		const c = await openToCapsule(page, '/');
		await expect(c).toHaveAttribute('data-scan-capsule', 'done');
		await expect(c.getByRole('button')).toContainText('Recipe written');
		await expect(c.getByRole('button')).toContainText('View');
		await c.getByRole('button').click();
		await openRecipe(page);
		await expectJobEditor(page);
		// Discarded by the editor, once it has the draft.
		await expect.poll(() => seen.deletes).toEqual(['job-done']);
		await expect(c).toBeHidden();
	}
);

/** "Open recipe" of a done scan, pressed over an editor with an unsaved recipe: it asks first. */
async function openOverUnsaved(page: Page) {
	await phone(page);
	const seen = await stubJobs(page, [job('done')]);
	await visit(page, '/recipes/new');
	const title = page.getByRole('textbox', { name: 'Title', exact: true });
	await title.fill('My own recipe');
	// A phone hides the capsule while a field has the keyboard.
	await title.blur();
	await capsule(page).getByRole('button').click();
	await openRecipe(page);
	const guard = page.getByRole('dialog', { name: 'Discard changes?' });
	return { seen, title, guard };
}

test('an editor that keeps its unsaved recipe leaves the done scan in the capsule', async ({
	page
}) => {
	const { seen, title, guard } = await openOverUnsaved(page);
	// Kept, the editor is as it was and the scan is neither taken nor lost.
	await guard.getByRole('button', { name: 'Cancel' }).click();
	await expect(guard).toHaveCount(0);
	await expect(title).toHaveValue('My own recipe');
	await expect(capsule(page)).toHaveAttribute('data-scan-capsule', 'done');
	await flushed(page);
	expect(seen.deletes).toEqual([]);
	// It opens again.
	await capsule(page).getByRole('button').click();
	await openRecipe(page);
	await expect(guard).toBeVisible();
});

test('an editor whose unsaved recipe is discarded takes the done scan', async ({ page }) => {
	const { seen, guard } = await openOverUnsaved(page);
	await guard.getByRole('button', { name: 'Discard' }).click();
	await expectJobEditor(page);
	await expect.poll(() => seen.deletes).toEqual(['job-done']);
	await expect(capsule(page)).toBeHidden();
});

test(
	'a done scan opens though the AI models could not be read',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.route('**/api/v1/settings', (route) => route.abort());
		await stubJobs(page, [job('done')]);
		await visit(page, '/');
		await capsule(page).getByRole('button').click();
		await openRecipe(page);
		await expectJobEditor(page);
	}
);

/** The failed job's pages are tiles on the photo side again, the job discarded once. */
async function expectTiles(page: Page, seen: { deletes: string[] }) {
	const d = dialog(page);
	const tiles = d.getByRole('img', { name: /^Page \d$/ });
	// From a push link the page has only just started.
	await tiles.first().waitFor();
	await expect(tiles).toHaveCount(2);
	await expect.poll(() => seen.deletes).toEqual(['job-failed']);
	await expect(d.getByRole('radio', { name: /The photo/ })).toBeChecked();
}

test("a resumed scan keeps its pages' regions", { tag: '@desktop-only' }, async ({ page }) => {
	await stubAi(page, both);
	const running = await stubJobs(page, [job('running', { regions: [LOWER, null] })], 'hold');
	await visit(page, '/');
	await capsule(page).getByRole('button').click();
	const d = dialog(page);
	await expect.poll(() => running.held.length).toBe(1);
	// The stage shows the whole first page with its region.
	await expect(d.locator('[data-region-veil]').first()).toBeAttached();
});

test(
	"a failed scan keeps its pages' regions for the next try",
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await stubAi(page, both);
		const d = dialog(page);
		const seen = await stubJobs(page, [job('failed', { regions: [LOWER, null] })], (id) =>
			id === 'job-new' ? 'hold' : FAILED
		);
		await visit(page, '/import?scan=job-failed');
		await d.getByRole('img', { name: 'Page 1, only an area' }).waitFor();
		await expect(d.getByRole('img', { name: 'Page 2', exact: true })).toBeVisible();
		await d.getByRole('button', { name: 'Scan', exact: true }).click();
		await expect.poll(() => seen.starts.length).toBe(1);
		expect(seen.starts[0].match(/name="region"\r\n\r\n[^\r]+/g)).toEqual([
			'name="region"\r\n\r\n0,0.5,1,0.5',
			'name="region"\r\n\r\n0,0,1,1'
		]);
	}
);

test(
	'a failed run of own text is never called a scan and gives the text back',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await stubAi(page, both);
		const text = 'Omas Apfelkuchen\n200 g Butter';
		const seen = await stubJobs(page, [job('failed', { photos: 0, mode: 'text', text })], FAILED);
		const c = await openToCapsule(page, '/');
		await expect(c.getByRole('button')).toContainText('Recipe not written');
		await expect(c.getByRole('button')).toContainText('Your text');
		await expect(c.getByRole('button')).not.toContainText(/scan|photo/i);
		await c.getByRole('button').click();
		await expect(page.getByLabel('Link or recipe text', { exact: true })).toHaveValue(text);
		await expect(dialog(page).getByRole('alert')).toContainText('Your text is back in the field');
		await expect.poll(() => seen.deletes).toEqual(['job-failed']);
	}
);

test(
	"the push's link opens a done scan as the capsule does",
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const seen = await stubJobs(page, [job('done')]);
		await visit(page, '/import?scan=job-done');
		await openRecipe(page);
		await expectJobEditor(page);
		await expect.poll(() => seen.deletes).toEqual(['job-done']);
	}
);

test(
	"the push's link gives a failed scan's pages back",
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await stubAi(page, both);
		const failed = await stubJobs(page, [job('failed')], FAILED);
		await visit(page, '/import?scan=job-failed');
		await expectTiles(page, failed);
		await expect(page).toHaveURL('/');
	}
);

test(
	"the push's link to a scan that is gone says so",
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await stubJobs(page, []);
		await visit(page, '/import?scan=job-gone');
		await page.getByText(/^This scan is no longer here/).waitFor();
	}
);

test(
	"the push's link without an answer never says the scan is gone",
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await stubJobs(page, [job('done')]);
		await page.route(/\/api\/v1\/recipe-drafts\/scans$/, (route) => route.abort());
		await visit(page, '/import?scan=job-done');
		await page.getByText('The import did not work. Please try again.', { exact: true }).waitFor();
	}
);

test(
	'a cook timer and the capsule share the bottom; the page and toasts clear both',
	{ tag: '@webkit-phone' },
	async ({ page }) => {
		await phone(page);
		const recipe = await createRecipe(page, loadFixture(0));
		await page.addInitScript(
			({ recipe, ends }) =>
				localStorage.setItem(
					'rezepte-timers',
					JSON.stringify([
						{
							id: `${recipe.id}:0:10 minutes`,
							recipeId: recipe.id,
							slug: recipe.slug,
							recipeTitle: recipe.title,
							step: 0,
							phrase: '10 minutes',
							seconds: 600,
							state: 'running',
							endsAt: ends,
							remainingMs: null
						}
					])
				),
			{
				recipe: { id: recipe.id, slug: recipe.slug, title: recipe.title },
				ends: Date.now() + 600_000
			}
		);
		await stubJobs(page, [job('running')], 'hold');
		// Paused, so the 4 s toast stands however long the measuring takes.
		await page.clock.install();
		await stopClock(page);
		// The toast of a scan that is gone, over both.
		const c = await openToCapsule(page, '/import?scan=job-gone');
		const timer = page.locator('[data-timer-indicator]');
		await expect(c).toBeVisible();
		await expect(timer).toBeVisible();
		const toast = page.getByText(/^This scan is no longer here/);
		await expect(toast).toBeVisible();
		// Both fly in: measured once they stand.
		const bottom = async (l: Locator) => (await box(l)).y + (await box(l)).height;
		await expect
			.poll(async () => (await box(timer)).y - (await bottom(c)))
			.toBeGreaterThanOrEqual(8);
		await expect
			.poll(async () => (await box(c)).y - (await bottom(toast)))
			.toBeGreaterThanOrEqual(0);
		const cb = await box(c);

		// The page's end scrolls clear of both.
		await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
		const main = page.getByRole('main');
		const pad = await main.evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom));
		const viewport = page.viewportSize()!;
		expect(pad).toBeGreaterThanOrEqual(viewport.height - cb.y - 8);
	}
);

test('reduced motion keeps the glow still', { tag: '@desktop-only' }, async ({ page }) => {
	await stubJobs(page, [job('running')], 'hold');
	await visit(page, '/');
	const glow = capsule(page).locator('.ai-glow').first();
	await expect(glow).toBeVisible();
	const turning = () => glow.evaluate((el) => getComputedStyle(el, '::before').animationName);
	expect(await turning()).toBe('none');
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	await expect.poll(turning).not.toBe('none');
});

/** A German account with a recipe, its refine jobs in the capsule, and the
 * editor URLs reached: the editor reads ?refine once and lets go of it, so
 * each is caught on the way. */
async function refining(
	page: Page,
	owner: Caller,
	state: ScanJob['state'],
	over: Partial<ScanJob> = {}
) {
	const { username } = await createUser(owner, { locale: 'de' });
	await signInAs(page, username);
	const recipe = await createRecipe(page, loadFixture(0));
	const seen = await stubJobs(
		page,
		[
			job(state, {
				id: `refine-${state}`,
				title: 'Rouladen',
				photos: 0,
				mode: 'text',
				regions: [],
				refine: { recipeId: recipe.id, note: 'Sechs Rouladen.' },
				...over
			})
		],
		'hold'
	);
	const visited: string[] = [];
	page.on('framenavigated', (frame) => {
		if (frame !== page.mainFrame()) return;
		const url = new URL(frame.url());
		visited.push(url.pathname + url.search);
	});
	/** The editor at `path` was opened, and took nothing from the service. */
	const reached = async (path: string) => {
		// From a push link the page has only just started.
		await page.waitForURL((url) => path.startsWith(url.pathname));
		await expect.poll(() => visited).toContain(path);
		await flushed(page);
		expect(seen.deletes).toEqual([]);
	};
	return { edit: `/recipes/${recipe.slug}/edit`, reached, said: capsule(page).getByRole('button') };
}

test('a running refine names its recipe', { tag: '@desktop-only' }, async ({ page, owner }) => {
	const { said } = await refining(page, owner, 'running');
	await openToCapsule(page, '/');
	await expect(capsule(page)).toHaveAttribute('data-scan-capsule', 'running');
	await expect(said).toContainText('Rouladen');
	await expect(said).toContainText('wird ergänzt');
	// The same glow as a scan's.
	await expect(capsule(page).locator('.ai-glow').first()).toBeVisible();
});

test(
	'a done refine names its suggestions and leads to its editor',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const { edit, reached, said } = await refining(page, owner, 'done');
		await openToCapsule(page, '/');
		await expect(capsule(page)).toHaveAttribute('data-scan-capsule', 'done');
		await expect(said).toContainText('Vorschläge geschrieben');
		await expect(said).toContainText('Rouladen');
		await expect(said).toContainText('Ansehen');
		await said.click();
		await reached(`${edit}?refine=refine-done`);
	}
);

test(
	'a failed refine says why and leads to its editor, which gives the note back',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const { edit, reached, said } = await refining(page, owner, 'failed', { reason: 'timeout' });
		await openToCapsule(page, '/');
		await expect(said).toContainText('Ergänzen fehlgeschlagen');
		await expect(said).toContainText('KI hat zu lange gebraucht · Rouladen');
		await expect(said).not.toContainText(/Scan|Foto/);
		await said.click();
		await reached(`${edit}?refine=refine-failed`);
	}
);

test(
	"a new recipe's refine leads to a new editor",
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const { reached, said } = await refining(page, owner, 'running', {
			title: '',
			refine: { note: '' }
		});
		await openToCapsule(page, '/');
		await expect(said).toContainText('Neues Rezept');
		await said.click();
		await reached('/recipes/new?refine=refine-running');
	}
);

test(
	"the push's link reaches a refine's editor",
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const { edit, reached } = await refining(page, owner, 'done');
		await visit(page, '/import?scan=refine-done');
		await reached(`${edit}?refine=refine-done`);
	}
);

test(
	'a refine whose recipe is gone says so and is discarded',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const gone = job('done', {
			id: 'refine-gone',
			photos: 0,
			mode: 'text',
			regions: [],
			refine: { recipeId: 'no-such-recipe', note: '' }
		});
		const seen = await stubJobs(page, [gone]);
		await visit(page, '/');
		await capsule(page).getByRole('button').click();
		await expect(
			page.getByText('This recipe is gone, so its suggestions were discarded.', { exact: true })
		).toBeVisible();
		await expect.poll(() => seen.deletes).toEqual(['refine-gone']);
		await expect(page).toHaveURL('/');
		await expect(capsule(page)).toBeHidden();
	}
);

test("a failed scan's capsule gives its photos back as pages", async ({ page }) => {
	await phone(page);
	await stubAi(page, both);
	const seen = await stubJobs(page, [job('failed')], FAILED);
	const c = await openToCapsule(page, '/');
	await expect(c).toHaveAttribute('data-scan-capsule', 'failed');
	await expect(c.getByRole('button')).toContainText('Scan failed');
	await expect(c.getByRole('button')).toContainText('2 photos');
	await c.getByRole('button', { name: /Scan failed/ }).click();
	await expectTiles(page, seen);
	await expect(c).toBeHidden();
});

test(
	"a failed scan's pages are tried again in the other mode, and canceled they stay",
	{ tag: '@webkit-phone' },
	async ({ page }) => {
		await phone(page);
		await stubAi(page, both);
		// The new scan is held, to cancel it. From text to photo, which reads
		// nothing on the device: scan.test.ts reads pages for real.
		const seen = await stubJobs(page, [job('failed', { mode: 'text' })], (id) =>
			id === 'job-new' ? 'hold' : FAILED
		);
		await visit(page, '/import?scan=job-failed');
		await expectTiles(page, seen);
		const d = dialog(page);
		await d.getByRole('button', { name: 'Scan', exact: true }).click();
		await expect.poll(() => seen.held.length).toBe(1);
		expect(seen.starts[0]).toMatch(/name="mode"\s+photo/);
		expect(seen.starts[0].match(/name="photo"/g)).toHaveLength(2);
		// Canceled, it leaves the pages, not an empty picker.
		await d
			.locator('[data-scan-actions]')
			.getByRole('button', { name: /^Cancel$/ })
			.click();
		await expect(d.getByRole('img', { name: /^Page \d$/ })).toHaveCount(2);
		await expect.poll(() => seen.deletes).toEqual(['job-failed', 'job-new']);
	}
);
