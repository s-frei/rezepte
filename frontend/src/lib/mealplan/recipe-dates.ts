import { parseDate } from '@internationalized/date';
import type { RecipeDate } from '#lib/api/mealplan.js';
import { m } from '#lib/paraglide/messages.js';
import type { Locale } from '#lib/paraglide/runtime.js';
import { shiftDay } from './week';

/** How many days back a past date still shows on the recipe page. */
export const RECENT_DAYS = 14;

/**
 * The one date the recipe page shows: the first from today on, else the
 * latest of the last `RECENT_DAYS` days, else none. `dates` come in the
 * endpoint's order (day, plan name, position), so a tie keeps the first.
 */
export function pickShown(
	dates: RecipeDate[],
	today: string
): { date: RecipeDate; kind: 'today' | 'next' | 'recent' } | null {
	const { ahead, before } = splitOverview(dates, today);
	if (ahead[0]) return { date: ahead[0], kind: ahead[0].day === today ? 'today' : 'next' };
	if (before[0] && before[0].day >= shiftDay(today, -RECENT_DAYS))
		return { date: before[0], kind: 'recent' };
	return null;
}

/** The overview's two sections: from today on ascending, earlier ones newest first. */
export function splitOverview(
	dates: RecipeDate[],
	today: string
): { ahead: RecipeDate[]; before: RecipeDate[] } {
	// Stable sorts: entries on one day keep the endpoint's order.
	const ahead = dates.filter((d) => d.day >= today).sort((a, b) => a.day.localeCompare(b.day));
	const before = dates.filter((d) => d.day < today).sort((a, b) => b.day.localeCompare(a.day));
	return { ahead, before };
}

/** "heute", "morgen", "in 5 Tagen", "vor 6 Tagen". */
export const relativeDay = (day: string, today: string, locale: Locale): string =>
	new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
		parseDate(day).compare(parseDate(today)),
		'day'
	);

/** The plan's name, the personal plan worded as everywhere. */
export const planLabel = (date: RecipeDate): string =>
	date.personal ? m.plan_personal() : (date.planName ?? '');
