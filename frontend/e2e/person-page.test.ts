import type { Locator, Page, Request, Response } from '@playwright/test';
import {
	createUser,
	daysAgo,
	devPassword,
	expect,
	openDialog,
	type Refusal,
	test,
	uniqueToken
} from './helpers';

// Every test makes the person it opens. It runs as an admin of its own where
// any admin may do it, and as the owner where only they may: another person's
// role, name and color. Pages are opened by URL or from the people list; both
// lead to the same page.

/** The person page's card, named after the person. */
function card(page: Page, displayName: string): Locator {
	return page.getByRole('region', { name: displayName, exact: true });
}

/**
 * Answers `GET /users` with `lastActiveAt` set for one account, as the
 * service records it on a sign-in or a session's daily renewal.
 */
async function stubLastActive(page: Page, username: string, at: string | null): Promise<void> {
	await page.route('**/api/v1/users', async (route) => {
		if (route.request().method() !== 'GET') return route.fallback();
		const response = await route.fetch();
		const body = (await response.json()) as { items: { username: string }[] };
		for (const item of body.items) {
			if (item.username === username) Object.assign(item, { lastActiveAt: at });
		}
		await route.fulfill({ response, json: body });
	});
}

/** Matches a PATCH of the account `id`, its request or its response. */
const isPatchOf = (id: string) => (r: Request | Response) => {
	const request = 'request' in r ? r.request() : r;
	return request.method() === 'PATCH' && request.url().endsWith(`/api/v1/users/${id}`);
};

/**
 * Holds the service's answer to the first PATCH of `id`'s account until the
 * test calls the returned release, so a newer save can land before it.
 */
async function holdFirstPatch(page: Page, id: string): Promise<() => void> {
	let release!: () => void;
	const held = new Promise<void>((done) => (release = done));
	let first = true;
	await page.route(`**/api/v1/users/${id}`, async (route) => {
		if (route.request().method() !== 'PATCH' || !first) return route.fallback();
		first = false;
		const response = await route.fetch();
		await held;
		await route.fulfill({ response }).catch(() => {});
	});
	return release;
}

/**
 * Counts the answers about the account `id` the page has read, for a check
 * that a late one changed nothing: what the app does with an answer follows
 * the read in the same task, so it is over once the count is seen. Call it
 * before the page opens.
 */
async function countAnswers(page: Page, id: string) {
	await page.addInitScript((id) => {
		const w = window as unknown as { answersRead: number };
		w.answersRead = 0;
		const text = Response.prototype.text;
		Response.prototype.text = async function () {
			const body = await text.call(this);
			if (this.url.endsWith(`/api/v1/users/${id}`)) queueMicrotask(() => w.answersRead++);
			return body;
		};
	}, id);
	return (count: number) =>
		expect
			.poll(() => page.evaluate(() => (window as unknown as { answersRead: number }).answersRead))
			.toBe(count);
}

const START = '2026-03-02T08:00:00Z';
/**
 * Stops the page's clock, installed at `START` before the page opened, an hour
 * on, where no test can have been yet: a color then waits out its 400 ms and a
 * toast its eight seconds only when the test runs them.
 */
const stopClock = (page: Page) => page.clock.pauseAt('2026-03-02T09:00:00Z');
const DEBOUNCE = 400;

