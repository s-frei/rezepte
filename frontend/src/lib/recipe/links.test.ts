import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ingredient, LinkedRecipe, Step } from '#lib/api/recipes.js';
import {
	amountBeside,
	amountLabel,
	beyondNeed,
	forRecipes,
	linkAmount,
	linkedOrder,
	linkedPlaces,
	linkedServings,
	linkOf,
	linkTitle,
	needIsTyped,
	neededServings,
	needParts,
	readServings,
	sameNeed,
	stepAmount,
	stepsText,
	wholeLabel
} from './links';
import { readFor } from './scale';

let locale: 'en' | 'de' = 'en';
vi.mock('#lib/paraglide/runtime.js', () => ({
	getLocale: () => locale,
	experimentalStaticLocale: undefined
}));
beforeEach(() => {
	locale = 'en';
});

const line = (over: Partial<Ingredient>): Ingredient => ({
	quantity: 1,
	unit: null,
	name: 'Line',
	note: null,
	...over
});

const linked = (over: Partial<LinkedRecipe>): LinkedRecipe => ({
	id: 'dough',
	slug: 'dough',
	title: 'Yeast dough',
	coverImageId: null,
	servings: 3,
	totalMinutes: null,
	ingredientGroups: [
		{ name: null, ingredients: [line({ quantity: 500, unit: 'g', name: 'Flour' })] }
	],
	steps: [],
	images: [],
	links: [],
	...over
});

const step = (text: string, ...names: string[]): Step => ({
	text,
	references: names.map((name) => ({ word: name, groupName: null, ingredientName: name })),
	times: []
});

const dough = linked({});
const oneServing = line({ name: 'Dough', linkedRecipeId: 'dough', linkedAs: 'servings' });
const oneBatch = line({ name: 'Mayo', linkedRecipeId: 'mayo', linkedAs: 'recipes' });
const flour = (need: number, batch = 3) => readFor(500, 'g', batch, need)?.text;

describe('linkOf', () => {
	it('is null for a plain line', () => {
		expect(linkOf(line({}), [dough])).toBeNull();
	});

	it('finds the recipe and keeps the form', () => {
		expect(linkOf(oneServing, [dough])).toEqual({ recipe: dough, form: 'servings' });
	});

	it('has no recipe once it was deleted', () => {
		expect(linkOf(line({ linkedAs: 'recipes' }), [dough])).toEqual({
			recipe: null,
			form: 'recipes'
		});
	});

	it('does not call a recipe deleted that the caller was never given', () => {
		expect(linkOf(oneServing, [])).toBeNull();
	});
});

describe('linkTitle', () => {
	it("is the recipe's current title, else the stored name", () => {
		expect(linkTitle(oneServing, linkOf(oneServing, [dough]))).toBe('Yeast dough');
		expect(linkTitle(oneServing, null)).toBe('Dough');
		expect(linkTitle(oneServing, { recipe: null, form: 'servings' })).toBe('Dough');
	});
});

describe('linkedServings', () => {
	it('counts servings as written and scales them', () => {
		expect(linkedServings(oneServing, dough, 1, 1)).toBe(1);
		expect(flour(linkedServings(oneServing, dough, 1, 1))).toBe('167');
		expect(linkedServings(oneServing, dough, 1, 2)).toBe(2);
		expect(flour(linkedServings(oneServing, dough, 1, 2))).toBe('333');
	});

	it('counts whole recipes in their current servings, so stored amounts stay exact', () => {
		for (const servings of [3, 4]) {
			const mayo = linked({ id: 'mayo', servings });
			expect(linkedServings(oneBatch, mayo, 2, 2)).toBe(servings);
			expect(readFor(1.1, 'g', servings, linkedServings(oneBatch, mayo, 2, 2))?.text).toBe('1.1');
		}
	});
});

describe('linkAmount', () => {
	it('reads as it was written, scaled', () => {
		expect(linkAmount(oneBatch, 2, 2)).toBe('1 ×');
		expect(linkAmount(oneBatch, 2, 4)).toBe('2 ×');
		expect(linkAmount(oneServing, 1, 1)).toBe('1 serving');
		expect(linkAmount(oneServing, 1, 2)).toBe('2 servings');
		expect(linkAmount(oneServing, 2, 1)).toBe('½ serving');
	});

	it('speaks German', () => {
		locale = 'de';
		expect(linkAmount(oneServing, 1, 1)).toBe('1 Portion');
		expect(linkAmount(oneServing, 1, 2)).toBe('2 Portionen');
	});
});

