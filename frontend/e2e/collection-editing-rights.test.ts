import type { Page } from '@playwright/test';
import type { Collection } from '../src/lib/api/collections';
import type { Settings } from '../src/lib/api/settings';
import {
	type Caller,
	createCollection,
	createUser,
	expect,
	expectNoToast,
	holdToasts,
	liveToasts,
	patchSettings,
	signInAs,
	test
} from './helpers';

// The collections' lock is instance-wide and this file owns it, so only the
// desktop project runs it, one test after the other (see
// conventions/instance-wide-settings).
test.describe.configure({ mode: 'serial' });

test.describe('the collections’ lock', { tag: '@desktop-only' }, () => {
	// Each test starts from an open instance and opens it again whatever happened.
	const lockByDefault = (owner: Caller, on: boolean) =>
		patchSettings(owner, { collectionsLockedByDefault: on });
	test.beforeEach(async ({ page, owner }) => {
		await holdToasts(page);
		await lockByDefault(owner, false);
	});
	test.afterEach(({ owner }) => lockByDefault(owner, false));

	const lockOf = (page: Page) =>
		page.getByRole('switch', { name: 'Only creators and admins edit collections' });

	test.describe('the owner', () => {
		test.use({ account: 'owner' });

		test('locks collections by default, after a try that failed', async ({ page }) => {
			await page.goto('/settings/users');
			await expect(
				page.getByRole('heading', { name: 'Editing rights', exact: true })
			).toBeVisible();
			const lock = lockOf(page);
			const recipes = page.getByRole('switch', { name: 'Only authors and admins edit recipes' });
			await expect(lock).not.toBeChecked();
			// The recipes' lock belongs to editing-rights.test.ts, which may flip it
			// meanwhile; only that this click leaves it where the page has it counts.
			const recipesBefore = await recipes.getAttribute('aria-checked');
			// A failed try leaves no error beside the next one's success.
			await page.route('**/api/v1/settings', (route) =>
				route.request().method() === 'PATCH' ? route.abort() : route.fallback()
			);
			await lock.click();
			await expect(liveToasts(page, 'The setting could not be saved.')).toContainText(
				'Check your connection'
			);
			await expect(lock).not.toBeChecked();
			await page.unroute('**/api/v1/settings');
			await lock.click();
			await expect(
				page.getByText('Collections are now locked to their creators', { exact: true })
			).toBeVisible();
			await expectNoToast(page, 'The setting could not be saved.');
			await expect(lock).toBeChecked();
			await expect(recipes).toHaveAttribute('aria-checked', recipesBefore ?? '');
			const after = (await (await page.request.get('/api/v1/settings')).json()) as Settings;
			expect(after.collectionsLockedByDefault).toBe(true);
		});

		test('one toast speaks for a switch flipped back and forth', async ({ page, owner }) => {
			await lockByDefault(owner, true);
			await page.goto('/settings/users');
			const lock = lockOf(page);
			await expect(lock).toBeChecked();
			await lock.click();
			await expect(liveToasts(page, 'Everyone may edit collections again')).toBeVisible();
			await lock.click();
			await expect(liveToasts(page, 'Collections are now locked to their creators')).toBeVisible();
			await expectNoToast(page, 'Everyone may edit collections again');
			await lock.click();
			await expect(liveToasts(page, 'Everyone may edit collections again')).toBeVisible();
			await expectNoToast(page, 'Collections are now locked to their creators');
		});
	});

	test.describe('another admin', () => {
		test.use({ account: 'admin' });

		test('reads the locks as sentences and can flip neither', async ({ page, owner }) => {
			await lockByDefault(owner, true);
			await page.goto('/settings/users');
			await expect(
				page.getByRole('heading', { name: 'Editing rights', exact: true })
			).toBeVisible();
			await expect(
				page.getByText(
					/^Right now only creators and admins edit collections left on Default\. Only .+ can change this\.$/
				)
			).toBeVisible();
			await expect(page.getByRole('switch')).toHaveCount(0);
		});
	});

	test('a collection left on Default is closed to another member', async ({ page, owner }) => {
		await lockByDefault(owner, true);
		const own = await createCollection(page, { title: 'Closed', editPolicy: 'default' });
		await signInAs(page, (await createUser(owner)).username);
		const read = (await (
			await page.request.get(`/api/v1/collections/${own.id}`)
		).json()) as Collection;
		expect(read.canEdit).toBe(false);
	});
});
