import { describe, expect, it } from 'vitest';
import type { PlanEntry } from '#lib/api/mealplan.js';
import { keep } from '#lib/keep.js';
import { random } from '#lib/random.test-helper.js';
import { addRows, byZone, countUnlisted, listsOf, placeEntry, shownEntries, TRAY } from './entries';

const entry = (id: string, day: string | null, position: number): PlanEntry => ({
	id,
	day,
	position,
	recipeId: null,
	recipeSlug: null,
	title: id,
	servings: null,
	hasIngredients: false,
	photo: null,
	photoWidth: null,
	photoHeight: null,
	photoFocus: null,
	createdBy: null,
	lists: []
});

const days = ['2026-11-16', '2026-11-17'];
const ids = (zones: Record<string, PlanEntry[]>) =>
	Object.fromEntries(Object.entries(zones).map(([k, v]) => [k, v.map((e) => e.id)]));

describe('plan entries', () => {
	it('groups by day and tray in position order', () => {
		const zones = byZone(
			[entry('b', days[0], 1), entry('t', null, 0), entry('a', days[0], 0)],
			days
		);
		expect(ids(zones)).toEqual({ [TRAY]: ['t'], [days[0]]: ['a', 'b'], [days[1]]: [] });
	});

	it('moves from the tray into a day at an index and renumbers both', () => {
		const before = [
			entry('a', days[0], 0),
			entry('b', days[0], 1),
			entry('t', null, 0),
			entry('u', null, 1)
		];
		const after = placeEntry(before, 't', days[0], 1);
		expect(ids(byZone(after, days))).toEqual({
			[TRAY]: ['u'],
			[days[0]]: ['a', 't', 'b'],
			[days[1]]: []
		});
		expect(after.find((e) => e.id === 'u')!.position).toBe(0);
		expect(after.find((e) => e.id === 'b')!.position).toBe(2);
	});

	it('reorders within a day', () => {
		const before = [entry('a', days[0], 0), entry('b', days[0], 1), entry('c', days[0], 2)];
		expect(ids(byZone(placeEntry(before, 'a', days[0], 2), days))[days[0]]).toEqual([
			'b',
			'c',
			'a'
		]);
	});

	it('moves out of the shown week', () => {
		const after = placeEntry([entry('a', days[0], 0)], 'a', '2026-11-30', 0);
		expect(ids(byZone(after, days))[days[0]]).toEqual([]);
	});
});

describe('addRows', () => {
	const curry = { id: 'c' };
	it('lists the recipes found for the text, then the note', () => {
		expect(addRows('Cur', { query: 'Cur', items: [curry] })).toEqual([
			{ id: 'plan-add-c', recipe: curry },
			{ id: 'plan-add-note', note: 'Cur' }
		]);
	});

	it('leaves out an answer for an earlier text', () => {
		expect(addRows('Pizza bestellen', { query: '', items: [curry] })).toEqual([
			{ id: 'plan-add-note', note: 'Pizza bestellen' }
		]);
	});

	it('keeps a note whole, the field says when it is too long', () => {
		const rows = addRows('ä'.repeat(130), null);
		expect([...rows[0].note!]).toHaveLength(130);
	});
});

describe('the days in view', () => {
	const recipe = (id: string, day: string | null, lists: string[] = []): PlanEntry => ({
		...entry(id, day, 0),
		recipeId: `r-${id}`,
		hasIngredients: true,
		lists: lists.map((l) => ({ id: l, name: l, openCount: 1 }))
	});
	const all = [
		recipe('gone', '2026-11-20'),
		recipe('today', '2026-11-22'),
		recipe('listed', '2026-11-23', ['week']),
		recipe('later', '2026-11-29'),
		recipe('beyond', '2026-12-01', ['market']),
		recipe('tray', null),
		{ ...entry('note', '2026-11-24', 0) }
	];

	it('keeps the days in view and the tray', () => {
		expect(shownEntries(all, '2026-11-22', '2026-11-28').map((e) => e.id)).toEqual([
			'today',
			'listed',
			'tray',
			'note'
		]);
	});

	it('counts the recipes on no list from today on, and the tray, as the server', () => {
		const shown = shownEntries(all, '2026-11-19', '2026-11-25');
		// "gone" lies before today, "listed" is on a list, the note is no recipe.
		expect(countUnlisted(shown, '2026-11-22')).toBe(2);
		expect(countUnlisted(shownEntries(all, '2026-11-26', '2026-12-02'), '2026-11-22')).toBe(2);
	});

	it('never counts a recipe without ingredients', () => {
		const empty = { ...recipe('empty', null), hasIngredients: false };
		expect(countUnlisted([empty], '2026-11-22')).toBe(0);
		expect(countUnlisted([empty, recipe('full', null)], '2026-11-22')).toBe(1);
	});

	it('keeps the lists the days in view went to, counting their entries', () => {
		const lists = [
			{ id: 'week', name: 'week', openCount: 3, entries: 9 },
			{ id: 'market', name: 'market', openCount: 1, entries: 4 }
		];
		expect(listsOf(lists, shownEntries(all, '2026-11-22', '2026-11-28'))).toEqual([
			{ id: 'week', name: 'week', openCount: 3, entries: 1 }
		]);
	});
});

describe('zones kept from one answer to the next', () => {
	const week = [...days, '2026-11-18'];
	const many = () =>
		Array.from({ length: 24 }, (_, i) => entry(`e${i}`, [...week, null][i % 4], Math.floor(i / 4)));

	it('keeps the array of a day whose entries are the same', () => {
		const before = { entries: many() };
		const zones = byZone(before.entries, week);
		const answer = structuredClone(before);
		answer.entries[0].servings = 6;
		const after = byZone(keep(before, answer).entries, week, zones);
		expect(Object.keys(after).filter((key) => after[key] !== zones[key])).toEqual([week[0]]);
		expect(after[week[0]].filter((e) => !zones[week[0]].includes(e))).toEqual([answer.entries[0]]);
	});

	it('shows what a fresh build shows, whatever changes', () => {
		const { int, pick } = random(7);
		let shown = { entries: many() };
		let zones = byZone(shown.entries, week);
		for (let step = 0; step < 400; step++) {
			let { entries } = structuredClone(shown);
			const some = pick(entries);
			const change = int(7);
			if (change === 0) some.servings = int(9);
			if (change === 1) some.title = `t${int(5)}`;
			if (change === 2) entries = placeEntry(entries, some.id, pick([...week, null]), int(6));
			if (change === 3 && entries.length > 5) entries = entries.filter((e) => e !== some);
			if (change === 4) entries.push(entry(`n${step}`, pick([...week, null]), 99));
			if (change === 5) some.lists = [{ id: 'l', name: `L${int(3)}`, openCount: int(4) }];
			if (change === 6) some.photoFocus = { x: int(9), y: int(9) } as PlanEntry['photoFocus'];
			// Sometimes the page's own optimistic step, sometimes an answer.
			shown = int(3) === 0 ? { entries } : keep(shown, { entries });
			const range = int(5) === 0 ? week.slice(1) : week;
			zones = byZone(shown.entries, range, zones);
			expect(zones).toEqual(byZone(structuredClone(entries), range));
		}
	});
});
