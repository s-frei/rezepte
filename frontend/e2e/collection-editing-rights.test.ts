import { expect, test } from '@playwright/test';
import type { Collection } from '../src/lib/api/collections';
import type { Settings } from '../src/lib/api/settings';
import {
	createCollection,
	createUser,
	expectNoToast,
	liveToasts,
	login,
	patchSettings,
	switchTo,
	uniqueToken
} from './helpers';

// The collections' lock is instance-wide and this file owns it, so only the
// desktop project runs its one test (see conventions/instance-wide-settings).
test(
	'the owner locks collections by default and another admin reads it as a sentence',
	{ tag: '@desktop-only' },
	async ({ page, browser }) => {
		try {
			const token = uniqueToken();
			const second = `boss${token}`.slice(0, 20);
			const anna = `anna${token}`.slice(0, 20);
			const ben = `ben${token}`.slice(0, 20);

			await login(page);
			await createUser(page, { username: second, role: 'admin' });
			await createUser(page, { username: anna, role: 'user' });
			await createUser(page, { username: ben, role: 'user' });
			await patchSettings(page, { collectionsLockedByDefault: false });

			await page.goto('/settings/users');
			await expect(page.getByRole('heading', { name: 'Editing rights' })).toBeVisible();
			const lock = page.getByRole('switch', { name: 'Only creators and admins edit collections' });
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
			await expect(page.getByText('Collections are now locked to their creators')).toBeVisible();
			await expectNoToast(page, 'The setting could not be saved.');
			await expect(lock).toBeChecked();
			await expect(recipes).toHaveAttribute('aria-checked', recipesBefore ?? '');
			// Flipped back and on again at once: one toast speaks for the switch.
			await lock.click();
			await expect(liveToasts(page, 'Everyone may edit collections again')).toBeVisible();
			await expectNoToast(page, 'Collections are now locked to their creators');
			await lock.click();
			await expect(liveToasts(page, 'Collections are now locked to their creators')).toBeVisible();
			await expectNoToast(page, 'Everyone may edit collections again');

			const after = (await (await page.request.get('/api/v1/settings')).json()) as Settings;
			expect(after.collectionsLockedByDefault).toBe(true);

			// Another admin reads both as sentences and can flip neither.
			await switchTo(page, second);
			await page.goto('/settings/users');
			await expect(page.getByRole('heading', { name: 'Editing rights' })).toBeVisible();
			await expect(
				page.getByText(
					/^Right now only creators and admins edit collections left on Default\. Only .+ can change this\.$/
				)
			).toBeVisible();
			await expect(page.getByRole('switch')).toHaveCount(0);

			// A member's collection left on Default is now closed to another member.
			await switchTo(page, anna);
			const own = await createCollection(page, { title: `Anna ${token}` });
			await switchTo(page, ben);
			const read = (await (
				await page.request.get(`/api/v1/collections/${own.id}`)
			).json()) as Collection;
			expect(read.canEdit).toBe(false);
		} finally {
			const admin = await browser.newPage();
			await login(admin);
			await patchSettings(admin, { collectionsLockedByDefault: false });
			await admin.close();
		}
	}
);
