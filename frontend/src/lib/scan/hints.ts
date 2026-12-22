import type { AiHint } from '#lib/api/refine.js';
import { m } from '#lib/paraglide/messages.js';

/** A hint in the member's words: checkable, never a score. */
export const hintText = (hint: AiHint): string =>
	({
		unreadable: m.ai_hint_unreadable,
		estimated: m.ai_hint_estimated,
		linked_name: m.ai_hint_linked_name,
		linked_amount: m.ai_hint_linked_amount
	})[hint]();
