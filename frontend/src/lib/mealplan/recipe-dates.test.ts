import { describe, expect, it } from 'vitest';
import type { RecipeDate } from '#lib/api/mealplan.js';
import { pickShown, relativeDay, splitOverview } from './recipe-dates';

const TODAY = '2026-11-30';
const at = (day: string, entryId = day): RecipeDate => ({
	entryId,
	planId: 'p',
	planName: 'Familie',
	personal: false,
	day,
	people: []
});

describe('pickShown', () => {
	it('shows the next date ahead over a recent one', () => {
		expect(pickShown([at('2026-11-24'), at('2026-12-05')], TODAY)).toEqual({
			date: at('2026-12-05'),
			kind: 'next'
		});
	});

	it('calls a date on today today', () => {
		expect(pickShown([at(TODAY)], TODAY)?.kind).toBe('today');
	});

	it('shows a past date up to 14 days back', () => {
		expect(pickShown([at('2026-11-16')], TODAY)?.kind).toBe('recent');
		expect(pickShown([at('2026-11-15')], TODAY)).toBeNull();
		expect(pickShown([], TODAY)).toBeNull();
	});

	it('shows a date today over a later one', () => {
		expect(pickShown([at('2026-12-05'), at(TODAY)], TODAY)).toEqual({
			date: at(TODAY),
			kind: 'today'
		});
	});

	it('takes the first of several dates on the latest recent day', () => {
		const dates = [at('2026-11-20'), at('2026-11-24', 'a'), at('2026-11-24', 'b')];
		expect(pickShown(dates, TODAY)).toEqual({ date: at('2026-11-24', 'a'), kind: 'recent' });
	});

	it('takes the first of several dates on one day', () => {
		const dates = [at('2026-12-05', 'a'), at('2026-12-05', 'b')];
		expect(pickShown(dates, TODAY)?.date.entryId).toBe('a');
	});
});

describe('splitOverview', () => {
	it('lists dates ahead ascending and earlier ones newest first', () => {
		const days = ['2026-10-18', '2026-12-18', '2026-11-24', '2026-12-05', '2026-09-26'];
		const { ahead, before } = splitOverview(
			days.map((d) => at(d)),
			TODAY
		);
		expect(ahead.map((d) => d.day)).toEqual(['2026-12-05', '2026-12-18']);
		expect(before.map((d) => d.day)).toEqual(['2026-11-24', '2026-10-18', '2026-09-26']);
	});
});

describe('relativeDay', () => {
	it('words a day relative to today', () => {
		expect(relativeDay('2026-12-05', TODAY, 'de')).toBe('in 5 Tagen');
		expect(relativeDay('2026-12-01', TODAY, 'de')).toBe('morgen');
		expect(relativeDay('2026-11-24', TODAY, 'de')).toBe('vor 6 Tagen');
		expect(relativeDay(TODAY, TODAY, 'en')).toBe('today');
	});
});
