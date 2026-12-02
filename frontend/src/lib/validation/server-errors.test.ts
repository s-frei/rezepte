import { describe, expect, test } from 'vitest';
import { ApiError } from '#lib/api/client.js';
import { errorCodes } from '#lib/api/limits.gen.js';
import { overwriteGetLocale } from '#lib/paraglide/runtime.js';
import { describe as describeProblem } from './messages';
import {
	generic,
	hasCode,
	parseServerError,
	readings,
	refusalSentence,
	refusedWith,
	serverProblems
} from './server-errors';

describe('parseServerError', () => {
	test.each([
		['too_long', 'tooLong', 2000],
		['too_short', 'tooShort', 8],
		['above_max', 'aboveMax', 99],
		['below_min', 'belowMin', 0],
		['too_many', 'tooMany', 20],
		['not_one_of', 'pattern', undefined],
		['not_email', 'format', undefined],
		['not_number', 'notNumber', undefined],
		['blank', 'blank', undefined],
		['taken', 'taken', undefined]
	])('%s', (code, kind, limit) => {
		const { path, problem } = parseServerError({ location: 'body.title', code, limit });
		expect(path).toBe('title');
		expect(problem).toMatchObject({ kind, severity: 'error', code });
		expect(problem?.limit).toBe(limit);
	});

	test('a code with words of its own carries them', () => {
		overwriteGetLocale(() => 'en');
		expect(parseServerError({ location: 'body.sourceUrl', code: 'not_url' }).problem).toEqual({
			kind: 'app',
			severity: 'error',
			code: 'not_url',
			why: 'That is not a web address',
			how: 'It looks like https://example.com/recipe, with no spaces or stray characters.'
		});
	});

	test('never reads the message', () => {
		const prose = {
			location: 'body.title',
			code: 'too_long',
			limit: 5,
			message: 'expected length >= 9'
		};
		expect(parseServerError(prose).problem).toMatchObject({ kind: 'tooLong', limit: 5 });
	});

	test('a bound that is itself refused is exclusive', () => {
		expect(
			parseServerError({ location: 'body.x', code: 'not_above_min', limit: 0 }).problem
		).toEqual({
			kind: 'belowMin',
			severity: 'error',
			limit: 0,
			exclusive: true,
			code: 'not_above_min'
		});
	});

	test('an array minimum reads as missing', () => {
		expect(
			parseServerError({ location: 'body.ingredientGroups', code: 'too_few', limit: 1 }).problem
		).toMatchObject({ kind: 'required' });
	});

	test('keeps indices and the query prefix; an unknown code gives no problem', () => {
		const { path } = parseServerError({
			location: 'body.ingredientGroups[1].ingredients[2].unit',
			code: 'too_long',
			limit: 20
		});
		expect(path).toBe('ingredientGroups[1].ingredients[2].unit');
		expect(parseServerError({ location: 'query.q', code: 'from_the_future' })).toEqual({
			path: 'query.q',
			problem: null
		});
		expect(parseServerError({ location: 'body.x', code: 'toString' }).problem).toBeNull();
	});
});

describe('every code the API sends', () => {
	test.each(errorCodes)('%s says what it is', (code) => {
		overwriteGetLocale(() => 'en');
		const problem = parseServerError({ location: 'body.x', code, limit: 5, line: 3 }).problem!;
		expect(describeProblem(problem).why).not.toBe('');
		// "Does not fit" is only ever the shared `generic` reading, which
		// stands in the table with its reason; never a row written by hand.
		expect(problem.kind === 'pattern').toBe(readings[code] === generic);
	});

	test('a refusal reads as one sentence where no field stands', () => {
		overwriteGetLocale(() => 'en');
		expect(refusalSentence({ location: 'body.file', code: 'image_too_small', limit: 64 })).toBe(
			'This photo is too small. Use one with at least 64\u00a0pixels on each side.'
		);
		expect(
			refusalSentence({ location: 'body.file', code: 'file_too_large', limit: 10 * 2 ** 20 })
		).toBe('This file is too large. It can be 10\u00a0MB at most.');
		expect(refusalSentence({ location: 'body.file', code: 'from_the_future' })).toBeNull();
		expect(refusalSentence(undefined)).toBeNull();
		// A code with one sentence of its own says just that.
		expect(refusalSentence({ location: 'body.servings', code: 'not_allowed' })).toBe(
			'That is not possible here'
		);
	});

	test('a failed call is told apart by its code, not its status', () => {
		const refused = (code: string) => new ApiError(409, { errors: [{ location: '', code }] });
		expect(refusedWith(refused('owner_protected'), 'owner_protected')).toBe(true);
		expect(refusedWith(refused('cannot_delete_self'), 'owner_protected')).toBe(false);
		expect(refusedWith(new Error('offline'), 'conflict')).toBe(false);
	});
});

describe('serverProblems', () => {
	const fieldOf = (path: string) => (path === 'title' || path === 'servings' ? path : null);

	test('re-checks an unknown code with the field rule', () => {
		const problems = serverProblems(
			[{ location: 'body.title', code: 'from_the_future' }],
			fieldOf,
			{ title: { maxLength: 200 } },
			{ title: 'x'.repeat(250) }
		);
		expect(problems.title).toMatchObject({ kind: 'tooLong', limit: 200, actual: 250 });
	});

	test('an unknown code the rule cannot explain still lands on its field', () => {
		const problems = serverProblems(
			[{ location: 'body.title', code: 'from_the_future' }],
			fieldOf,
			{ title: { maxLength: 200 } },
			{ title: 'fine' }
		);
		expect(problems.title).toEqual({ kind: 'pattern', severity: 'error', code: 'from_the_future' });
	});

	test('the local check of the same kind knows the length and keeps the code', () => {
		const problems = serverProblems(
			[{ location: 'body.title', code: 'too_long', limit: 200 }],
			fieldOf,
			{ title: { maxLength: 200 } },
			{ title: 'x'.repeat(250) }
		);
		expect(problems.title).toMatchObject({ kind: 'tooLong', actual: 250, code: 'too_long' });
		expect(hasCode(problems.title, 'too_long')).toBe(true);
	});

	test('first problem per field wins, unknown fields are dropped', () => {
		const problems = serverProblems(
			[
				{ location: 'body.servings', code: 'above_max', limit: 99 },
				{ location: 'body.servings', code: 'below_min', limit: 1 },
				{ location: 'body.nowhere', code: 'too_long', limit: 1 }
			],
			fieldOf
		);
		expect(problems).toEqual({
			servings: { kind: 'aboveMax', severity: 'error', limit: 99, code: 'above_max' }
		});
	});
});