describe('linkedPlaces', () => {
	it('is the first step that references the line in its group', () => {
		const at = (group: string | null, ...steps: Step[]) =>
			linkedPlaces({
				ingredientGroups: [{ name: group, ingredients: [oneServing] }],
				steps,
				linkedRecipes: [linked({ steps: [step('Knead.')] })]
			})[0].at;
		const steps = [step('Rest.'), step('Roll the Dough.', 'Dough'), step('Fold Dough.', 'Dough')];
		expect(at(null, ...steps)).toBe(1);
		expect(at('Base', ...steps)).toBeNull();
		expect(at(null, step('Rest.'))).toBeNull();
	});

	it('has a recipe with steps once per place, with the lines that share it', () => {
		const base = line({ name: 'Base', linkedRecipeId: 'dough', linkedAs: 'servings' });
		const lid = { ...base, name: 'Lid' };
		const rim = { ...base, name: 'Rim' };
		const places = (...steps: Step[]) =>
			linkedPlaces({
				ingredientGroups: [{ name: null, ingredients: [base, lid, rim, line({})] }],
				steps,
				linkedRecipes: [{ ...dough, links: [], steps: made }]
			}).map(({ at, lines }) => [at, lines.map((l) => l.name)]);
		let made = [step('Knead.')];
		expect(places(step('Roll out the Base.', 'Base'), step('Add Lid, Rim.', 'Lid', 'Rim'))).toEqual(
			[
				[0, ['Base']],
				[1, ['Lid', 'Rim']]
			]
		);
		expect(places(step('Roll out the Base.', 'Base'))).toEqual([
			[null, ['Lid', 'Rim']],
			[0, ['Base']]
		]);
		expect(places()).toEqual([[null, ['Base', 'Lid', 'Rim']]]);
		made = [];
		expect(places()).toEqual([]);
	});

	it('has those of one step as its sentence names them', () => {
		const ids = ['custard', 'dough', 'glaze'];
		const at = linkedPlaces({
			ingredientGroups: [
				{
					name: null,
					ingredients: ids.map((id) => line({ name: id, linkedRecipeId: id, linkedAs: 'recipes' }))
				}
			],
			steps: [step('Fill the dough with custard.', 'custard', 'dough')],
			linkedRecipes: ids.map((id) => ({ ...linked({ id }), links: [], steps: [step('Mix.')] }))
		});
		expect(at.map(({ recipe, at }) => [recipe.id, at])).toEqual([
			['glaze', null],
			['dough', 0],
			['custard', 0]
		]);
	});
});

describe('linkedOrder', () => {
	const recipe = (names: string[], steps: Step[]) => ({
		linkedRecipes: names.map((name) => linked({ id: name, title: name })),
		ingredientGroups: [
			{
				name: null,
				ingredients: names.map((name) => line({ name, linkedRecipeId: name, linkedAs: 'recipes' }))
			}
		],
		steps
	});

	it('puts a recipe a step needs before one no step names', () => {
		const order = linkedOrder(recipe(['custard', 'dough'], [step('Roll dough.', 'dough')]));
		expect(order.map((o) => [o.linked.id, o.atSteps])).toEqual([
			['dough', [0]],
			['custard', []]
		]);
	});

	it('goes by step, then by the list', () => {
		const steps = [step('c', 'c'), step('-'), step('-'), step('a', 'a')];
		const order = linkedOrder(recipe(['a', 'b', 'c', 'd'], steps));
		expect(order.map((o) => o.linked.id)).toEqual(['c', 'a', 'b', 'd']);
	});

	it('goes by the sentence within a step', () => {
		const order = linkedOrder(recipe(['a', 'b', 'c'], [step('First c, then a.', 'a', 'c')]));
		expect(order.map((o) => o.linked.id)).toEqual(['c', 'a', 'b']);
	});

	it('names a recipe linked twice once, where it is needed first, with all its steps', () => {
		const twice = recipe(['a'], [step('x', 'later'), step('-'), step('y', 'a', 'later')]);
		twice.ingredientGroups[0].ingredients.push(
			line({ name: 'later', linkedRecipeId: 'a', linkedAs: 'servings' })
		);
		const order = linkedOrder(twice);
		expect(order.map((o) => [o.linked.id, o.atSteps])).toEqual([['a', [0, 2]]]);
	});
});