test.describe('as the owner', () => {
	test.use({ account: 'owner' });

	test(
		'the owner opens a member from the list and goes back the same way',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const username = `pl${uniqueToken()}`;
			await createUser(owner, { username });
			await page.goto('/settings/users');

			// The whole card is the way on.
			const row = page
				.getByRole('listitem')
				.filter({ has: page.getByText(username, { exact: true }) });
			await row.getByRole('link').click();
			await expect(page).toHaveURL(`/settings/users/${username}`);
			await expect(card(page, username)).toBeVisible();
			// The settings nav stays on People, and the trail names the person.
			const trail = page.getByRole('navigation', { name: 'Path' });
			await expect(trail).toContainText(username);
			await trail.getByRole('link', { name: 'People' }).click();
			await expect(page).toHaveURL('/settings/users');

			await page.goBack();
			await expect(page).toHaveURL(`/settings/users/${username}`);
			await page.goBack();
			await expect(page).toHaveURL('/settings/users');
		}
	);

	test(
		'the owner recolors a member on their page and undoes it',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const username = `pc${uniqueToken()}`;
			await createUser(owner, { username, color: 'rose' });
			await page.clock.install({ time: START });
			await page.goto(`/settings/users/${username}`);

			const head = card(page, username);
			await expect(head.getByRole('radio', { name: 'Rose' })).toBeChecked();
			await stopClock(page);
			await head.getByRole('radio', { name: 'Teal' }).click();
			await expect(head.getByRole('radio', { name: 'Teal' })).toBeChecked();
			await page.clock.runFor(DEBOUNCE);
			await expect(page.getByText(`${username} now wears Teal`)).toBeVisible();
			await page.getByRole('button', { name: 'Undo', exact: true }).click();
			await expect(page.getByText(`${username} now wears Rose`)).toBeVisible();
			await expect(head.getByRole('radio', { name: 'Rose' })).toBeChecked();
			await page.reload();
			await expect(card(page, username).getByRole('radio', { name: 'Rose' })).toBeChecked();
		}
	);

	test(
		'a keyboard run across the colors saves once and undoes to the start',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const username = `pk${uniqueToken()}`;
			const user = await createUser(owner, { username, color: 'rose' });
			await page.clock.install({ time: START });
			await page.goto(`/settings/users/${username}`);

			let patches = 0;
			page.on('request', (r) => {
				if (r.method() === 'PATCH' && r.url().endsWith(`/api/v1/users/${user.id}`)) patches++;
			});
			const head = card(page, username);
			await head.getByRole('radio', { name: 'Rose' }).focus();
			await expect(head.getByRole('radio', { name: 'Rose' })).toBeFocused();
			// Rose, then Plum, Sage, Olive: one save for where the run lands.
			await stopClock(page);
			for (const color of ['Plum', 'Sage', 'Olive']) {
				await page.keyboard.press('ArrowRight');
				await expect(head.getByRole('radio', { name: color })).toBeChecked();
			}
			await page.clock.runFor(DEBOUNCE);
			await expect(page.getByText(`${username} now wears Olive`)).toBeVisible();
			await expect(page.getByText(/^\S+ now wears (Plum|Sage)/)).toHaveCount(0);
			expect(patches).toBe(1);

			await page.getByRole('button', { name: 'Undo', exact: true }).click();
			await expect(page.getByText(`${username} now wears Rose`)).toBeVisible();
			await page.reload();
			await expect(card(page, username).getByRole('radio', { name: 'Rose' })).toBeChecked();
		}
	);

	test(
		'a color answer overtaken by a newer pick is dropped',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const username = `po${uniqueToken()}`;
			const user = await createUser(owner, { username, color: 'rose' });
			const answersRead = await countAnswers(page, user.id);
			await page.clock.install({ time: START });
			await page.goto(`/settings/users/${username}`);

			// The first save reaches the service but answers after the second one.
			const release = await holdFirstPatch(page, user.id);
			const head = card(page, username);
			await expect(head.getByRole('radio', { name: 'Rose' })).toBeChecked();
			await stopClock(page);
			const firstSent = page.waitForRequest(isPatchOf(user.id));
			await head.getByRole('radio', { name: 'Teal' }).click();
			await page.clock.runFor(DEBOUNCE);
			await firstSent;
			await head.getByRole('radio', { name: 'Sage' }).click();
			await page.clock.runFor(DEBOUNCE);
			await expect(page.getByText(`${username} now wears Sage`)).toBeVisible();
			release();
			await answersRead(2);
			await expect(head.getByRole('radio', { name: 'Sage' })).toBeChecked();
			await expect(page.getByText(`${username} now wears Teal`)).toHaveCount(0);
		}
	);

	test('a refused rename says why', { tag: '@desktop-only' }, async ({ page, owner }) => {
		const username = `prf${uniqueToken()}`;
		const user = await createUser(owner, { username });
		await page.goto(`/settings/users/${username}`);

		await page.route(`**/api/v1/users/${user.id}`, (route) =>
			route.request().method() === 'PATCH'
				? route.fulfill({
						status: 409,
						contentType: 'application/problem+json',
						body: JSON.stringify({
							title: 'Conflict',
							status: 409,
							errors: [{ location: '', code: 'owner_protected' }] satisfies Refusal[]
						})
					})
				: route.fallback()
		);
		await card(page, username).getByRole('button', { name: 'Change name' }).click();
		await page.getByLabel('Display name', { exact: true }).fill(`Other ${username}`);
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.getByText('The owner cannot be changed.', { exact: true })).toBeVisible();
		await expect(page.getByText('Profile could not be saved.', { exact: true })).toHaveCount(0);
	});

	test(
		'a role answer overtaken by a newer pick is dropped',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const username = `prq${uniqueToken()}`;
			const user = await createUser(owner, { username });
			const answersRead = await countAnswers(page, user.id);
			await page.goto(`/settings/users/${username}`);
			const release = await holdFirstPatch(page, user.id);

			const head = card(page, username);
			const role = head.getByRole('button', { name: `${username}’s role` });
			await role.click();
			await page.getByRole('option', { name: 'Admin', exact: true }).click();
			await role.click();
			await page.getByRole('option', { name: 'Member', exact: true }).click();
			await expect(page.getByText(`${username} is now Member`)).toBeVisible();
			release();
			await answersRead(2);
			await expect(head.getByText(`Member, signs in as ${username}`)).toBeVisible();
			await expect(page.getByText(`${username} is now Admin`)).toHaveCount(0);
		}
	);
});

