import { ApiError } from '#lib/api/client.js';
import type { Comment } from '#lib/api/comments.js';
import { m } from '#lib/paraglide/messages.js';
import { getLocale } from '#lib/paraglide/runtime.js';
import { check } from '#lib/validation/check.js';
import type { Problem } from '#lib/validation/rule.js';
import { hasCode, serverProblems } from '#lib/validation/server-errors.js';
import { rules } from '#lib/validation/fields.js';
import { formatDay } from './format';

export type DiaryDay<T = Comment> = {
	/** The local calendar day, YYYY-MM-DD; stable for keyed each blocks. */
	key: string;
	/** Today, yesterday, or the date in the active locale, with its weekday unless asked not to. */
	label: string;
	entries: T[];
};

/** The local calendar day as YYYY-MM-DD (Swedish writes dates ISO-style). */
const dayKey = (d: Date) => d.toLocaleDateString('sv');

/**
 * Groups entries by the reader's local calendar day, keeping their order
 * (the diary's oldest first, the mail outbox's newest first). `weekday`
 * false drops the weekday from older days, for a label that has to fit a
 * phone on one line.
 */
export function groupByDay<T extends { createdAt: string }>(
	comments: T[],
	now: Date,
	{ weekday = true } = {}
): DiaryDay<T>[] {
	const today = dayKey(now);
	const y = new Date(now);
	y.setDate(y.getDate() - 1);
	const yesterday = dayKey(y);
	const days: DiaryDay<T>[] = [];
	for (const c of comments) {
		const d = new Date(c.createdAt);
		const key = dayKey(d);
		let day = days.at(-1);
		if (day?.key !== key) {
			const label =
				key === today
					? m.diary_today()
					: key === yesterday
						? m.diary_yesterday()
						: formatDay(d, { weekday, year: d.getFullYear() !== now.getFullYear() });
			day = { key, label, entries: [] };
			days.push(day);
		}
		day.entries.push(c);
	}
	return days;
}

/** The entry's time of day, HH:MM in the active locale. */
export function entryTime(iso: string): string {
	return new Intl.DateTimeFormat(getLocale(), { hour: '2-digit', minute: '2-digit' }).format(
		new Date(iso)
	);
}

/**
 * Whether body can be written: not blank and within the limit, counted in
 * code points on the text as sent, as the schema counts it.
 */
export const sendable = (body: string) =>
	body.trim() !== '' && check(body, rules.diary.body) === null;

const refusedAt = (error: unknown, location: string) =>
	error instanceof ApiError &&
	error.status === 422 &&
	error.errors.some((e) => e.location === location);

/**
 * A 422 on the entry's text, as the field shows it: the schema's length, or
 * `invalid` for characters the service will not store (control and
 * invisible format characters). Null for any other failure.
 */
export function bodyProblem(error: unknown, body: string): Problem | null {
	if (!(error instanceof ApiError) || !refusedAt(error, 'body.body')) return null;
	const { body: problem } = serverProblems(
		error.errors,
		(path) => (path === 'body' ? 'body' : null),
		rules.diary,
		{ body }
	);
	return hasCode(problem, 'invalid_characters')
		? { kind: 'app', severity: 'error', why: m.diary_invalid_why(), how: m.diary_invalid_how() }
		: (problem ?? null);
}

/** The over-limit bubble's how line: shorten the marked part, or a second comment takes the rest. */
export const diaryCopy = {
	get tooLong() {
		return m.diary_too_long_how({ max: rules.diary.body.maxLength.toLocaleString(getLocale()) });
	}
};

/** A 422 that says a staged photo is gone (evicted or swept), by its code. */
export const photosRefused = (error: unknown) =>
	error instanceof ApiError &&
	error.status === 422 &&
	error.errors.some((e) => hasCode(e, 'unknown_photo'));
