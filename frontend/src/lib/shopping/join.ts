import type { ShoppingItem } from '#lib/api/shopping.js';
import { typedQuantity } from '#lib/recipe/format.js';
import {
	isWholeNeed,
	needParts,
	sameNeed,
	servingsLabel,
	shown,
	wholeLabel
} from '#lib/recipe/links.js';
import { roundScaled, scaleQuantity } from '#lib/recipe/scale.js';
import { m } from '#lib/paraglide/messages.js';
import { bought } from './need.js';
import { amountsText, type Amount } from './rows.js';

/** An ingredient of a linked recipe, its amount for one batch. */
export type GroupLine = Amount & {
	/** Its `pickKey` in the linked recipe. */
	key: string;
	name: string;
	note?: string | null;
	/** The plan's household always has it. */
	staple?: boolean;
};

/** A linked recipe's block on the chosen list. */
export type ListBlock = {
	need: number;
	/** `need` is the number of one recipe's line. */
	typed?: boolean;
	whole: boolean;
	/** Servings one recipe made when it was added; `need` counts in them. */
	base: number;
	/** What one recipe makes today, in the same servings. */
	batch: number;
	/** The items it has, by the `key` of their line; amounts for what is bought now. */
	items: Record<string, (Pick<ShoppingItem, 'checked'> & Amount) | undefined>;
};

/** What adding a linked recipe does to a list, as an add dialog shows it. */
export type Join = {
	/** The block covers it already: nothing is added, the tick only counts the recipe in. */
	enough: boolean;
	/** What the add makes of a block that only grows, for the toast after it: "16 servings". */
	grows: string | null;
	/** How much it is about, in two lines at most of parts that a dot joins. */
	says: string[][];
	/** The ingredients with the amount the add puts on the list; none when there is enough. */
	lines: (GroupLine & {
		amount: string;
		/** On the block already, where it grows with it: it cannot be left out by itself. */
		locked: boolean;
		/** Ticked off on the list: it stays so where the list asks for no more of it, else it opens again. */
		ticked: 'stays' | 'opens' | null;
	})[];
	/** The keys of the lines that go on the list. */
	picked: Set<string>;
	/** The switch to whole recipes; null where it makes no difference or the list decided. */
	wholeSwitch: string | null;
	/** Bought as whole recipes because the dialog asks for it. */
	whole: boolean;
};

/** An amount as a list shows it: "667 g" for ⅔ of a kilo, whole pieces. */
export const listAmount = (amount: Amount, from: number, to: number): string => {
	const { quantity, unit, typed } = amount;
	if (quantity === null) return unit ?? '';
	const scaled = roundScaled(scaleQuantity(quantity, from, to), unit);
	return amountsText([
		from === to ? { ...amount, typed: typed ?? true } : { ...amount, quantity: scaled }
	]);
};

/**
 * What a tap adds of a linked recipe when `need` servings of it join `block`,
 * or start one. The service decides the same way (`addLinked` in
 * service/internal/shopping/linked.go).
 */
export function join(
	all: GroupLine[],
	picks: ReadonlySet<string>,
	need: number,
	batch: number,
	wantsWhole: boolean,
	block?: ListBlock,
	/** `need` is a number somebody typed. */
	typed = false
): Join {
	// The block counts in the servings, and rounds to the recipes, of when it was added.
	const base = block?.base ?? batch;
	const rate = block ? block.batch / batch : 1;
	const buys = (servings: number, whole: boolean) => bought(servings * rate, base, whole) / rate;
	const had = block ? block.need / rate : 0;
	const total = had + need;
	const before = block ? buys(had, block.whole) : 0;
	const isWhole = isWholeNeed(total * rate, base);
	const choice = !block?.whole && !isWhole;
	const whole = choice && wantsWhole;
	const after = buys(total, whole || !!block?.whole);
	/** An item as the list shows it: as typed while the block holds one recipe. */
	const held = (item: Amount) => ({ ...item, typed: before === batch });
	const enough = !!block?.whole && after === before;

	let says = [needParts(need, batch, whole, typed)];
	const have = servingsLabel(after);
	const used = shown(total);
	if (enough) says = [[m.link_enough(), m.link_enough_used({ need: used, have: shown(after) })]];
	else if (block) {
		says = [
			[m.link_grows()],
			[
				isWhole || !(whole || block.whole)
					? m.link_then({
							have,
							// Nothing but one line's servings: they read as that line does.
							servings:
								typed && sameNeed(after - before, need)
									? typedQuantity(need, null)
									: shown(after - before)
						})
					: m.link_then_used({ have, used })
			]
		];
	}
	const off = picks.size === 0;
	if (off)
		says = [
			[m.link_off()],
			...(block ? [[m.link_has({ have: servingsLabel(before, block.typed) })]] : [])
		];

	/** An item's amount for `to` servings: by its own when the recipe changed since. */
	const itemAmount = (line: GroupLine, item: Amount, to: number) =>
		listAmount(line, batch, before) === listAmount(held(item), 1, 1)
			? listAmount(line, batch, to)
			: listAmount(item, before, to);
	const lines = enough
		? []
		: all.map((line): Join['lines'][number] => {
				const item = block?.items[line.key];
				const more = item && itemAmount(line, item, after) !== listAmount(held(item), 1, 1);
				return {
					...line,
					locked: !!item,
					ticked: item?.checked && !off ? (more ? 'opens' : 'stays') : null,
					amount: item ? itemAmount(line, item, after - before) : listAmount(line, batch, after)
				};
			});
	return {
		enough,
		says,
		lines,
		picked: new Set(lines.filter((l) => !off && (l.locked || picks.has(l.key))).map((l) => l.key)),
		grows: block && !enough && !off ? have : null,
		wholeSwitch: choice && !off ? wholeLabel(total, batch) : null,
		whole
	};
}
