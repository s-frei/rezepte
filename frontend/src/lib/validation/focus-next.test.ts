import { afterEach, expect, test, vi } from 'vitest';
import { check } from './check';
import { FormValidation } from './form-state.svelte';
import { focusNext } from './focus-next';

// The scrolling is the browser's; here only which field takes the focus.
vi.mock('./reveal', () => ({ reveal: (el: HTMLElement) => el.focus() }));

afterEach(() => vi.unstubAllGlobals());

test('"Next" moves past the focused error, cycles, and keeps going from a button', () => {
	const v = new FormValidation({
		a: () => check('', { required: true }),
		b: () => check('', { required: true }),
		c: () => check('ok', { required: true }),
		d: () => check('', { required: true })
	});
	const doc = { activeElement: null as unknown, getElementById: (id: string) => fields[id] };
	const field = (id: string) => {
		const el = {
			id,
			contains: (node: unknown) => node === el,
			focus: () => (doc.activeElement = el)
		};
		return el;
	};
	const fields: Record<string, ReturnType<typeof field>> = Object.fromEntries(
		['a', 'b', 'c', 'd'].map((id) => [id, field(id)])
	);
	vi.stubGlobal('document', doc);
	const ids = { a: 'a', b: 'b', c: 'c', d: 'd' };
	const focused = () => (doc.activeElement as { id: string } | null)?.id;

	focusNext(v, ids);
	expect(focused()).toBe('a');
	focusNext(v, ids);
	expect(focused()).toBe('b');
	// The bar's button took the focus: the last jump still says where it was.
	doc.activeElement = { button: true };
	focusNext(v, ids);
	expect(focused()).toBe('d');
	focusNext(v, ids);
	expect(focused()).toBe('a');
});