describe('amountBeside', () => {
	it('says nothing the line says already', () => {
		expect(amountBeside('3 servings', 3, 3)).toBe('');
		expect(amountBeside('1 ×', 3, 3)).toBe('3 servings');
		expect(amountBeside('1 serving', 1, 3)).toBe('1 of 3 servings');
		expect(amountBeside('4\u00a0servings', 4, 3)).toBe('1\u00a0⅓\u00a0recipes');
	});
});

describe('amountLabel', () => {
	it('says how much of a recipe an amount is', () => {
		expect(amountLabel(1, 3)).toBe('1 of 3 servings');
		expect(amountLabel(3, 3)).toBe('3 servings');
		expect(amountLabel(1, 1)).toBe('1 serving');
		expect(amountLabel(6, 3)).toBe('6 servings · 2\u00a0recipes');
		expect(amountLabel(4, 3)).toBe('4 servings · 1\u00a0⅓\u00a0recipes');
		expect(amountLabel(0.5, 3)).toBe('½ of 3 servings');
		expect(amountLabel(0.5, 1)).toBe('½ of 1 serving');
	});

	it('calls whole what reads as whole, and never says 0', () => {
		expect(amountLabel(3.05, 3)).toBe('3 servings');
		expect(amountLabel(2.9, 3)).toBe('3 servings');
		expect(amountLabel(21, 20)).toBe('21 servings');
		expect(amountLabel(11, 10)).toBe('11 servings · 1\u00a0⅛\u00a0recipes');
		expect(amountLabel(0.02, 3)).toBe('⅛ of 3 servings');
	});

	it('keeps the number of a typed amount', () => {
		expect(amountLabel(2.6, 6)).toBe('2\u00a0⅔ of 6\u00a0servings');
		expect(amountLabel(2.6, 6, true)).toBe('2.6 of 6\u00a0servings');
		expect(amountLabel(1.05, 1, true)).toBe('1.05\u00a0servings');
		expect(amountBeside('2.6\u00a0servings', 2.6, 6)).toBe('2.6 of 6\u00a0servings');
		expect(amountBeside('', 2.6, 6, true)).toBe('2.6 of 6\u00a0servings');
	});

	it('speaks German', () => {
		locale = 'de';
		expect(amountLabel(1, 3)).toBe('1 von 3 Portionen');
		expect(amountLabel(3, 3)).toBe('3 Portionen');
		expect(amountLabel(4, 3)).toBe('4 Portionen · 1\u00a0⅓\u00a0Rezepte');
		expect(amountLabel(8, 4)).toBe('8 Portionen · 2\u00a0Rezepte');
	});
});

describe('wholeLabel', () => {
	it('speaks of several only past the first', () => {
		expect(wholeLabel(1, 3)).toBe('Buy the whole recipe');
		expect(wholeLabel(3, 3)).toBe('Buy the whole recipe');
		expect(wholeLabel(4, 3)).toBe('Buy whole recipes');
	});
});

describe('needParts', () => {
	it('says what is needed, and what is bought when that is more', () => {
		expect(needParts(1, 3, false)).toEqual(['1 of 3 servings']);
		expect(needParts(0.5, 3, false)).toEqual(['½ of 3 servings']);
		expect(needParts(4, 3, false)).toEqual(['4 servings', '1\u00a0⅓\u00a0recipes']);
		expect(needParts(1, 3, true)).toEqual(['3 servings', '1 of them needed']);
		expect(needParts(4, 3, true)).toEqual(['6 servings', '4 of them needed']);
		expect(needParts(3, 3, true)).toEqual(['3 servings']);
		expect(needParts(6, 3, false)).toEqual(['6 servings']);
		expect(needParts(6.003, 3, true)).toEqual(['6 servings']);
		expect(needParts(2.997, 3, true)).toEqual(['3 servings']);
	});

	it('keeps the number of a typed amount', () => {
		expect(needParts(2.6, 6, false, true)).toEqual(['2.6 of 6\u00a0servings']);
		expect(needParts(2.6, 6, true, true)).toEqual(['6\u00a0servings', '2.6 of them needed']);
		expect(needParts(2.6, 6, false)).toEqual(['2\u00a0⅔ of 6\u00a0servings']);
	});
});

