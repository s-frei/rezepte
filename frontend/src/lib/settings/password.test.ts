import { describe, expect, it } from 'vitest';
import { setLocale } from '#lib/paraglide/runtime.js';
import { newPasswordProblem, passwordErrorsFromApi, repeatProblem } from './password';

setLocale('en', { reload: false });

describe('newPasswordProblem', () => {
	it('accepts at least 8 characters', () => {
		expect(newPasswordProblem('long-enough')).toBeNull();
	});
	it('says how many characters a short password lacks', () => {
		expect(newPasswordProblem('short')).toMatchObject({
			kind: 'tooShort',
			why: 'At least 8 characters',
			how: '3 more to go.'
		});
	});
	it('reads an empty password as missing', () => {
		expect(newPasswordProblem('')).toMatchObject({ kind: 'required' });
	});
	it('says the most a long password can be and by how much it is over', () => {
		expect(newPasswordProblem('x'.repeat(130))).toMatchObject({
			kind: 'tooLong',
			limit: 128,
			actual: 130
		});
	});
	it('counts code points, as the server does', () => {
		expect(newPasswordProblem('🍋'.repeat(128))).toBeNull();
	});
});

describe('repeatProblem', () => {
	it('accepts the same password again', () => {
		expect(repeatProblem('long-enough', 'long-enough')).toBeNull();
	});
	it('rejects a repeat that differs', () => {
		expect(repeatProblem('long-enough', 'long-enough2')).toMatchObject({
			kind: 'app',
			why: 'The passwords do not match'
		});
	});
	it('reads an empty repeat as missing', () => {
		expect(repeatProblem('long-enough', '')).toMatchObject({ kind: 'required' });
	});
});

describe('passwordErrorsFromApi', () => {
	it('maps the API locations onto the fields', () => {
		const errors = passwordErrorsFromApi(
			[
				{ location: 'body.currentPassword', code: 'wrong_password' },
				{ location: 'body.password', code: 'too_short', limit: 8 }
			],
			'short'
		);
		expect(errors.current).toMatchObject({ why: 'The current password is wrong' });
		expect(errors.next).toMatchObject({ kind: 'tooShort' });
		expect(errors.repeat).toBeUndefined();
	});
	it('reads a too long password as too long, never too short', () => {
		const long = 'x'.repeat(129);
		expect(
			passwordErrorsFromApi([{ location: 'body.password', code: 'too_long', limit: 128 }], long)
				.next
		).toMatchObject({ kind: 'tooLong', limit: 128, actual: 129 });
	});
	it('goes by the code, not by the field', () => {
		// Too long a current password is not a wrong one.
		expect(
			passwordErrorsFromApi(
				[{ location: 'body.currentPassword', code: 'too_long', limit: 1024 }],
				'long-enough'
			).current
		).toMatchObject({ kind: 'tooLong', limit: 1024 });
		// A new password refused for something else is not too short.
		expect(
			passwordErrorsFromApi(
				[{ location: 'body.password', code: 'invalid_characters' }],
				'long-enough'
			).next
		).toMatchObject({ why: 'Some characters cannot be saved' });
	});
	it('ignores unknown locations', () => {
		expect(passwordErrorsFromApi([{ location: 'body.other', code: 'invalid' }], '')).toEqual({});
	});
});
