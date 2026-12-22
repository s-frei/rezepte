import type {
	Ingredient,
	IngredientGroup,
	LinkedContent,
	LinkedRecipe,
	LinkForm,
	RecipeRef,
	Step
} from '#lib/api/recipes.js';
import { m } from '#lib/paraglide/messages.js';
import { joinNames } from '../user/holders';
import {
	formatQuantity,
	formatServings,
	readAs,
	servingsUnit,
	tidy,
	typedQuantity
} from './format';
import { firstWordMatch } from './references';
import { readFor, roundScaled, scaleQuantity } from './scale';
import { clampServings } from './servings';

/** How a line links another recipe; `recipe` is null once that recipe was deleted. */
export type Link<T = LinkedContent> = { recipe: T | null; form: LinkForm };

/**
 * The link of a line, null for a plain one. A recipe missing from `linked`
 * was not given to the caller, which is not the same as deleted: the line
 * then reads as a plain one.
 */
export function linkOf<T extends { id: string }>(ing: Ingredient, linked: T[]): Link<T> | null {
	if (!ing.linkedAs) return null;
	if (!ing.linkedRecipeId) return { recipe: null, form: ing.linkedAs };
	const recipe = linked.find((r) => r.id === ing.linkedRecipeId);
	return recipe ? { recipe, form: ing.linkedAs } : null;
}

/** What the line is called: its recipe's current title, else the name it was stored with. */
export const linkTitle = (ing: Ingredient, link: Link<Pick<RecipeRef, 'title'>> | null): string =>
	link?.recipe?.title ?? ing.name;

/**
 * Servings of `linked` the line needs while the recipe that links it, written
 * for `from` servings, is shown for `to`. May be a fraction.
 */
export function linkedServings(
	ing: Ingredient,
	linked: Pick<LinkedRecipe, 'servings'>,
	from: number,
	to: number
): number {
	const quantity = ing.quantity ?? 0;
	return scaleQuantity(
		ing.linkedAs === 'recipes' ? quantity * linked.servings : quantity,
		from,
		to
	);
}

/**
 * The servings of `linked` all of a recipe's lines need together: a dough
 * for the base and the lid is made once, for both.
 */
export function neededServings(
	groups: IngredientGroup[],
	linked: Pick<LinkedRecipe, 'id' | 'servings'>,
	from: number,
	to: number
): number {
	return groups
		.flatMap((group) => group.ingredients)
		.filter((ing) => ing.linkedRecipeId === linked.id)
		.reduce((sum, ing) => sum + linkedServings(ing, linked, from, to), 0);
}

/** The word after a line's scaled amount: "×", "serving" or "servings" of a linked one, else the unit it reads in. */
export function lineUnit(
	ing: Pick<Ingredient, 'quantity' | 'unit' | 'linkedAs'>,
	from: number,
	to: number
): string {
	if (!ing.linkedAs) return readFor(ing.quantity, ing.unit, from, to)?.unit ?? ing.unit ?? '';
	if (ing.linkedAs === 'recipes') return '×';
	return servingsUnit(scaleQuantity(ing.quantity ?? 0, from, to), from === to);
}

/** A line's scaled amount with its unit, "1 ×" or "2 servings" on a linked one; empty without a number. */
export function linkAmount(ing: Ingredient, from: number, to: number): string {
	const amount = readFor(ing.quantity, ing.unit, from, to)?.text;
	const gap = ing.linkedAs === 'servings' ? '\u00a0' : ' ';
	return amount ? `${amount}${gap}${lineUnit(ing, from, to)}`.trim() : '';
}

/** As much of a linked recipe as a step's words need. */
export type Batch = Pick<LinkedRecipe, 'id' | 'title' | 'servings'> & { steps?: Step[] };

/**
 * The amount a step shows behind a line's name: the line's own, but servings
 * for "×", which means nothing in a sentence. A deleted recipe has no batch
 * to count in and keeps "×".
 */
export function stepAmount(ing: Ingredient, recipe: Batch | null, from: number, to: number) {
	return recipe && ing.linkedAs === 'recipes'
		? servingsLabel(linkedServings(ing, recipe, from, to))
		: linkAmount(ing, from, to);
}

/** `linkAmount`, or the bare unit of a line without a number: "pinch". */
export const lineAmount = (ing: Ingredient, from: number, to: number): string =>
	linkAmount(ing, from, to) || (ing.unit ?? '');

type Group = Pick<IngredientGroup, 'name'>;

