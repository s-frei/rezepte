import { describe, expect, it } from 'vitest';
import { plateLayout, type PlateWidths } from './plate-layout.js';

// Filters 110 or 50 as its icon, the sort 170 or 60 as its icon.
const widths: PlateWidths = {
	field: 270,
	line: 288,
	tools: [280, 170, 110, 50],
	size: 130,
	scope: 0
};
// Each fold's room: the tools beside the field and the card size.
const room = widths.tools.map(
	(tools, fold) => (fold ? widths.line : widths.field) + widths.size + tools
);

describe('plateLayout', () => {
	it('shows every label when there is room for all', () => {
		expect(plateLayout(2000, widths)).toEqual({ fold: 0, lines: 1 });
		expect(plateLayout(room[0], widths)).toEqual({ fold: 0, lines: 1 });
	});

	it('folds one level at a time as the room shrinks', () => {
		const seen: string[] = [];
		for (let r = room[0]; r >= room[3] - 40; r -= 1) {
			const { fold, lines } = plateLayout(r, widths);
			const step = `${lines}/${fold}`;
			if (seen.at(-1) !== step) seen.push(step);
		}
		expect(seen).toEqual(['1/0', '1/1', '1/2', '1/3', '2/3']);
		expect(plateLayout(room[1], widths).fold).toBe(1);
		expect(plateLayout(room[2], widths).fold).toBe(2);
		expect(plateLayout(room[3], widths).fold).toBe(3);
	});

	it('folds earlier for a longer sort label', () => {
		const longer = { ...widths, tools: [320, 170, 110, 50] as PlateWidths['tools'] };
		expect(plateLayout(room[0], longer).fold).toBe(1);
	});

	it('counts the scope as one more cell on the line', () => {
		const scoped = { ...widths, scope: 120 };
		expect(plateLayout(room[0], widths).fold).toBe(0);
		expect(plateLayout(room[0] + 120, scoped).fold).toBe(0);
		expect(plateLayout(room[0], scoped).fold).toBe(2);
		expect(plateLayout(room[3] + 119, scoped)).toEqual({ fold: 3, lines: 2 });
	});

	it('puts the card size on a line of its own below the last fold', () => {
		expect(plateLayout(room[3] - 1, widths)).toEqual({ fold: 3, lines: 2 });
		expect(plateLayout(320, widths)).toEqual({ fold: 3, lines: 2 });
	});
});
