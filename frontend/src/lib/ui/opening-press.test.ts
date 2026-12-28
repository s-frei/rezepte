import { expect, it } from 'vitest';
import { isClick } from './opening-press';

const at = (clientX: number, clientY: number) => ({ clientX, clientY });

it('takes a press that trembles for a click and one that travels for a drag', () => {
	expect(isClick(at(100, 100), at(100, 100))).toBe(true);
	expect(isClick(at(100, 100), at(102, 99))).toBe(true);
	expect(isClick(at(100, 100), at(106, 107))).toBe(true);
	expect(isClick(at(100, 100), at(100, 110))).toBe(false);
	expect(isClick(at(100, 100), at(60, 100))).toBe(false);
});
