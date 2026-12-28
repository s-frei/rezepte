import { untrack } from 'svelte';
import { withinLimit } from '#lib/abort.js';
import { ApiError, isSignedOut } from '#lib/api/client.js';
import { keep } from '#lib/keep.js';
import { follow } from '#lib/live.js';

/**
 * A shared thing on a page - a shopping list, a meal plan's week - and the
 * rules for changing it.
 *
 * Changes race: two quick taps send two requests, and their answers may
 * arrive in either order. Every change takes the next local turn and only the
 * newest one's answer replaces the value; an older answer is dropped. So is an
 * answer older than the value shown (a lower server `revision`): a refetch can
 * land before a slow change's answer that it already contains. Answers for
 * another `key` (another list or plan, another week) are dropped too - the page
 * stays mounted when one links to the next or the pager moves on, so the turn
 * moves on with each load as well.
 *
 * The value is never changed in place: a field written into it would not
 * reach the page. An optimistic step assigns a changed copy, and an answer
 * keeps the objects of the entries it leaves as they were (`keep`).
 */
export abstract class LiveState<T extends { id: string; revision: number }> {
	// Raw: every change replaces the value whole, and a deep proxy would put a
	// trap under each field a page reads - a long list reads tens of thousands a tick.
	value = $state.raw<T>() as T;
	#rev = 0;

	/** `onfail` is the page's own error handling (toast, redirect when the thing is gone). */
	constructor(
		initial: T,
		public onfail: (error: unknown) => void
	) {
		this.value = initial;
	}

	/** Fetches the value as shown now. */
	protected abstract fetch(): Promise<T>;
	/** The events stream of the thing with `id`. */
	protected abstract eventsUrl(id: string): string;
	/** What an answer must share with the shown value to replace it. */
	protected key(value: T): string {
		return value.id;
	}
	/** A refetched value replaces the shown one. */
	protected take(answer: T) {
		this.value = keep(this.value, answer);
	}

	/**
	 * Ties the state to its page, called while the page sets up: every later
	 * load replaces the value, and a member's change refetches it. Only the id
	 * reopens the stream: a reload of the same thing (or another week of it)
	 * must not.
	 */
	connect(data: () => T) {
		$effect.pre(() => this.load(data()));
		const id = $derived(data().id);
		$effect(() => follow(this.eventsUrl(id), (revision) => void this.follow(revision)));
	}

	/** A new page load: its value replaces the current one and outranks answers in flight. */
	load(next: T) {
		this.#rev++;
		// Untracked: `connect` loads in an effect, which must follow the page's data
		// alone, or each change of the value would put the loaded one back.
		const shown = untrack(() => this.value);
		// Another list, plan or week waits for no read of the one before.
		if (this.key(next) !== this.key(shown)) this.#reading = null;
		this.value = keep(shown, next);
	}

	#current(answer: T, mine: number) {
		return (
			mine === this.#rev &&
			this.key(answer) === this.key(this.value) &&
			answer.revision >= this.value.revision
		);
	}

	/**
	 * A live event: refetches unless the page shows that revision already, as
	 * after its own change (whose answer carried it). No revision always refetches.
	 */
	follow(revision?: number) {
		if (revision !== undefined && revision <= this.value.revision) return;
		return this.refresh(revision);
	}

	/** The read in flight, and the newest revision asked for while it runs (-1: none). */
	#reading: Promise<void> | null = null;
	#asked = -1;

	/**
	 * Refetches unless a newer change has started meanwhile (its answer will
	 * do). One read at a time: events that arrive while it runs (a member
	 * ticking down a list over a slow line) do not each start their own, and
	 * one more follows only if its answer is older than what they announced.
	 * A read that hangs holds them up for `READ_LIMIT_MS` at most.
	 * Only a gone thing or a lost session reaches `onfail`; any other
	 * failure passes quietly, since the next event or reconnect retries.
	 */
	refresh(revision = Infinity): Promise<void> {
		if (this.#reading) {
			this.#asked = Math.max(this.#asked, revision);
			return this.#reading;
		}
		// False once `load` let go of this read for another key.
		const mine = () => this.#reading === reading;
		const reading: Promise<void> = (async () => {
			do {
				this.#asked = -1;
				await withinLimit(this.#read());
			} while (mine() && this.#asked > this.value.revision);
		})().finally(() => {
			if (mine()) this.#reading = null;
		});
		return (this.#reading = reading);
	}

	async #read() {
		const mine = this.#rev;
		try {
			const answer = await this.fetch();
			if (this.#current(answer, mine)) this.take(answer);
		} catch (error) {
			if ((error instanceof ApiError && error.status === 404) || isSignedOut(error))
				this.onfail(error);
		}
	}

	/**
	 * Takes the server's answer as the new value when it is still the newest;
	 * false (and `onfail`, or the caller's own) when the request failed. A
	 * failed change undoes its own optimistic step (`revert`) only while
	 * nothing newer was sent; otherwise the value is refetched, since undoing
	 * locally would also undo the newer change.
	 */
	async apply(request: Promise<T>, revert?: () => T, onfail = this.onfail): Promise<boolean> {
		const mine = ++this.#rev;
		const key = this.key(this.value);
		try {
			const answer = await request;
			if (this.#current(answer, mine)) this.value = keep(this.value, answer);
			return true;
		} catch (error) {
			onfail(error);
			if (key !== this.key(this.value)) return false;
			if (mine !== this.#rev) void this.refresh();
			else if (revert) this.value = revert();
			return false;
		}
	}
}
