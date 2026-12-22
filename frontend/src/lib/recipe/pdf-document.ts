import { m } from '#lib/paraglide/messages.js';
import { getLocale } from '#lib/paraglide/runtime.js';
import type { IngredientGroup, Recipe, Step } from '../api/recipes';
import { formatMinutes, formatQuantity } from './format';
import {
	amountBeside,
	amountLabel,
	linkAmount,
	linkedOrder,
	linkedServings,
	lineUnit,
	linkOf,
	linkTitle,
	needIsTyped,
	neededServings,
	stepsText,
	type Batch
} from './links';
import { segmentStep } from './references';
import type { PrintOptions } from './print-options.svelte';
import { readFor } from './scale';
import { sourceLabel } from './source';

/** Mirror of the Go `ClientRecipe` (service/internal/pdf); lists are never null. */
export type ClientRecipe = {
	id: string;
	title: string;
	description: string;
	tags: string[];
	servings: { value: number; original: number; display: string };
	times: {
		prep: Minutes | null;
		cook: Minutes | null;
		total: Minutes | null;
	};
	source: { name: string | null; url: string | null; display: string } | null;
	ingredientGroups: ClientGroup[];
	steps: ClientStep[];
	/** The recipes its ingredients link, in the order they are needed. */
	linked: ClientLinked[];
};
export type ClientGroup = {
	name: string | null;
	ingredients: {
		quantity: { value: number; display: string } | null;
		unit: string | null;
		name: string;
		note: string | null;
		display: string;
		/** A small line under the name. */
		hint: string | null;
		/** Another recipe, only an ingredient here. */
		nested: boolean;
	}[];
};
/** Mirror of the Go `Linked`: a linked recipe at the amount the recipe takes. */
export type ClientLinked = {
	id: string;
	title: string;
	/** "1 of 3 servings": all its lines together. */
	amount: string;
	total: Minutes | null;
	/** Heads its sheet, before the amount: "for Mushroom tart". */
	tie: string;
	/** The lines that link it, by index, each with its own amount unless it says that itself. */
	lines: { group: number; index: number; amount: string }[];
	/** "Step 1", "Steps 1 and 3". */
	atStep: string | null;
	groups: ClientGroup[];
	steps: ClientStep[];
};
export type ClientStep = { number: number; text: string; segments: ClientSegment[] };
type Minutes = { minutes: number; display: string };
export type ClientSegment = {
	kind: 'text' | 'ingredient' | 'time';
	text: string;
	/** Both always sent, null when the kind has none: data.json has no missing keys. */
	amount: string | null;
	minutes: number | null;
};

export type Labels = {
	servings: string;
	prep: string;
	cook: string;
	total: string;
	ingredients: string;
	steps: string;
	source: string;
	addedBy: string;
	contents: string;
	recipeFallback: string;
	continued: string;
	nextPage: string;
	openRecipe: string;
	/** "scaled from {n}": the template puts the recipe's own servings in for `{n}`. */
	scaledFrom: string;
	scaledFromShort: string;
	/** Stand in the column of a recipe without steps or without ingredients. */
	noMethod: string;
	noIngredients: string;
	/** Heads the linked recipes before step 1. */
	belongs: string;
	/** Beside a linked recipe that is printed nowhere in the document. */
	notPrinted: string;
	/** "p. {page}": the template puts the number in. */
	page: string;
};

export type PdfRequest = {
	origin: string;
	locale: string;
	labels: Labels;
	options: {
		bundle: 'single' | 'book' | 'zip';
		paper: 'a4' | 'a5';
		photo: boolean;
		footer: boolean;
		linked: boolean;
	};
	book: { title: string; date: string; dateDisplay: string; countDisplay: string } | null;
	recipes: ClientRecipe[];
};

/**
 * The body of every PDF request, the PDF tab's and the Export card's: the
 * remembered format, photo, footer and linked recipes, the UI locale and its labels.
 */
export function pdfRequest(
	bundle: PdfRequest['options']['bundle'],
	recipes: ClientRecipe[],
	options: Pick<PrintOptions, 'format' | 'photo' | 'footer' | 'linked'>,
	origin: string,
	book: PdfRequest['book'] = null
): PdfRequest {
	return {
		origin,
		locale: getLocale(),
		labels: pdfLabels(),
		options: {
			bundle,
			paper: options.format,
			photo: options.photo,
			footer: options.footer,
			linked: options.linked
		},
		book,
		recipes
	};
}

const minutes = (n: number | null): Minutes | null =>
	n === null ? null : { minutes: n, display: formatMinutes(n) };

/**
 * Text as paper sets it: a number keeps the word, fraction glyph, `°` or `%`
 * after it on its line ("etwa 300 g", "1 ½ TL", "180 °C", "5 %"), by a no-break space in the data, so
 * the PDF never breaks between an amount and its unit.
 */
export const glueAmounts = (text: string) =>
	text.replace(/(\p{N}) (?=[\p{L}\p{No}°%])/gu, '$1\u00a0');
const glued = (text: string | null) => (text === null ? null : glueAmounts(text));

/**
 * Ingredients and steps as they print for `to` servings, written for `from`.
 * A line that links one of `links` carries its current title; in a linked
 * recipe (`nested`) it is only an ingredient, and its steps give its amount as
 * the line does.
 */
