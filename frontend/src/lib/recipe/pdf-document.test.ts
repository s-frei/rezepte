import { describe, expect, it } from 'vitest';
import type { Recipe } from '../api/recipes';
import { buildClientRecipe, glueAmounts, pdfLabels } from './pdf-document';

const recipe = {
	id: 'r1',
	title: 'Käsespätzle',
	description: '',
	servings: 4,
	prepMinutes: 20,
	cookMinutes: null,
	totalMinutes: 20,
	sourceUrl: null,
	sourceName: null,
	tags: [],
	ingredientGroups: [
		{
			name: null,
			ingredients: [
				{ quantity: 400, unit: 'g', name: 'Mehl', note: null },
				{ quantity: 1, unit: 'TL', name: 'Salz', note: null },
				{ quantity: null, unit: null, name: 'Muskat', note: 'frisch' }
			]
		}
	],
	steps: [
		{
			text: 'Mehl und Salz mischen, 10 Minuten ruhen lassen.',
			references: [{ word: 'Mehl', groupName: null, ingredientName: 'Mehl' }],
			times: [{ phrase: '10 Minuten', seconds: 600 }]
		}
	],
	linkedRecipes: []
} as unknown as Recipe;

describe('buildClientRecipe', () => {
	const c = buildClientRecipe(recipe, 2);

	it('scales quantities and formats display', () => {
		const [mehl, salz, muskat] = c.ingredientGroups[0].ingredients;
		expect(mehl.quantity).toEqual({ value: 200, display: '200' });
		expect(mehl.unit).toBe('g');
		expect(mehl.display).toBe('200 g Mehl');
		expect(salz.quantity?.display).toBe('½');
		expect(muskat.quantity).toBeNull();
		expect(c.servings).toEqual({ value: 2, original: 4, display: '2' });
	});

	it('never has null lists and nulls absent times', () => {
		expect(c.tags).toEqual([]);
		expect(c.times.cook).toBeNull();
		expect(c.times.total?.minutes).toBe(20);
		expect(c.source).toBeNull();
	});

	it('names a source by its name, else the host of its URL', () => {
		const url = 'https://www.example.com/kaesespaetzle';
		expect(buildClientRecipe({ ...recipe, sourceUrl: url }, 2).source?.display).toBe('example.com');
		expect(
			buildClientRecipe({ ...recipe, sourceUrl: url, sourceName: 'Omas Buch' }, 2).source?.display
		).toBe('Omas Buch');
		// As the page names it: readable umlauts, no port.
		expect(
			buildClientRecipe({ ...recipe, sourceUrl: 'https://müller.de:8443/x' }, 2).source?.display
		).toBe('müller.de');
	});

	it('maps step segments with the on-screen amount', () => {
		const [step] = c.steps;
		expect(step.number).toBe(1);
		expect(step.segments[0]).toEqual({
			kind: 'ingredient',
			text: 'Mehl',
			amount: '200\u00a0g',
			minutes: null
		});
		expect(step.segments.find((s) => s.kind === 'time')).toMatchObject({
			text: '10\u00a0Minuten',
			minutes: 10
		});
		expect(step.segments.map((s) => s.text).join('')).toBe(step.text);
	});
});

describe('segments', () => {
	it('keeps a referenced ingredient without quantity an ingredient or plain text, and short timers at least 1 minute', () => {
		const r = {
			...recipe,
			steps: [
				{
					text: 'Muskat reiben, 20 Sekunden ruhen.',
					references: [{ word: 'Muskat', groupName: null, ingredientName: 'Muskat' }],
					times: [{ phrase: '20 Sekunden', seconds: 20 }]
				}
			]
		} as unknown as Recipe;
		const segs = buildClientRecipe(r, 4).steps[0].segments;
		expect(segs[0].kind === 'ingredient' ? segs[0].amount : null).toBeNull();
		expect(segs.find((s) => s.kind === 'time')?.minutes).toBe(1);
	});
});

describe('glueAmounts', () => {
	it('keeps a number with the word after it', () => {
		expect(glueAmounts('etwa 300 g, dann 1,5 kg und ½ TL')).toBe(
			'etwa 300\u00a0g, dann 1,5\u00a0kg und ½\u00a0TL'
		);
		expect(glueAmounts('3 - 4 Minuten')).toBe('3 - 4\u00a0Minuten');
		expect(glueAmounts('1 ½ TL')).toBe('1\u00a0½\u00a0TL');
		expect(glueAmounts('bei 180 °C backen')).toBe('bei 180\u00a0°C backen');
		expect(glueAmounts('5 % Fett')).toBe('5\u00a0% Fett');
		// A slash is no unit: "1 / 2" stays breakable.
		expect(glueAmounts('1 / 2')).toBe('1 / 2');
	});

	it('glues notes, amounts, step text and the description', () => {
		const c = buildClientRecipe(
			{
				...recipe,
				description: 'Reicht für 4 Personen.',
				ingredientGroups: [
					{
						name: null,
						ingredients: [{ quantity: 4, unit: 'Stück', name: 'Reis', note: 'etwa 300 g' }]
					}
				],
				steps: [
					{
						text: 'Reis 20 Minuten quellen lassen.',
						references: [{ word: 'Reis', groupName: null, ingredientName: 'Reis' }],
						times: []
					}
				]
			} as unknown as Recipe,
			4
		);
		expect(c.description).toBe('Reicht für 4\u00a0Personen.');
		expect(c.ingredientGroups[0].ingredients[0].note).toBe('etwa 300\u00a0g');
		const [ref, rest] = c.steps[0].segments;
		expect(ref.amount).toBe('4\u00a0Stück');
		expect(rest.text).toContain('20\u00a0Minuten');
	});
});

