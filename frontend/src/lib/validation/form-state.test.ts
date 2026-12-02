import { expect, test } from 'vitest';
import { check } from './check';
import { FormValidation } from './form-state.svelte';

function form() {
	const values = { title: '', url: '', note: '' };
	const v = new FormValidation({
		title: () => check(values.title, { required: true, pattern: '\\S' }),
		url: () => check(values.url, { pattern: '^https?://' }),
		note: () => check(values.note, { maxLength: 5 })
	});
	return { values, v };
}

test('a required field shows only after a save attempt and leaves once it passes', () => {
	const { values, v } = form();
	expect(v.problem('title')).toBeNull();
	v.blur('title');
	expect(v.problem('title')).toBeNull();

	expect(v.submit()).toEqual(['title']);
	expect(v.submitted).toBe(true);
	expect(v.problem('title')).toMatchObject({ kind: 'required' });

	values.title = 'Soup';
	v.input('title');
	expect(v.problem('title')).toBeNull();
});

test('a pattern problem shows once the field is left with content', () => {
	const { values, v } = form();
	v.blur('url');
	values.url = 'c';
	v.input('url');
	expect(v.problem('url')).toBeNull();

	values.url = 'chefkoch.de';
	v.blur('url');
	expect(v.problem('url')).toMatchObject({ kind: 'pattern' });

	// From then on it follows every keystroke.
	values.url = 'https://chefkoch.de';
	v.input('url');
	expect(v.problem('url')).toBeNull();
	values.url = 'chefkoch.de';
	expect(v.problem('url')).toMatchObject({ kind: 'pattern' });
});

test('a length problem shows at once', () => {
	const { values, v } = form();
	values.note = 'too long';
	v.input('note');
	expect(v.problem('note')).toMatchObject({ kind: 'tooLong', limit: 5, actual: 8 });
});

test('a server problem shows until the field changes', () => {
	const { values, v } = form();
	values.title = 'Soup';
	v.server({ title: { kind: 'taken', severity: 'error' } });
	expect(v.problem('title')).toMatchObject({ kind: 'taken' });
	v.input('title');
	expect(v.problem('title')).toBeNull();
});

test('open counts the problems on show', () => {
	const { values, v } = form();
	values.note = 'too long';
	values.url = 'chefkoch.de';
	expect(v.open).toBe(1);
	v.blur('url');
	expect(v.open).toBe(2);
	expect(v.submit()).toEqual(['title', 'url', 'note']);
	expect(v.open).toBe(3);
});

test('reset forgets the last opening', () => {
	const { values, v } = form();
	values.url = 'chefkoch.de';
	v.blur('url');
	v.submit();
	v.server({ note: { kind: 'taken', severity: 'error' } });
	expect(v.open).toBe(3);

	v.reset();
	expect(v.submitted).toBe(false);
	expect(v.problem('title')).toBeNull();
	expect(v.problem('url')).toBeNull();
	expect(v.problem('note')).toBeNull();
	expect(v.open).toBe(0);
});