function content(
	groups: IngredientGroup[],
	steps: Step[],
	from: number,
	to: number,
	links: Batch[],
	nested = false
): { groups: ClientGroup[]; steps: ClientStep[] } {
	return {
		groups: groups.map((g) => ({
			name: g.name,
			ingredients: g.ingredients.map((i) => {
				const reading = readFor(i.quantity, i.unit, from, to);
				const unit = lineUnit(i, from, to) || null;
				const link = linkOf(i, links);
				const name = linkTitle(i, link);
				return {
					quantity: reading && { value: reading.value, display: reading.text },
					unit,
					name,
					note: glued(i.note || null),
					display: [reading?.text, unit, name].filter(Boolean).join(' '),
					hint: !link ? null : !link.recipe ? m.link_deleted() : nested ? m.cook_own_only() : null,
					nested: nested && !!link?.recipe
				};
			})
		})),
		steps: steps.map((s, n) => {
			const segments = segmentStep(s, groups, to, from, links).map((seg): ClientSegment => {
				const text = glueAmounts(seg.text);
				if (seg.quantity !== undefined) {
					return { kind: 'ingredient', text, amount: glued(seg.quantity || null), minutes: null };
				}
				if (seg.time) {
					const minutes = Math.max(1, Math.round(seg.time.seconds / 60));
					return { kind: 'time', text, amount: null, minutes };
				}
				return { kind: 'text', text, amount: null, minutes: null };
			});
			return { number: n + 1, text: segments.map((seg) => seg.text).join(''), segments };
		})
	};
}

/**
 * The recipes `recipe` links, each scaled to what it takes at `servings`. One
 * linked by several lines comes once, for all of them together.
 */
function buildLinked(recipe: Recipe, servings: number): ClientLinked[] {
	return linkedOrder(recipe).map(({ linked, atSteps }) => {
		const at = recipe.ingredientGroups.flatMap((g, group) =>
			g.ingredients.flatMap((line, index) =>
				line.linkedRecipeId === linked.id ? [{ line, group, index }] : []
			)
		);
		const need = neededServings(recipe.ingredientGroups, linked, recipe.servings, servings);
		return {
			id: linked.id,
			title: linked.title,
			amount: glueAmounts(
				amountLabel(
					need,
					linked.servings,
					needIsTyped(recipe.ingredientGroups, linked, recipe.servings, servings)
				)
			),
			total: minutes(linked.totalMinutes),
			tie: m.link_for_one({ a: recipe.title }),
			lines: at.map(({ line, group, index }) => ({
				group,
				index,
				amount: glueAmounts(
					amountBeside(
						linkAmount(line, recipe.servings, servings),
						linkedServings(line, linked, recipe.servings, servings),
						linked.servings
					)
				)
			})),
			atStep: stepsText(atSteps, m.pdf_label_step, m.pdf_label_step_many),
			...content(linked.ingredientGroups, linked.steps, linked.servings, need, linked.links, true)
		};
	});
}

export function buildClientRecipe(recipe: Recipe, servings: number): ClientRecipe {
	const { prepMinutes: prep, cookMinutes: cook } = recipe;
	const source = sourceLabel(recipe.sourceName, recipe.sourceUrl);
	const { groups, steps } = content(
		recipe.ingredientGroups,
		recipe.steps,
		recipe.servings,
		servings,
		recipe.linkedRecipes
	);
	return {
		id: recipe.id,
		title: recipe.title,
		description: glueAmounts(recipe.description ?? ''),
		tags: recipe.tags ?? [],
		servings: {
			value: servings,
			original: recipe.servings,
			display: formatQuantity(servings, null)
		},
		times: {
			prep: minutes(prep),
			cook: minutes(cook),
			total: minutes(recipe.totalMinutes)
		},
		source: source ? { name: recipe.sourceName, url: recipe.sourceUrl, display: source } : null,
		ingredientGroups: groups,
		steps,
		linked: buildLinked(recipe, servings)
	};
}

export function pdfLabels(): Labels {
	return {
		servings: m.pdf_label_servings(),
		prep: m.pdf_label_prep(),
		cook: m.pdf_label_cook(),
		total: m.pdf_label_total(),
		ingredients: m.pdf_label_ingredients(),
		steps: m.pdf_label_steps(),
		source: m.pdf_label_source(),
		addedBy: m.pdf_label_added_by(),
		contents: m.pdf_label_contents(),
		recipeFallback: m.pdf_label_recipe_fallback(),
		continued: m.pdf_label_continued(),
		nextPage: m.pdf_label_next_page(),
		openRecipe: m.pdf_label_open_recipe(),
		// `{n}` stays a placeholder: the template fills in each recipe's servings.
		scaledFrom: m.pdf_label_scaled_from({ n: '{n}' }),
		scaledFromShort: m.pdf_label_scaled_from_short({ n: '{n}' }),
		noMethod: m.pdf_label_no_method(),
		noIngredients: m.pdf_label_no_ingredients(),
		belongs: m.pdf_label_belongs(),
		notPrinted: m.pdf_label_not_printed(),
		page: m.pdf_label_page({ page: '{page}' })
	};
}
