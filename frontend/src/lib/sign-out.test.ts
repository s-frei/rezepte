import { beforeEach, expect, it, vi } from 'vitest';

const calls: string[] = [];
const done = (name: string) => () => void calls.push(name);
vi.mock('svelte', () => ({ onDestroy: vi.fn(), onMount: vi.fn() }));
const goto = vi.fn<(...args: unknown[]) => Promise<void>>(async () => done('goto')());
vi.mock('$app/navigation', () => ({
	beforeNavigate: vi.fn(),
	goto: (...args: unknown[]) => goto(...args)
}));
vi.mock('svelte-sonner', () => ({ toast: Object.assign(() => 1, { dismiss: vi.fn() }) }));
vi.mock('#lib/paths.js', () => ({ resolvePath: (path: string) => path }));
const logout = vi.fn(async () => done('logout')());
vi.mock('#lib/api/auth.js', () => ({ logout: () => logout() }));
vi.mock('#lib/device-accounts.js', () => ({ signedOutTarget: async () => '/login' }));
vi.mock('#lib/push.svelte.js', () => ({ disablePush: async () => {} }));
vi.mock('#lib/session-broadcast.js', () => ({ announceSession: vi.fn() }));
vi.mock('#lib/recipe/checked.svelte.js', () => ({ clearAll: vi.fn() }));
vi.mock('#lib/recipe/cook-session.svelte.js', () => ({ cookSession: { clearAll: vi.fn() } }));
vi.mock('#lib/recipe/timers.svelte.js', () => ({ timers: { clear: vi.fn() } }));
vi.mock('#lib/scan/jobs.svelte.js', () => ({ scanJobs: { clear: vi.fn() } }));

const { toast } = await import('svelte-sonner');
const { heldDeletes } = await import('#lib/ui/undo.js');
const { ApiError, redirectSignedOut } = await import('#lib/api/client.js');
const { session } = await import('#lib/auth.svelte.js');
const { announceSession } = await import('#lib/session-broadcast.js');
const { signOut } = await import('./sign-out');

beforeEach(() => {
	calls.length = 0;
	goto.mockClear();
});

it('closes every toast and sends the deletes they held before the session ends', async () => {
	heldDeletes<Promise<void>>().hold('photo', 'Photo removed', {
		commit: async () => {
			await new Promise((answered) => setTimeout(answered, 5));
			done('delete')();
		},
		undo: vi.fn()
	});
	await signOut();
	expect(toast.dismiss).toHaveBeenCalledWith();
	expect(calls).toEqual(['delete', 'logout', 'goto']);
});

it('signs out although a held delete fails', async () => {
	heldDeletes<Promise<void>>().hold('photo', 'Photo removed', {
		commit: () => Promise.reject(new Error('offline')),
		undo: vi.fn()
	});
	await signOut();
	expect(calls).toEqual(['logout', 'goto']);
});

it('calls the session gone only when the service ended it or no longer knows it', async () => {
	await signOut();
	expect(session.takeGone()).toBe(true);
	logout.mockRejectedValueOnce(new ApiError(401, {}));
	await signOut();
	expect(session.takeGone()).toBe(true);
	// The cookie may still be good: the login page has to ask.
	for (const error of [new TypeError('Failed to fetch'), new ApiError(500, {})]) {
		logout.mockRejectedValueOnce(error);
		await signOut();
		expect(session.takeGone()).toBe(false);
	}
});

it('navigates once although a read sent before it is refused meanwhile', async () => {
	vi.stubGlobal('window', { location: { pathname: '/', search: '' } });
	let refused: Promise<void> | undefined;
	// Told between the logout and the navigation: where the late 401 lands.
	vi.mocked(announceSession).mockImplementationOnce(() => void (refused = redirectSignedOut()));
	await signOut();
	await refused;
	expect(refused).toBeDefined();
	expect(calls).toEqual(['logout', 'goto']);
	// Once signed out, a session that ends later leaves the page again.
	await redirectSignedOut();
	expect(calls).toEqual(['logout', 'goto', 'goto']);
	vi.unstubAllGlobals();
});

it('keeps the name of who leaves although a read is refused before the logout answers', async () => {
	vi.stubGlobal('window', { location: { pathname: '/', search: '' } });
	session.user = { displayName: 'Mila', color: 'sage' } as typeof session.user;
	let refused: Promise<void> | undefined;
	logout.mockImplementationOnce(async () => {
		// An answer lands later than the call that waits for it.
		await Promise.resolve();
		refused = redirectSignedOut();
	});
	await signOut();
	await refused;
	expect(refused).toBeDefined();
	expect(goto.mock.calls).toEqual([
		['/login', { state: { signedOut: { displayName: 'Mila', color: 'sage' } } }]
	]);
	vi.unstubAllGlobals();
});
