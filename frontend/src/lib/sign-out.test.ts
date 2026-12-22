import { beforeEach, expect, it, vi } from 'vitest';

const calls: string[] = [];
const done = (name: string) => () => void calls.push(name);
vi.mock('svelte', () => ({ onDestroy: vi.fn(), onMount: vi.fn() }));
vi.mock('$app/navigation', () => ({ beforeNavigate: vi.fn(), goto: async () => done('goto')() }));
vi.mock('svelte-sonner', () => ({ toast: Object.assign(() => 1, { dismiss: vi.fn() }) }));
vi.mock('#lib/paths.js', () => ({ resolvePath: (path: string) => path }));
vi.mock('#lib/api/auth.js', () => ({ logout: async () => done('logout')() }));
vi.mock('#lib/auth.svelte.js', () => ({ session: { user: null } }));
vi.mock('#lib/device-accounts.js', () => ({ signedOutTarget: async () => '/login' }));
vi.mock('#lib/push.svelte.js', () => ({ disablePush: async () => {} }));
vi.mock('#lib/session-broadcast.js', () => ({ announceSession: vi.fn() }));
vi.mock('#lib/recipe/checked.svelte.js', () => ({ clearAll: vi.fn() }));
vi.mock('#lib/recipe/cook-session.svelte.js', () => ({ cookSession: { clearAll: vi.fn() } }));
vi.mock('#lib/recipe/timers.svelte.js', () => ({ timers: { clear: vi.fn() } }));
vi.mock('#lib/scan/jobs.svelte.js', () => ({ scanJobs: { clear: vi.fn() } }));

const { toast } = await import('svelte-sonner');
const { heldDeletes } = await import('#lib/ui/undo.js');
const { signOut } = await import('./sign-out');

beforeEach(() => void (calls.length = 0));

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