test.describe('as an admin', () => {
	test.use({ account: 'admin' });

	test(
		'a sharing answer overtaken by a newer flip is dropped',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const username = `prs${uniqueToken()}`;
			const user = await createUser(owner, { username });
			const answersRead = await countAnswers(page, user.id);
			await page.goto(`/settings/users/${username}`);
			const sharing = card(page, username).getByRole('switch', { name: 'May share publicly' });
			const before = user.canSharePublicly;
			await expect(sharing).toBeChecked({ checked: before });
			const release = await holdFirstPatch(page, user.id);

			// The first answer is held, so the first one the page sees is the second's.
			await sharing.click();
			await sharing.click();
			await answersRead(1);
			release();
			await answersRead(2);
			await expect(sharing).toBeChecked({ checked: before });
		}
	);

	// Mail on or off is answered, not set: mail settings belong to mail.test.ts.
	for (const mailEnabled of [false, true]) {
		test(
			`an admin issues and revokes a setup link from the person page, mail ${mailEnabled ? 'on' : 'off'}`,
			{ tag: '@desktop-only' },
			async ({ page, owner }) => {
				const username = `psl${uniqueToken()}`;
				await page.route('**/api/v1/settings', async (route) => {
					if (route.request().method() !== 'GET') return route.fallback();
					const response = await route.fetch();
					await route.fulfill({ response, json: { ...(await response.json()), mailEnabled } });
				});
				await createUser(owner, { username });
				await page.goto(`/settings/users/${username}`);

				const head = card(page, username);
				await expect(head.getByText('Signs in with a password')).toBeVisible();
				await head.getByRole('button', { name: 'Create link' }).click();
				// With mail on, a step asks first where the link goes.
				const dialog = page.getByRole('dialog', { name: `Setup link for ${username}` });
				if (mailEnabled) {
					await page.getByRole('radio', { name: 'Pass it on myself' }).click();
					await page.getByRole('button', { name: 'Show link', exact: true }).click();
					// The step has finished closing behind the result.
					await expect(page.getByRole('dialog')).toHaveCount(1);
				}
				await expect(dialog.getByRole('textbox')).toHaveValue(/\/welcome#/);
				await page.keyboard.press('Escape');
				// Both the step and the result share the name while they play out.
				await expect(page.getByRole('dialog')).toHaveCount(0);

				await expect(head.getByText(/Setup link open until/)).toBeVisible();
				// "Create link" became "Manage"; focus moved over with it.
				await expect(head.getByRole('button', { name: 'Manage the setup link' })).toBeFocused();
				await head.getByRole('button', { name: 'Manage the setup link' }).click();
				await expect(page.getByRole('menuitem', { name: 'Create a new link' })).toBeVisible();
				await page.getByRole('menuitem', { name: 'Revoke' }).click();
				await expect(page.getByText('Setup link revoked', { exact: true })).toBeVisible();
				await expect(head.getByText('Signs in with a password')).toBeVisible();
				// "Manage" left with the link; "Create link" in its place takes focus.
				await expect(
					head.getByRole('button', { name: `Create link for ${username}` })
				).toBeFocused();
			}
		);
	}

	test(
		'a reset gives an account without a password one on the person page',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			const username = `pnp${uniqueToken()}`;
			const created = await page.request.post('/api/v1/users', {
				data: { username, role: 'user' }
			});
			const { id } = (await created.json()) as { id: string };
			await page.request.delete(`/api/v1/users/${id}/setup-link`);
			await page.goto(`/settings/users/${username}`);

			const head = card(page, username);
			await expect(head.getByText('Not set up yet')).toBeVisible();
			const dialog = await openDialog(
				page,
				head.getByRole('button', { name: `Reset ${username}’s password` }),
				`Reset ${username}’s password`
			);
			await dialog.getByLabel('New password', { exact: true }).fill(devPassword(username));
			await dialog.getByLabel('Repeat the new password').fill(devPassword(username));
			await dialog.getByRole('button', { name: 'Reset', exact: true }).click();
			await expect(page.getByText('Password reset', { exact: true })).toBeVisible();
			await expect(head.getByText('Signs in with a password')).toBeVisible();
			// The reset row says what a reset does once there is a password.
			await expect(head.getByText(`Signs ${username} out everywhere`)).toBeVisible();
		}
	);

	test(
		'deleting from the person page returns to the list without the person',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const username = `pd${uniqueToken()}`;
			await createUser(owner, { username });
			await page.goto(`/settings/users/${username}`);

			await card(page, username)
				.getByRole('button', { name: 'Delete account', exact: true })
				.click();
			await page
				.getByRole('dialog', { name: 'Delete account?' })
				.getByRole('button', { name: 'Delete' })
				.click();
			await expect(page).toHaveURL('/settings/users');
			await expect(page.getByText(`${username} deleted`)).toBeVisible();
			await expect(page.getByRole('region', { name: 'People', exact: true })).not.toContainText(
				username
			);
		}
	);

	test(
		'typed person URLs redirect or say the person is unknown',
		{ tag: '@desktop-only' },
		async ({ page, me }) => {
			let people = 0;
			page.on('request', (r) => {
				if (r.url().endsWith('/api/v1/people')) people++;
			});
			await page.goto(`/settings/users/${me.username}`);
			await expect(page).toHaveURL('/settings');
			// The profile's own read; the person page left before asking. The
			// profile is up, so whatever either asks for on opening is on its way,
			// and leaving the page ends the count.
			await expect(page.getByRole('radio', { checked: true }).first()).toBeVisible();
			await expect.poll(() => people).toBe(1);
			await page.goto('about:blank');
			expect(people).toBe(1);
			await page.goto('/settings/users/admin');
			await expect(page).toHaveURL('/settings/users');
			await page.goto(`/settings/users/nobody${uniqueToken()}`);
			await expect(
				page.getByRole('heading', { name: 'No such account', exact: true })
			).toBeVisible();
			await page.getByRole('link', { name: 'Back to the people', exact: true }).click();
			await expect(page).toHaveURL('/settings/users');
		}
	);

	test(
		'the overview says what they have, when they joined and were last active',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const username = `pf${uniqueToken()}`;
			await createUser(owner, { username });
			const now = new Date();
			await page.clock.setFixedTime(now);
			await stubLastActive(page, username, daysAgo(3, now));
			await page.goto(`/settings/users/${username}`);

			// First of the groups, before the account's.
			const groups = card(page, username).getByRole('group');
			await expect(groups.first()).toHaveAccessibleName('Overview');
			await expect(groups.first()).toContainText('No recipes');
			await expect(groups.first()).toContainText('No shopping list');
			await expect(groups.first()).toContainText('No meal plan');
			await expect(groups.first()).toContainText(/Joined \w+ \d{4}/);
			await expect(groups.first()).toContainText('Active 3 days ago');
		}
	);

	test(
		'the people list shows an admin how long ago everyone was active',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const username = `pa${uniqueToken()}`;
			await createUser(owner, { username });
			const now = new Date();
			await page.clock.setFixedTime(now);
			await stubLastActive(page, username, daysAgo(45, now));
			await page.goto('/settings/users');

			const row = page
				.getByRole('listitem')
				.filter({ has: page.getByText(username, { exact: true }) });
			// Dormant: 30 days or more, counted in weeks below 60 days.
			await expect(row.getByText('Active 6 weeks ago')).toBeVisible();
			await expect(row.locator('[data-activity]')).toHaveAttribute('data-activity', 'dormant');

			await page.unrouteAll({ behavior: 'ignoreErrors' });
			await stubLastActive(page, username, null);
			await page.reload();
			const fresh = page
				.getByRole('listitem')
				.filter({ has: page.getByText(username, { exact: true }) });
			await expect(fresh.getByText('No activity recorded yet')).toBeVisible();
			await expect(fresh.locator('[data-activity]')).toHaveAttribute('data-activity', 'none');
		}
	);

	test(
		'people cards keep their content inside with 200% text on a 360px phone',
		{ tag: '@desktop-only' },
		async ({ page, me, owner }) => {
			const username = `pz${uniqueToken()}`;
			const displayName = 'Maximiliane Friederike Charlotte';
			await createUser(owner, { username, displayName });
			await page.setViewportSize({ width: 360, height: 780 });
			await page.goto('/settings/users');
			await page.addStyleTag({ content: doubleText });

			const tile = page.locator(`[data-person="${username}"]`);
			await expect(tile).toBeVisible();
			// The two cards of this test: other tests add and remove people on the
			// same list while this one measures.
			const own = page.locator(`[data-person="${username}"], [data-person="${me.username}"]`);
			await expect(own).toHaveCount(2);
			// The card's link is named by the person, not by the circle's initial first.
			await expect(tile).toHaveAccessibleName(new RegExp(`^${displayName}`));

			const report = await own.evaluateAll((cards) =>
				cards.flatMap((card) => {
					// The glyphs, through a Range: an element's box stays inside while
					// its text spills past the card. Text an element clips (an
					// ellipsis, a screen-reader label) ends at that element's box.
					const extent = (text: Node) => {
						for (let el = text.parentElement; el && el !== card; el = el.parentElement)
							if (getComputedStyle(el).overflowX !== 'visible') return el.getBoundingClientRect();
						const range = document.createRange();
						range.selectNodeContents(text);
						return range.getBoundingClientRect();
					};
					const box = card.getBoundingClientRect();
					const out: string[] = [];
					const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
					for (let text = walker.nextNode(); text; text = walker.nextNode()) {
						const r = extent(text);
						if (!r.width) continue;
						if (r.right > box.right + 0.5 || r.left < box.left - 0.5)
							out.push(`${card.getAttribute('data-person')}: "${text.textContent?.slice(0, 20)}"`);
					}
					// The name is never one letter per line: its column, an element's
					// box on purpose, has the card's width.
					const name = card.querySelector('.text-body.font-medium') as HTMLElement;
					if (name.getBoundingClientRect().width < box.width * 0.6)
						out.push(`${card.getAttribute('data-person')}: name squeezed`);
					return out;
				})
			);
			expect(report).toEqual([]);

			// In a narrow card the role pill always takes its own line, under the lists.
			const placement = await own.evaluateAll((cards) =>
				cards.map((card) => {
					const pill = card.querySelector('.rounded-pill.ml-auto')!;
					const lists = pill.parentElement!.firstElementChild!;
					return pill.getBoundingClientRect().top >= lists.getBoundingClientRect().bottom - 0.5;
				})
			);
			expect(placement).toEqual([true, true]);
			const box = (await tile.boundingBox())!;
			expect(box.x + box.width).toBeLessThanOrEqual(360);
		}
	);
});

// 200% text as a phone's text-size setting gives it: the type tokens are px,
// so they are doubled along with the root font.
const doubleText = `html { font-size: 200% !important }
:root { --text-body-lg: 34px !important; --text-body-sm: 28px !important; --text-body: 30px !important;
  --text-caption: 26px !important; --text-card-sm: 32px !important; --text-heading: 44px !important;
  --text-display-sm: 60px !important; --text-label: 22px !important; --text-micro: 24px !important }`;
