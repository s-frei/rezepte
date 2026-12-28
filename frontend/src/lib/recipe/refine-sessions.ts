import type { RefineSent } from './refine.svelte';
import type { ReviewMemory } from './refine-review';

// In a module of their own: the scan jobs, which every page of the shell
// loads, drop a session without the review's and the editor form's code.

/**
 * Per job id, what the member sent and their review so far, and whether
 * they left it for the wait (`atWait`). The editor session only: a reload
 * forgets it, and `sentFromJob` rebuilds the input.
 */
export const refineSessions = new Map<
	string,
	{ input?: RefineSent; review?: ReviewMemory; atWait?: boolean }
>();

/** Lets go of what was sent as `sent`: its pages' own previews. */
export function releaseSent(sent: RefineSent | undefined) {
	for (const page of sent?.pages ?? []) URL.revokeObjectURL(page.preview);
}

/** Forgets job `id`'s session, and with it the previews its sent pages own. */
export function dropSession(id: string) {
	releaseSent(refineSessions.get(id)?.input);
	refineSessions.delete(id);
}
