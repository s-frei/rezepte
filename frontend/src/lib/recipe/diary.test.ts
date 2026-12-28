import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '#lib/api/client.js';
import type { Comment } from '#lib/api/comments.js';

let locale: 'en' | 'de' = 'de';
vi.mock('#lib/paraglide/runtime.js', () => ({
	getLocale: () => locale,
	experimentalStaticLocale: undefined
}));

const { bodyProblem, entryTime, groupByDay, photosRefused, sendable } = await import('./diary');

beforeEach(() => {
	locale = 'de';
});

const at = (iso: string, id = 1): Comment => ({
	id,
	body: 'x',
	createdAt: iso,
	editedAt: null,
	new: false,
	canEdit: false,
	canDelete: false,
	images: []
});

describe('groupByDay', () => {
	const now = new Date('2026-10-03T12:00:00');
	it('asks no locale for a day, and builds no formatter per entry time', () => {
		const days = vi.spyOn(Date.prototype, 'toLocaleDateString');
		const built = vi.spyOn(Intl, 'DateTimeFormat');
		const entries = Array.from({ length: 50 }, (_, i) =>
			at(`2026-10-0${1 + (i % 3)}T0${i % 10}:05:00`, i)
		).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
		const grouped = groupByDay(entries, now);
		const times = entries.map((e) => entryTime(e.createdAt));
		const asked = days.mock.calls.length;
		const formatters = built.mock.calls.length;
		days.mockRestore();
		built.mockRestore();
		expect(asked).toBe(0);
		expect(formatters).toBeLessThanOrEqual(2);
		expect(grouped.map((d) => d.key)).toEqual(['2026-10-01', '2026-10-02', '2026-10-03']);
		expect(times[0]).toBe('00:05');
	});
	it('labels today and yesterday and keeps order', () => {
		const days = groupByDay(
			[
				at('2026-09-29T19:40:00', 1),
				at('2026-10-02T20:15:00', 2),
				at('2026-10-03T09:00:00', 3),
				at('2026-10-03T10:00:00', 4)
			],
			now
		);
		expect(days.map((d) => d.label)).toEqual(['Dienstag, 29. September', 'Gestern', 'Heute']);
		expect(days[2].entries.map((e) => e.id)).toEqual([3, 4]);
	});
	it('uses the local day, not the UTC day', () => {
		const late = new Date(2026, 9, 2, 23, 30).toISOString();
		expect(groupByDay([at(late)], now)[0].label).toBe('Gestern');
	});
	it('drops the weekday when asked, for the mail outbox on a phone', () => {
		expect(groupByDay([at('2026-09-29T19:40:00')], now, { weekday: false })[0].label).toBe(
			'29. September'
		);
	});
	it('adds the year for another year', () => {
		locale = 'en';
		expect(groupByDay([at('2025-12-24T18:00:00')], now)[0].label).toBe(
			'Wednesday, December 24, 2025'
		);
	});
});

describe('entryTime', () => {
	it('formats hours and minutes', () => {
		expect(entryTime(new Date(2026, 9, 3, 7, 5).toISOString())).toBe('07:05');
	});
});

describe('sendable', () => {
	it('counts code points of the text as sent, like the schema', () => {
		expect(sendable('ä'.repeat(2000))).toBe(true);
		expect(sendable(`  ${'ä'.repeat(2000)}\n`)).toBe(true);
		expect(sendable('ä'.repeat(2001))).toBe(false);
		expect(sendable('🍋'.repeat(2000))).toBe(true);
	});
	it('refuses a blank entry', () => {
		expect(sendable(' \n ')).toBe(false);
	});
});

describe('bodyProblem', () => {
	const refused = (location: string, code: string, limit?: number) =>
		new ApiError(422, { errors: [{ location, code, limit }] });

	it('reads the schema’s length on the text sent', () => {
		expect(bodyProblem(refused('body.body', 'too_long', 2000), 'a'.repeat(2003))).toMatchObject({
			kind: 'tooLong',
			limit: 2000,
			actual: 2003
		});
	});
	it('names characters the service will not store', () => {
		expect(bodyProblem(refused('body.body', 'invalid_characters'), 'a​b')).toMatchObject({
			kind: 'app',
			why: expect.stringMatching(/characters|Zeichen/)
		});
	});
	it('leaves a refused photo to the photos', () => {
		expect(bodyProblem(refused('body.imageIds', 'unknown_photo'), 'a')).toBeNull();
		expect(photosRefused(refused('body.imageIds', 'unknown_photo'))).toBe(true);
		// By the code, not by the field: too many photos is another matter.
		expect(photosRefused(refused('body.imageIds', 'too_many', 4))).toBe(false);
		expect(photosRefused(refused('body.body', 'invalid_characters'))).toBe(false);
	});
});
