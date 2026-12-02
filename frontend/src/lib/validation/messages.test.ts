import { expect, test } from 'vitest';
import { setLocale } from '#lib/paraglide/runtime.js';
import { announce, describe as describeProblem } from './messages';

setLocale('en', { reload: false });

test('says how far over the limit and what the limit is', () => {
	const text = describeProblem({ kind: 'tooLong', severity: 'error', limit: 2000, actual: 2312 });
	expect(text.why).toBe('312\u00a0characters too long');
	expect(text.how).toBe('This field holds at most 2,000\u00a0characters. Shorten the text.');
});

test('a field that marks its excess points at the marked part', () => {
	const over = { kind: 'tooLong', severity: 'error', limit: 2000, actual: 2312 } as const;
	expect(describeProblem(over, undefined, true).how).toBe(
		'This field holds at most 2,000\u00a0characters. Shorten the marked part.'
	);
	expect(describeProblem({ ...over, limit: 1, actual: 3 }).how).toBe(
		'This field holds at most 1\u00a0character. Shorten the text.'
	);
});

test('a full list says to remove one first', () => {
	const full = { kind: 'tooMany', severity: 'info', limit: 20, actual: 20 } as const;
	expect(describeProblem(full).how).toBe('Remove one first, then you can add another.');
});

test('a field override replaces how for text too long, and only there', () => {
	const copy = { tooLong: 'Or move the rest into a step.' };
	const text = describeProblem(
		{ kind: 'tooLong', severity: 'error', limit: 2000, actual: 2312 },
		copy
	);
	expect(text).toEqual({
		why: '312\u00a0characters too long',
		how: 'Or move the rest into a step.'
	});
	expect(describeProblem({ kind: 'blank', severity: 'error' }, copy).how).not.toBe(copy.tooLong);
});

test('one character is singular', () => {
	expect(describeProblem({ kind: 'tooLong', severity: 'error', limit: 10, actual: 11 }).why).toBe(
		'1\u00a0character too long'
	);
	expect(announce(1)).toBe('1\u00a0character left');
	expect(announce(-1)).toBe('1\u00a0character too many');
	expect(announce(-3)).toBe('3\u00a0characters too many');
});

test('exclusive bounds say more than and less than', () => {
	expect(
		describeProblem({ kind: 'belowMin', severity: 'error', limit: 0, exclusive: true })
	).toEqual({
		why: 'More than 0',
		how: 'Enter a number above 0.'
	});
	expect(
		describeProblem({ kind: 'aboveMax', severity: 'error', limit: 10, exclusive: true })
	).toEqual({
		why: 'Less than 10',
		how: 'Enter a number below 10.'
	});
	expect(describeProblem({ kind: 'belowMin', severity: 'error', limit: 1 }).why).toBe('At least 1');
});

test('a refusal without the length says only what to do', () => {
	const text = describeProblem({ kind: 'tooLong', severity: 'error', limit: 30 });
	expect(text).toEqual({ why: 'At most 30 characters', how: 'Shorten the text.' });
});