/** The words of a step that reference the line, by group and name. */
const wordsFor = (step: Step, group: Group, ing: Ingredient): string[] =>
	step.references
		.filter(
			(ref) => ref.ingredientName === ing.name && (ref.groupName ?? null) === (group.name ?? null)
		)
		.map((ref) => ref.word);

type Linking<T extends { id: string }> = {
	ingredientGroups: IngredientGroup[];
	steps: Step[];
	linkedRecipes: T[];
};

/** A linked line, the steps that name it, and how far into the first one's text; Infinity without one. */
type Named<T> = { linked: T; line: Ingredient; atSteps: number[]; from: number };

/**
 * The lines that link a recipe by the first step that names one, then its
 * place in that step's sentence, then the list. Those no step names stand at
 * `unnamed`.
 */
function linkedLines<T extends { id: string }>(
	{ ingredientGroups, steps, linkedRecipes }: Linking<T>,
	unnamed: number
): Named<T>[] {
	return (
		ingredientGroups
			.flatMap((group) =>
				group.ingredients.flatMap((line): Named<T>[] => {
					const linked = linkOf(line, linkedRecipes)?.recipe;
					if (!linked) return [];
					const words = steps.map((step) => wordsFor(step, group, line));
					const atSteps = words.flatMap((some, index) => (some.length ? [index] : []));
					const [at] = atSteps;
					const mentions = (words[at] ?? []).map(
						(word) => firstWordMatch(steps[at].text, word)?.from ?? Infinity
					);
					return [{ linked, line, atSteps, from: Math.min(...mentions) }];
				})
			)
			// Two Infinities differ by NaN and are equal, which keeps the list's order.
			.sort((a, b) => (a.atSteps[0] ?? unnamed) - (b.atSteps[0] ?? unnamed) || a.from - b.from || 0)
	);
}

/**
 * Where the method unfolds the steps of linked recipes: under the first step
 * that names a line of theirs, or before step 1 (`at` null) when none does.
 * Lines that link one recipe in one place share it. Those of one step stand
 * as its sentence names them.
 */
export function linkedPlaces(recipe: Linking<LinkedContent>) {
	const places: { recipe: LinkedContent; at: number | null; lines: Ingredient[] }[] = [];
	for (const { linked, line, atSteps } of linkedLines(recipe, -1)) {
		if (!linked.steps.length) continue;
		const at = atSteps[0] ?? null;
		const same = places.find((one) => one.at === at && one.recipe === linked);
		if (same) same.lines.push(line);
		else places.push({ recipe: linked, at, lines: [line] });
	}
	return places;
}

/** Steps by number, "Step 2" or "Steps 1 and 3", in the caller's words; null for none. */
export function stepsText(
	steps: number[],
	one: (at: { number: number }) => string,
	many: (at: { numbers: string }) => string
): string | null {
	if (steps.length === 0) return null;
	return steps.length === 1
		? one({ number: steps[0] + 1 })
		: many({ numbers: joinNames(steps.map((step) => String(step + 1))) });
}

/**
 * The recipes a recipe links in the order a cook needs them: by the first
 * step that names one and its place in that step's sentence, then those no
 * step names, in the list's order. One
 * linked twice stands once, where it is needed first, with the steps of all
 * its lines.
 */
export function linkedOrder(
	recipe: Linking<LinkedRecipe>
): { linked: LinkedRecipe; atSteps: number[] }[] {
	const lines = linkedLines(recipe, Infinity);
	return [...new Set(lines.map((line) => line.linked))].map((linked) => {
		const all = lines.filter((line) => line.linked === linked).flatMap((line) => line.atSteps);
		return { linked, atSteps: [...new Set(all)].sort((a, b) => a - b) };
	});
}

/** Servings or recipes as they read: rounded like any scaled amount. */
export const shown = (n: number) => formatQuantity(roundScaled(n, null), null);

/** The recipes one may link; the service refuses more (`MaxLinks` in service/internal/recipe/links.go). */
export const MAX_LINKS = 20;

/** "1 serving", "½ serving", "2 servings" of a linked recipe, rounded as it reads; a `typed` amount keeps its number. */
export const servingsLabel = (amount: number, typed = false): string =>
	typed
		? `${typedQuantity(amount, null)}\u00a0${servingsUnit(amount, true)}`
		: formatServings(roundScaled(amount, null));

/** The number `servingsLabel` reads out. */
export const readServings = (amount: number, typed = false): number =>
	amount === 0 ? 0 : typed ? tidy(amount, 2) : readAs(roundScaled(amount, null));

/**
 * What `asked` servings come to, read against the need as its line shows it:
 * the servings to send, since the service counts from the exact need, and how
 * many of those are beyond it.
 */
