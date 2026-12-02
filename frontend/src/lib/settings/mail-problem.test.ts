import { describe, expect, it } from 'vitest';
import { ApiError } from '#lib/api/client.js';
import { mailFieldProblems, mailProblem } from './mail-problem';

const at = (status: number, ...refusals: string[]) =>
	new ApiError(status, {
		detail: 'English text for a developer',
		errors: refusals.map((refusal) => {
			const [location, code = 'invalid'] = refusal.split(' ');
			return { location, code };
		})
	});

describe('mailProblem', () => {
	it('names the field a save or a test fails on', () => {
		expect(mailProblem(at(422, 'body.host required'), 'fallback')).toBe(
			'Enter the address of your mail server.'
		);
		expect(mailProblem(at(422, 'body.config.security needs_tls'), 'fallback')).toBe(
			'Signing in needs STARTTLS or TLS.'
		);
		expect(mailProblem(at(422, 'body.from not_email'), 'fallback')).toBe(
			'Enter the from address on its own, such as rezepte@example.org.'
		);
		expect(mailProblem(at(422, 'body.config.password required'), 'fallback')).toBe(
			'A different server or username needs its password.'
		);
		expect(mailProblem(at(422, 'body.port above_max'), 'fallback')).toBe(
			'A number from 1\u00a0to\u00a065535'
		);
	});

	it('puts a bad recipient before the settings, by what is wrong with it', () => {
		expect(mailProblem(at(422, 'body.config.host required', 'body.to not_email'), 'fallback')).toBe(
			'That is not an email address. One looks like name@example.com'
		);
		expect(mailProblem(at(422, 'body.to required'), 'fallback')).toBe(
			'This is still missing. Fill it in to save.'
		);
	});

	it('words a code the settings have no words for by the code, never by the field', () => {
		expect(mailProblem(at(422, 'body.host too_long'), 'fallback')).toMatch(/^At most/);
		expect(mailProblem(at(422, 'body.host invalid'), 'fallback')).toMatch(/^Rezepte cannot send/);
	});

	it('shows the server reply for a refused delivery and never the API text otherwise', () => {
		expect(mailProblem(at(502), 'fallback')).toBe('English text for a developer');
		expect(mailProblem(at(409), 'fallback')).toBe('fallback');
		expect(mailProblem(new Error('boom'), 'fallback')).toBe('fallback');
		expect(mailProblem(at(422, 'body.fromName'), 'fallback')).toMatch(/^Rezepte cannot send/);
	});
});

describe('mailFieldProblems', () => {
	const refused = (location: string, code: string, limit?: number) =>
		new ApiError(422, { errors: [{ location, code, limit }] });
	const sent = { from: 'rezepte@example.org', host: 'mail.example.org', port: '587' };

	it('puts a refused setting on its field by its code', () => {
		expect(
			mailFieldProblems(refused('body.from', 'not_email'), {
				...sent,
				from: 'nobody'
			}).from
		).toMatchObject({
			kind: 'format',
			how: 'Enter the from address on its own, such as rezepte@example.org.'
		});
		expect(
			mailFieldProblems(refused('body.host', 'required'), { ...sent, host: '' }).host
		).toMatchObject({ kind: 'required', how: 'Enter the address of your mail server.' });
		expect(
			mailFieldProblems(refused('body.port', 'above_max', 65535), {
				...sent,
				port: '70000'
			}).port
		).toMatchObject({
			kind: 'aboveMax',
			why: 'A number from 1\u00a0to\u00a065535',
			how: 'Usually 587, or 465 for TLS.'
		});
		expect(mailFieldProblems(refused('body.password', 'required'), sent).password).toMatchObject({
			why: 'A different server or username needs its password.'
		});
	});

	it('never calls a valid-looking address no address', () => {
		const from = mailFieldProblems(
			refused('body.from', 'from must be a bare address like rezepte@example.org'),
			sent
		).from;
		expect(from).toMatchObject({ kind: 'app', why: 'Only a plain address works here' });
	});

	it('leaves the rest to the box', () => {
		expect(mailFieldProblems(refused('body.security', 'credentials need starttls'), sent)).toEqual(
			{}
		);
		expect(mailFieldProblems(new ApiError(422, {}), sent)).toEqual({});
		expect(mailFieldProblems(new ApiError(502, {}), sent)).toEqual({});
	});
});
