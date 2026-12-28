import { untrack } from 'svelte';
import { invalidateAll } from '$app/navigation';
import { withinLimit } from '#lib/abort.js';
import { listPlans } from '#lib/api/mealplan.js';
import { listShoppingLists } from '#lib/api/shopping.js';
import { m } from '#lib/paraglide/messages.js';

/** "1 invitation", "3 invitations": the screen-reader text of a dot. */
export const invitationsLabel = (count: number) =>
	count === 1 ? m.nav_lists_invitations_one() : m.nav_lists_invitations({ count });

type Kind = 'lists' | 'plans';

/** Whose counts these are. */
let whose = '';
/** The counts on their way, or brought this moment by the overview that mounts beside the shell. */
const held: Record<Kind, boolean> = { lists: false, plans: false };
/** Ends the reads on their way once the tab hides. */
let asking = new AbortController();
/** The latest read or overview load of each count: an older answer arriving after it is not the truth. */
const newest: Record<Kind, number> = { lists: 0, plans: 0 };
/** The counts an overview on the page reads again by itself whenever the reader comes back. */
const byPage: Record<Kind, boolean> = { lists: false, plans: false };

/**
 * How many invitations wait for an answer, to lists and to plans: the place's
 * dot counts both, the Lists and Plans segments each their own.
 */
export const invitations = $state({
	lists: 0,
	plans: 0,
	get count() {
		return invitations.lists + invitations.plans;
	},
	/**
	 * Reads the counts of `user`: no stream carries an invitation, so a new
	 * shell and every return to the tab ask, and the dot is never late. Not a
	 * count the page's overview loads in the same moment or rereads itself, and
	 * not one still on its way, which holds a second look up for `READ_LIMIT_MS`
	 * at most, or until the tab hides (`hid`). A failed half leaves its count as
	 * it was.
	 */
	async look(user: string) {
		if (whose && user !== whose) held.lists = held.plans = false;
		whose = user;
		const { signal } = asking;
		const take = async (kind: Kind, read: () => Promise<{ invitations: unknown[] }>) => {
			if (byPage[kind] || held[kind]) return;
			held[kind] = true;
			const mine = ++newest[kind];
			await withinLimit(
				read().then(
					(answer) => {
						if (user === whose && mine === newest[kind])
							invitations[kind] = answer.invitations.length;
					},
					() => {} // The count stays; the next return asks again.
				)
			);
			if (user === whose && mine === newest[kind]) held[kind] = false;
		};
		await Promise.all([
			take('lists', () => listShoppingLists({}, signal)),
			take('plans', () => listPlans(signal))
		]);
	},
	/**
	 * The tab went to the background: what is on its way may have been answered
	 * before an invitation that comes while the reader is away, so the return
	 * waits for none of it, and it frees its connection.
	 */
	hid() {
		held.lists = held.plans = false;
		asking.abort();
		asking = new AbortController();
	},
	/** A count an overview's load brought: the shell that mounts with it asks for no second one. */
	took(kind: Kind, count: number) {
		invitations[kind] = count;
		newest[kind]++;
		held[kind] = true;
		setTimeout(() => (held[kind] = false));
	},
	get label() {
		return invitationsLabel(invitations.count);
	}
});

/**
 * An overview's invitation cards, for a component's script: the last read's
 * ones minus those answered here since. Answered ones go at once, before the
 * next read; each read starts afresh, since the server knows the answers
 * then and a new invitation to the same list or plan counts again. The
 * shell's count follows the cards, so a shell that mounts with them reads none
 * of its own; when it moves on its own (the tab came back) the page reads
 * again. `rereads`: the page reads again by itself on every return, and the
 * shell leaves the count to it. A read that failed or signed out counts
 * nothing either way.
 */
export function trackInvitations<T>(
	read: () => { invitations: T[]; failed?: boolean; signedOut?: boolean },
	kind: Kind,
	idOf: (invitation: T) => string,
	rereads = false
) {
	let answered = $derived.by(() => {
		void read();
		return [] as string[];
	});
	const invited = $derived(read().invitations.filter((i) => !answered.includes(idOf(i))));
	const usable = () => !read().failed && !read().signedOut;
	// Before the shell's own effects: the count the load brought is read.
	$effect.pre(() => {
		if (usable()) invitations.took(kind, invited.length);
	});
	$effect(() => {
		if (!rereads) return;
		byPage[kind] = true;
		return () => {
			byPage[kind] = false;
		};
	});
	$effect(() => {
		if (usable() && invitations[kind] !== untrack(() => invited.length)) void invalidateAll();
	});
	return {
		get invited() {
			return invited;
		},
		answer(id: string) {
			answered = [...answered, id];
		}
	};
}
