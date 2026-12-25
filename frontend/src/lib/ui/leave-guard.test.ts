import { describe, expect, it, vi } from 'vitest';
import type { RecipeDraft } from '#lib/api/drafts.js';
import type { Blocked } from './leave-guard';

type Nav = {
	type: string;
	to: { url: URL; route: { id: string | null } } | null;
	delta?: number;
	cancel: () => void;
};
let navigate: (nav: Nav) => void;
vi.mock('svelte', () => ({ onMount: vi.fn() }));
vi.mock('$app/navigation', () => ({ beforeNavigate: (fn: typeof navigate) => (navigate = fn) }));
vi.mock('#lib/auth.svelte.js', () => ({ session: { user: { id: 'u' } } }));
vi.mock('#lib/history.js', () => ({ leaveTo: vi.fn() }));
vi.mock('#lib/page-transition.js', () => ({ back: vi.fn() }));
vi.mock('#lib/paths.js', () => ({ resolvePath: (p: string) => `/${p}` }));

const { leaveGuard, proceed } = await import('./leave-guard');
const { putDraft, takeDraft } = await import('#lib/recipe/draft.js');

const link = (href: string, type = 'link', delta?: number): Nav => ({
	type,
	to: { url: new URL(href, 'http://localhost'), route: { id: '/x' } },
	delta,
	cancel: vi.fn()
});

describe('leaveGuard', () => {
	it('lets a navigation pass while nothing is changed', () => {
		const onblocked = vi.fn();
		leaveGuard(() => false, onblocked);
		const nav = link('/collections?scope=collections');
		navigate(nav);
		expect(nav.cancel).not.toHaveBeenCalled();
		expect(onblocked).not.toHaveBeenCalled();
	});

	it('holds a navigation back from a changed form and says where it went', () => {
		const onblocked = vi.fn();
		leaveGuard(() => true, onblocked);
		const nav = link('/collections/x?scope=collections', 'popstate', -1);
		navigate(nav);
		expect(nav.cancel).toHaveBeenCalledOnce();
		expect(onblocked).toHaveBeenCalledWith({
			href: '/collections/x?scope=collections',
			delta: -1,
			routeId: '/x',
			draft: null
		});
	});

	it('takes an import off a held navigation, and gives it back when that goes on', () => {
		const draft = { draft: {} as RecipeDraft, photos: [], photoFailed: false };
		const onblocked = vi.fn<(to: Blocked | null) => void>();
		leaveGuard(() => true, onblocked);
		putDraft(draft);
		navigate(link('/recipes/new'));
		// "Keep editing" does nothing more, and no later "New recipe" finds it.
		expect(takeDraft()).toBeNull();
		proceed(onblocked.mock.calls[0][0], '/');
		expect(takeDraft()).toBe(draft);
	});

	it('lets every navigation pass once bypassed', () => {
		const onblocked = vi.fn();
		const guard = leaveGuard(() => true, onblocked);
		guard.bypass();
		const nav = link('/');
		navigate(nav);
		expect(nav.cancel).not.toHaveBeenCalled();
		expect(onblocked).not.toHaveBeenCalled();
	});
});