describe('linked recipes', () => {
	const line = (name: string, over: object) => ({
		quantity: null,
		unit: null,
		name,
		note: null,
		...over
	});
	const linked = (id: string, title: string, servings: number, ingredients: object[]) => ({
		id,
		slug: id,
		title,
		coverImageId: null,
		servings,
		totalMinutes: 100,
		ingredientGroups: [{ name: null, ingredients }],
		steps: [
			{
				text: 'Mehl sieben.',
				references: [{ word: 'Mehl', groupName: null, ingredientName: 'Mehl' }],
				times: []
			}
		],
		images: [],
		links: [{ id: 'spice', slug: 'spice', title: 'Ras el-Hanout', coverImageId: null, servings: 8 }]
	});
	const oneServing = { quantity: 1, linkedAs: 'servings' };
	const flour = line('Mehl', { quantity: 500, unit: 'g' });
	const tarte = (groups: object[], linkedRecipes: object[]) =>
		({
			...recipe,
			title: 'Tarte levée gratinée – Brokkoli & Jambon',
			servings: 1,
			ingredientGroups: groups,
			steps: [
				{
					text: 'Den Teig ausrollen.',
					references: [{ word: 'Teig', groupName: 'Teig', ingredientName: 'Teig' }],
					times: []
				}
			],
			linkedRecipes
		}) as unknown as Recipe;
	const dough = linked('dough', 'Hefeteig', 3, [
		flour,
		line('Gewürz', { ...oneServing, linkedRecipeId: 'spice' }),
		line('Harissa', { quantity: 2, linkedAs: 'servings' })
	]);
	const custard = linked('custard', 'Standardguss', 3, []);
	const both = tarte(
		[
			{ name: 'Guss', ingredients: [line('Guss', { ...oneServing, linkedRecipeId: 'custard' })] },
			{ name: 'Teig', ingredients: [line('Teig', { ...oneServing, linkedRecipeId: 'dough' })] }
		],
		[custard, dough]
	);

	it('come scaled to what the recipe takes, in the order of need', () => {
		const c = buildClientRecipe(both, 2);
		expect(c.linked.map((l) => [l.title, l.atStep])).toEqual([
			['Hefeteig', 'Step 1'],
			['Standardguss', null]
		]);
		const [l] = c.linked;
		expect(l.amount).toBe('2\u00a0of 3\u00a0servings');
		expect(l.total).toEqual({ minutes: 100, display: '1 hr 40 min' });
		expect(l.tie).toBe('for Tarte levée gratinée – Brokkoli & Jambon');
		expect(l.lines).toEqual([{ group: 1, index: 0, amount: '2\u00a0of 3\u00a0servings' }]);
		expect(l.groups[0].ingredients[0].display).toBe('333 g Mehl');
		expect(l.steps[0].segments[0].amount).toBe('333\u00a0g');
		// The line itself, under the linked recipe's current title.
		expect(c.ingredientGroups[1].ingredients[0].display).toBe('2 servings Hefeteig');
	});

	it('keep a nested link as a plain line and say when one is gone', () => {
		const [, spice, harissa] = buildClientRecipe(both, 3).linked[0].groups[0].ingredients;
		expect(spice).toMatchObject({ unit: 'serving', name: 'Ras el-Hanout', note: null });
		expect(harissa).toMatchObject({ unit: 'servings', name: 'Harissa', hint: 'Recipe deleted' });
	});

	it('name every step that needs one, in servings for "×" too', () => {
		const times = { quantity: 1, linkedAs: 'recipes', linkedRecipeId: 'dough' };
		const c = buildClientRecipe(
			{
				...both,
				ingredientGroups: [{ name: 'Teig', ingredients: [line('Teig', times)] }],
				steps: [both.steps[0], both.steps[0]]
			} as unknown as Recipe,
			1
		);
		expect(c.linked[0].atStep).toBe('Steps 1 and 2');
		expect(c.steps[0].segments.find((s) => s.amount)?.amount).toBe('3\u00a0servings');
		expect(c.ingredientGroups[0].ingredients[0].display).toBe('1 × Hefeteig');
	});

	it('leave out a deleted recipe', () => {
		const c = buildClientRecipe(
			tarte(
				[{ name: null, ingredients: [line('Fladenbrot', { quantity: 2, linkedAs: 'servings' })] }],
				[]
			),
			1
		);
		expect(c.linked).toEqual([]);
		expect(c.ingredientGroups[0].ingredients[0].hint).toBe('Recipe deleted');
	});

	it('add up the lines of one linked twice', () => {
		const c = buildClientRecipe(
			tarte(
				[
					{
						name: null,
						ingredients: [
							line('Boden', { ...oneServing, linkedRecipeId: 'dough' }),
							line('Deckel', { ...oneServing, quantity: 0.5, linkedRecipeId: 'dough' })
						]
					}
				],
				[dough]
			),
			1
		);
		expect(c.linked).toHaveLength(1);
		expect(c.linked[0].amount).toBe('1\u00a0½\u00a0of 3\u00a0servings');
		expect(c.linked[0].lines.map((l) => l.amount)).toEqual([
			'1\u00a0of 3\u00a0servings',
			'½\u00a0of 3\u00a0servings'
		]);
		expect(c.linked[0].groups[0].ingredients[0].quantity?.display).toBe('250');
	});
});

describe('pdfLabels', () => {
	it('leaves {n} in the scaled-from notes for the template to fill', () => {
		const labels = pdfLabels();
		expect(labels.scaledFrom).toContain('{n}');
		expect(labels.scaledFromShort).toContain('{n}');
	});

	it('names an empty column', () => {
		expect(pdfLabels()).toMatchObject({ noMethod: 'No method', noIngredients: 'No ingredients' });
	});
});
