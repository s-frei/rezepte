import { capQuery } from '#lib/recipe/query.js';

type Ask<T> = (
	params: { q: string; limit: number },
	init: RequestInit
) => Promise<{ items: T[]; total: number }>;

/** After the last key, as the palette and the meal plan have always waited. */
const DELAY = 150;

/**
 * A search over a list as one types: `ask` runs shortly after the last key,
 * the request for an older text aborted, so a slow answer never overwrites
 * a newer one. An empty text is asked like any other. `found` holds the last
 * answer, for the text in `answered`; while the typed text has no answer
 * yet, `pending` holds and `found` keeps the older one, so a list can stay
 * put between keys. Nothing runs until `query` is first set, and `stop()`
 * drops what is under way. A failed search answers with nothing found and
 * `failed`, for the caller to say so.
 */
export class LiveSearch<T> {
	#query = $state('');
	/** The items of the last answer. */
	found = $state<T[]>([]);
	/** The trimmed text `found` answers; null before the first answer. */
	answered = $state<string | null>(null);
	/** How many items match; more than `found` holds when the limit cut it off. */
	total = $state(0);
	/** Why the last answer was none; null after an answer, also an empty one. */
	error = $state.raw<unknown>(null);
	#ask: Ask<T>;
	#limit: number;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#controller: AbortController | undefined;

	constructor(ask: Ask<T>, opts: { limit: number }) {
		this.#ask = ask;
		this.#limit = opts.limit;
	}

	get query(): string {
		return this.#query;
	}

	set query(text: string) {
		this.#query = text;
		this.#send(text.trim());
	}

	/** The last answer was an error, not an empty result. */
	get failed(): boolean {
		return this.error !== null;
	}

	/** The typed text has no answer yet. */
	get pending(): boolean {
		return this.answered !== this.#query.trim();
	}

	/** Asks once more after a failure, as if for the first time. */
	retry(): void {
		this.error = null;
		this.answered = null;
		this.#send(this.#query.trim());
	}

	/** Drops the request under way and the answers, for the next opening. */
	stop(): void {
		clearTimeout(this.#timer);
		this.#controller?.abort();
		this.#query = '';
		this.found = [];
		this.total = 0;
		this.error = null;
		this.answered = null;
	}

	#send(text: string) {
		clearTimeout(this.#timer);
		this.#controller?.abort();
		const controller = new AbortController();
		this.#controller = controller;
		this.#timer = setTimeout(async () => {
			let answer: { items: T[]; total: number } | null = null;
			let failure: unknown = null;
			try {
				// A longer text reads only what the search can take.
				answer = await this.#ask(
					{ q: capQuery(text), limit: this.#limit },
					{ signal: controller.signal }
				);
			} catch (error) {
				if (error instanceof DOMException && error.name === 'AbortError') return;
				failure = error;
			}
			if (controller.signal.aborted) return;
			this.found = answer?.items ?? [];
			this.total = answer?.total ?? 0;
			this.error = failure;
			this.answered = text;
		}, DELAY);
	}
}
