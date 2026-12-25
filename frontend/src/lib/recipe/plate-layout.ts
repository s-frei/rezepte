/**
 * The natural widths of the search plate's cells, measured from a copy of
 * the real controls: the field with its placeholder, its comfortable least
 * width (`line`), the tools at each fold (their
 * cells' padding and rules included), the card size and the scope (0
 * while the plate has none).
 */
export type PlateWidths = {
	field: number;
	line: number;
	tools: [number, number, number, number];
	size: number;
	scope: number;
};

export type PlateLayout = { fold: 0 | 1 | 2 | 3; lines: 1 | 2 };

/**
 * How far the plate folds in `room` px: 0 shows every label, 1 shows the
 * sort as its icon, 2 Filters too, 3 moves the sort into the filter panel.
 * The sort's label shows as long as the field keeps its placeholder beside
 * it; once folded the field keeps `line`. When even fold 3 leaves it less,
 * the scope and the card size take a line of their own.
 */
export function plateLayout(room: number, w: PlateWidths): PlateLayout {
	const rest = room - w.scope - w.size;
	for (const fold of [0, 1, 2, 3] as const) {
		if ((fold ? w.line : w.field) + w.tools[fold] <= rest) return { fold, lines: 1 };
	}
	return { fold: 3, lines: 2 };
}
