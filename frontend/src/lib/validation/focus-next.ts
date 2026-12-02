import type { FormValidation } from './form-state.svelte';
import { reveal } from './reveal';

// The field the last jump landed on: pressing "Next" moves the focus to the
// bar's button, so the field holding the focus is not always there to say
// where the last jump went.
let jumped: HTMLElement | null = null;

/**
 * The jump bar's "Next": focuses the error after the field holding the focus
 * (or after the one the last jump landed on), cycling, by the element id
 * `ids` gives each form key; the first when neither is an error any more.
 * The field comes into view with its bubble (`reveal`).
 */
export function focusNext<K extends string>(v: FormValidation<K>, ids: Record<K, string>): void {
	const fields = v.submit().map((k) => document.getElementById(ids[k]));
	if (fields.length === 0) return;
	let at = fields.findIndex((el) => el?.contains(document.activeElement));
	if (at < 0) at = fields.findIndex((el) => el !== null && el === jumped);
	jumped = fields[(at + 1) % fields.length];
	if (jumped) reveal(jumped);
}
