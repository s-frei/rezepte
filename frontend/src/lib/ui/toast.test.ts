import { expect, it } from 'vitest';
import { shortTitle } from './toast';

it('cuts a long title for a toast and leaves a short one', () => {
	expect(shortTitle('Suppen und Eintöpfe')).toBe('Suppen und Eintöpfe');
	expect(shortTitle('x'.repeat(32))).toBe('x'.repeat(32));
	expect(shortTitle('x'.repeat(33))).toBe(`${'x'.repeat(31)}…`);
	// No space before the ellipsis, and no emoji cut in half.
	expect(shortTitle('ab cdef', 4)).toBe('ab…');
	expect(shortTitle('🍲🍲🍲', 2)).toBe('🍲…');
});
