import { needParam, needText } from './servings.js';

export type TimerState = 'running' | 'paused' | 'ringing';

export type Timer = {
	id: string;
	recipeId: string;
	slug: string;
	recipeTitle: string;
	/** 0-based step index. */
	step: number;
	phrase: string;
	seconds: number;
	state: TimerState;
	/** Epoch ms while running or ringing. */
	endsAt: number | null;
	/** Time left while paused. */
	remainingMs: number | null;
	/** The server-side push alarm, when one was scheduled. */
	alarmId?: string;
} & CookedFrom;

/** What a linked recipe opened from another's cook mode carries: the way back and its amount. */
type CookedFrom = {
	/** The slug of the recipe it was opened from. */
	from?: string;
	/** The step left there, 0-based; -1 is the screen before its first step. */
	fromStep?: number;
	/** The servings it is cooked in, maybe a fraction. */
	amount?: number;
};

export type TimerStart = Pick<
	Timer,
	'recipeId' | 'slug' | 'recipeTitle' | 'step' | 'phrase' | 'seconds' | keyof CookedFrom
>;

export const TIMERS_STORAGE_KEY = 'rezepte-timers';

/** One timer per time in a step: the same phrase twice in a step is one timer. */
export function timerId(recipeId: string, step: number, phrase: string): string {
	return `${recipeId}:${step}:${phrase}`;
}

export function remainingMs(t: Timer, now: number): number {
	if (t.state === 'paused') {
		return Math.max(0, t.remainingMs ?? 0);
	}
	if (t.state === 'ringing') {
		return 0;
	}
	return Math.max(0, (t.endsAt ?? now) - now);
}

/** The elapsed share of the timer, 0..1, for the progress ring. */
export function fraction(t: Timer, now: number): number {
	const total = t.seconds * 1000;
	if (total <= 0) {
		return 1;
	}
	return Math.min(1, Math.max(0, 1 - remainingMs(t, now) / total));
}

/** Running timers whose time is up start ringing; everything else is untouched. */
export function settle(list: Timer[], now: number): Timer[] {
	return list.map((t) =>
		t.state === 'running' && (t.endsAt ?? 0) <= now ? { ...t, state: 'ringing' as const } : t
	);
}

/** Least time left first, paused or not; a ringing timer has none left. */
export function byEnding(list: Timer[], now: number): Timer[] {
	return [...list].sort((a, b) => remainingMs(a, now) - remainingMs(b, now));
}

/**
 * Cook mode at a step (0-based here, 1-based in `?step`; -1 is the screen
 * before the first), as a path for `resolve()`. With `from` the recipe opens
 * inside the one that links it, at the amount that one needs.
 */
export function cookPath(
	t: Pick<Timer, 'slug' | 'step' | keyof CookedFrom>
): `recipes/${string}/cook?step=${string}` {
	const path = `recipes/${t.slug}/cook?step=${t.step + 1}` as const;
	if (!t.from) return path;
	const amount = t.amount === undefined ? '' : `&amount=${needText(t.amount)}`;
	return `${path}&from=${encodeURIComponent(t.from)}&fromStep=${(t.fromStep ?? 0) + 1}${amount}`;
}

/** A `URL`, or the read-only one `page` holds. */
type CookAddress = { searchParams: Pick<URLSearchParams, 'get'> };

/** `?amount=` of a cook address: the servings a linked recipe is cooked in, null when missing or no amount. */
export const amountParam = (url: CookAddress): number | null =>
	needParam(url.searchParams.get('amount'));

/** The step a linked recipe's cook mode returns to, 0-based as in `cookPath`; the first without a readable `?fromStep=`. */
export function returnStep(url: CookAddress): number {
	const raw = url.searchParams.get('fromStep') ?? '';
	return /^\d{1,4}$/.test(raw) ? Number(raw) - 1 : 0;
}

function isTimer(v: unknown): v is Timer {
	if (typeof v !== 'object' || v === null) {
		return false;
	}
	const t = v as Record<string, unknown>;
	const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x);
	return (
		typeof t.id === 'string' &&
		typeof t.recipeId === 'string' &&
		typeof t.slug === 'string' &&
		typeof t.recipeTitle === 'string' &&
		num(t.step) &&
		typeof t.phrase === 'string' &&
		num(t.seconds) &&
		(t.state === 'running' || t.state === 'paused' || t.state === 'ringing') &&
		(t.endsAt === null || num(t.endsAt)) &&
		(t.remainingMs === null || num(t.remainingMs)) &&
		(t.alarmId === undefined || typeof t.alarmId === 'string') &&
		(t.from === undefined || typeof t.from === 'string') &&
		(t.fromStep === undefined || num(t.fromStep)) &&
		(t.amount === undefined || num(t.amount))
	);
}

export function parseTimers(raw: string | null): Timer[] {
	if (raw === null) {
		return [];
	}
	try {
		const parsed: unknown = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed.filter(isTimer) : [];
	} catch {
		return [];
	}
}

/** "1:03:12", "14:20", "0:05": rounded up to whole seconds. */
export function formatClock(ms: number): string {
	const total = Math.max(0, Math.ceil(ms / 1000));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	const ss = String(s).padStart(2, '0');
	return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function clampStep(step: number, count: number, first = 0): number {
	return Math.max(first, Math.min(step, count - 1));
}

/**
 * The step index a cook-mode `?step=N` (1-based) opens: clamped, or the first
 * one when missing or malformed. `first` is -1 where a screen comes before
 * step 1, which `?step=0` names.
 */
export function stepFromParam(param: string | null, count: number, first = 0): number {
	const n = Number.parseInt(param ?? '', 10);
	return Number.isFinite(n) ? clampStep(n - 1, count, first) : first;
}
