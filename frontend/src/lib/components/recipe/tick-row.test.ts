import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import TickRow from './TickRow.svelte';

const item = (name: string) => ({ name, key: name.toLowerCase() });
const noop = () => {};
const props = { ticked: [], ontoggle: noop, onclear: noop, ondone: noop };

// Clicking "+N more" needs a DOM, which the unit project lacks; the page's
// e2e covers it.
describe('TickRow', () => {
	it('names the resting group from outside it, and its label asks what it is', () => {
		const row = Array.from({ length: 14 }, (_, i) => item(`Item${i}`));
		const { body } = render(TickRow, { props: { ...props, row, focus: null } });
		const label = /id="([^"]+)" class="sr-only">Already at home</.exec(body)?.[1];
		expect(label).toBeTruthy();
		expect(body).toContain(`role="group" aria-labelledby="${label}"`);
		expect(body).toContain(', What is this?');
		// Every pill is there to measure: none is capped away.
		expect(body.match(/data-key=/g)).toHaveLength(14);
	});

	it('counts the ticks in the label', () => {
		const row = [item('Salz'), item('Senf')];
		const { body } = render(TickRow, {
			props: { ...props, row, ticked: [item('Salz')], focus: null }
		});
		expect(body).toContain(', 1 ticked');
		expect(body).not.toContain('What is this?');
	});

	it('says all is there for a focused card that misses nothing, without an empty group', () => {
		const { body } = render(TickRow, {
			props: { ...props, row: [], focus: { title: 'Potato salad', missing: [] } }
		});
		expect(body).toContain('All there for');
		expect(body).toContain('Potato salad');
		expect(body).not.toContain('role="group"');
	});
});