describe('forRecipes', () => {
	const long = 'Tarte levée gratinée – Brokkoli & Jambon';

	it('names one or two recipes and counts more', () => {
		expect(forRecipes(['Mushroom tart'])).toBe('for Mushroom tart');
		expect(forRecipes([long, 'Mushroom tart'])).toBe(`for ${long} and Mushroom tart`);
		expect(forRecipes(['a', 'b', 'c'])).toBe('for 3\u00a0recipes');
	});

	it('names one recipe in full, and one that stands twice once', () => {
		expect(forRecipes([long])).toBe(`for ${long}`);
		expect(forRecipes([long, long])).toBe(`for ${long}`);
	});
});

describe('stepsText', () => {
	const text = (steps: number[]) =>
		stepsText(
			steps,
			({ number }) => `step ${number}`,
			({ numbers }) => `steps ${numbers}`
		);

	it('names one step, two and more, in both languages', () => {
		expect([[], [0], [0, 2], [0, 1, 3], [0, 1, 3, 11]].map(text)).toEqual([
			null,
			'step 1',
			'steps 1 and 3',
			'steps 1, 2, and 4',
			'steps 1, 2, 4, and 12'
		]);
		locale = 'de';
		expect(text([0, 1, 3])).toBe('steps 1, 2 und 4');
	});
});

describe('stepAmount', () => {
	const times = line({ linkedRecipeId: 'dough', linkedAs: 'recipes', quantity: 0.5 });

	it('counts "×" in servings and leaves everything else as the line has it', () => {
		expect(stepAmount(times, dough, 1, 1)).toBe('1\u00a0½ servings');
		expect(stepAmount(times, dough, 1, 4)).toBe('6 servings');
		expect(stepAmount(oneServing, dough, 1, 2)).toBe('2 servings');
		expect(stepAmount(line({ quantity: 200, unit: 'g' }), null, 1, 2)).toBe('400 g');
	});

	it('keeps the amount of a deleted recipe as written', () => {
		expect(stepAmount({ ...times, linkedRecipeId: null }, null, 1, 1)).toBe('½ ×');
	});
});

describe('neededServings', () => {
	it('adds up every line that links the recipe, scaled', () => {
		const groups = [
			{ name: null, ingredients: [oneServing, line({ name: 'Ham' })] },
			{
				name: 'Lid',
				ingredients: [line({ linkedRecipeId: 'dough', linkedAs: 'recipes', quantity: 0.5 })]
			}
		];
		expect(neededServings([groups[0]], dough, 1, 2)).toBe(2);
		expect(neededServings(groups, dough, 1, 1)).toBe(2.5);
	});

	it('is typed only as the servings of one line, at the servings it is written for', () => {
		const one = [{ name: null, ingredients: [oneServing, line({ name: 'Ham' })] }];
		expect(needIsTyped(one, dough, 1, 1)).toBe(true);
		expect(needIsTyped(one, dough, 1, 2)).toBe(false);
		expect(needIsTyped([...one, ...one], dough, 1, 1)).toBe(false);
	});
});

describe('sameNeed', () => {
	it('forgives the three decimals of "×" and no whole serving', () => {
		expect(sameNeed(1, 0.999)).toBe(true);
		expect(sameNeed(0.999, 1)).toBe(true);
		expect(sameNeed(98, 99)).toBe(false);
	});
});

it('reads the servings out as the number they are shown with', () => {
	expect([3.0333, 2.6, 0.03, 0].map((n) => readServings(n))).toEqual([3, 2 + 2 / 3, 1 / 8, 0]);
	expect(readServings(2.6, true)).toBe(2.6);
});

it('asks for the exact need and what is beyond it as read, no more than can be sent', () => {
	expect(beyondNeed(3, 3.0333)).toEqual({ servings: 4, beyond: 0 });
	expect(beyondNeed(4, 3.0333)).toEqual({ servings: 5, beyond: 1 });
	expect(beyondNeed(99, 3.0333)).toEqual({ servings: 99, beyond: 95 });
	expect(beyondNeed(4, 2.6, true)).toEqual({ servings: 4, beyond: 1 });
	expect(beyondNeed(7, 0)).toEqual({ servings: 7, beyond: 7 });
});
