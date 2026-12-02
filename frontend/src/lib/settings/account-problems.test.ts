import { expect, test } from 'vitest';
import { setLocale } from '#lib/paraglide/runtime.js';
import { accountProblems } from './account-problems';

setLocale('en', { reload: false });

const at = (location: string, code: string, limit?: number) => [{ location, code, limit }];

test('a taken username says so and how to get past it', () => {
	expect(accountProblems(at('body.username', 'taken'), {})).toEqual({
		username: {
			kind: 'taken',
			severity: 'error',
			code: 'taken',
			why: 'That username is taken',
			how: 'Choose another, for example with a last name.'
		}
	});
});

test('a refused address is not an email address', () => {
	expect(accountProblems(at('body.email', 'not_email'), { email: 'x' }).email).toMatchObject({
		kind: 'format'
	});
});

test('a display name is too long by its count, else it holds a control character', () => {
	expect(
		accountProblems(at('body.displayName', 'too_long', 64), {
			displayName: 'n'.repeat(70)
		}).displayName
	).toMatchObject({ kind: 'tooLong', limit: 64, actual: 70 });
	expect(
		accountProblems(at('body.displayName', 'invalid_characters'), {
			displayName: 'a\u0007b'
		}).displayName
	).toMatchObject({ why: 'No line breaks or control characters' });
});

test('a password refusal goes by its kind', () => {
	expect(
		accountProblems(at('body.password', 'too_long', 128), { password: 'x'.repeat(130) }).password
	).toMatchObject({ kind: 'tooLong', limit: 128, actual: 130 });
});
