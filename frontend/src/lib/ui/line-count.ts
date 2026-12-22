/**
 * The top and bottom of every line of a paragraph, from the paragraph's own
 * top. A chip counts with its whole box: one that is taller than the line
 * makes the line taller, one that wraps inside itself is one line.
 */
export function lineBoxes(paragraph: HTMLElement): { top: number; bottom: number }[] {
	const height = parseFloat(getComputedStyle(paragraph).lineHeight);
	const origin = paragraph.getBoundingClientRect().top;
	const boxes: { top: number; bottom: number }[] = [];
	const texts = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
	const range = document.createRange();
	while (texts.nextNode()) {
		if (texts.currentNode.parentElement?.closest('[data-time]')) continue;
		range.selectNodeContents(texts.currentNode);
		for (const { top, bottom, width } of range.getClientRects()) {
			const middle = (top + bottom) / 2;
			if (width > 0) boxes.push({ top: middle - height / 2, bottom: middle + height / 2 });
		}
	}
	for (const chip of paragraph.querySelectorAll('[data-time], [data-recipe-chip]'))
		boxes.push(...[...chip.getClientRects()].map(({ top, bottom }) => ({ top, bottom })));
	const lines: { top: number; bottom: number }[] = [];
	for (const box of boxes.sort((a, b) => a.top - b.top)) {
		const line = lines.at(-1);
		// Chips on neighboring lines overlap by a hair, those of one line by far more.
		if (line && box.top < line.bottom - height / 3) line.bottom = Math.max(line.bottom, box.bottom);
		else lines.push({ ...box });
	}
	return lines.map(({ top, bottom }) => ({ top: top - origin, bottom: bottom - origin }));
}