export function beyondNeed(asked: number, need: number, typed = false) {
	const over = Math.max(0, Math.floor(asked - readServings(need, typed) + 1e-6));
	const servings = clampServings(Math.ceil(need - 1e-6) + over);
	return { servings, beyond: Math.max(0, Math.floor(servings - need + 1e-6)) };
}

/** Whether `neededServings` is the servings one line asks for, as somebody typed them. */
export function needIsTyped(
	groups: IngredientGroup[],
	linked: Pick<LinkedRecipe, 'id'>,
	from: number,
	to: number
): boolean {
	const lines = groups.flatMap((g) => g.ingredients).filter((i) => i.linkedRecipeId === linked.id);
	return from === to && lines.length === 1 && lines[0].linkedAs === 'servings';
}

/**
 * An amount of a recipe against its own servings, always naming servings:
 * "1 of 3 servings" of a part, "3 servings" of all of it, and past that
 * "4 servings · 1 ⅓ recipes". What reads as all of it is all of it. An amount
 * as `typed` keeps its number: "2.6 of 6 servings".
 */
export function amountLabel(amount: number, batch: number, typed = false): string {
	const reads = typed ? typedQuantity(amount, null) : shown(amount);
	const servings = servingsLabel(amount, typed);
	if (reads === shown(batch)) return servings;
	if (amount < batch) return m.link_amount_part({ amount: reads, servings: formatServings(batch) });
	const count = shown(amount / batch);
	return count === '1' ? servings : m.link_amount_over({ servings, count });
}

/** `amountLabel` beside the line that asks for it, without that line's own amount: "1 ⅓ recipes" beside "4 servings". */
export function amountBeside(
	line: string,
	amount: number,
	batch: number,
	typed = line.startsWith(typedQuantity(amount, null) + '\u00a0')
): string {
	const label = amountLabel(amount, batch, typed);
	if (label === line) return '';
	return line && label.startsWith(`${line} · `) ? label.slice(line.length + 3) : label;
}

/**
 * How much more than whole recipes still counts as whole. The editor stores
 * three decimals, so 1 of 7 servings as "×" is 0.143 and at 7 × reads 1.001
 * recipes. That error grows with the scale, so the slack is a share of the
 * count: 1 % covers any amount from a twentieth of a recipe up, and stays
 * under one serving in 99, the smallest real step (100 of 99 is two).
 */
const SLACK = 1.01;

/** Whether two amounts are one need, the same rounding aside. */
export const sameNeed = (a: number, b: number): boolean => a <= b * SLACK && b <= a * SLACK;

/** The servings of as many whole recipes as cover `need`. */
export function wholeServings(need: number, batch: number): number {
	const recipes = need / batch;
	const near = Math.round(recipes);
	return (recipes <= near * SLACK ? near : Math.ceil(recipes)) * batch;
}

/** Whether `need` is whole recipes, less than one part in a hundred aside. */
export const isWholeNeed = (need: number, batch: number): boolean =>
	need * SLACK >= wholeServings(need, batch);

/** Whether the needs come to the number of one recipe's line, which then reads as typed. */
export const typedNeed = (needs: { typed?: boolean }[]): boolean =>
	needs.length === 1 && !!needs[0].typed;

/**
 * What is bought of a recipe for `need` servings: the part needed, or with
 * `whole` all of it and how much of that is used. In parts for `DotLine`,
 * which breaks a narrow line between them. A `typed` need keeps its number.
 */
export function needParts(need: number, batch: number, whole: boolean, typed = false): string[] {
	const bought = wholeServings(need, batch);
	if (isWholeNeed(need, batch)) return [formatServings(bought)];
	return whole
		? [
				formatServings(bought),
				m.link_need_used({ need: typed ? typedQuantity(need, null) : shown(need) })
			]
		: amountLabel(need, batch, typed).split(' · ');
}

/** What the switch to whole recipes says: one, or several for a larger need. */
export const wholeLabel = (need: number, batch: number): string =>
	wholeServings(need, batch) > batch ? m.link_whole_many() : m.link_whole_one();

/**
 * Which recipes something is for: "for Mushroom tart", "for A and B", "for 3
 * recipes". One planned twice is named once, and no title is cut.
 */
export function forRecipes(all: string[]): string {
	const titles = [...new Set(all)];
	if (titles.length > 2) return m.link_for_many({ count: titles.length });
	if (titles.length < 2) return m.link_for_one({ a: titles[0] ?? '' });
	const [a, b] = titles;
	return m.link_for_two({ a, b });
}
