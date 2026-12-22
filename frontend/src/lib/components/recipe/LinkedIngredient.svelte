<script lang="ts">
	import BookOpen from '@lucide/svelte/icons/book-open';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import type { Ingredient, LinkedContent } from '#lib/api/recipes.js';
	import { lineKeys } from '#lib/recipe/checked.js';
	import { isChecked, toggleAll } from '#lib/recipe/checked.svelte.js';
	import { hasIngredients } from '#lib/recipe/fill.js';
	import { foldOpen, keepFold } from '#lib/recipe/folds.js';
	import { linkAmount, linkedServings, linkTitle, type Link } from '#lib/recipe/links.js';
	import IngredientLine from './IngredientLine.svelte';
	import IngredientList from './IngredientList.svelte';
	import IngredientTick from './IngredientTick.svelte';
	import LinkedHint from './LinkedHint.svelte';
	import Thread from './Thread.svelte';

	// An ingredient line that links a recipe: it unfolds into that recipe's
	// ingredients, as much of them as the line needs. Its tick stands for all
	// of them.
	let {
		ingredient,
		link,
		from,
		to,
		need,
		lineKey,
		strangers = false,
		open = foldOpen(lineKey),
		passiveLinks = false,
		onfold,
		class: klass = ''
	}: {
		ingredient: Ingredient;
		link: Link & { recipe: LinkedContent };
		/** The servings the line is written for. */
		from: number;
		/** The servings it is shown for. */
		to: number;
		/** Servings of the linked recipe that all lines linking it need. */
		need: number;
		/** The line's `tickKey`; the ingredients' ticks are kept under it. */
		lineKey: string;
		/** As `IngredientList`'s. */
		strangers?: boolean;
		open?: boolean;
		/** As `IngredientList`'s. */
		passiveLinks?: boolean;
		/** The line is about to fold or unfold. */
		onfold?: () => void;
		/** The row's height and divider, as `IngredientList` hands them out. */
		class?: string;
	} = $props();

	const uid = $props.id();
	const title = $derived(linkTitle(ingredient, link));
	const used = $derived(linkedServings(ingredient, link.recipe, from, to));
	const keys = $derived(lineKeys(lineKey, link.recipe.ingredientGroups));
	const ticked = $derived(keys.filter(isChecked).length);
	const all = $derived(ticked === keys.length);

	function toggle() {
		onfold?.();
		open = !open;
		// Where no way leads out of the list, none leads back to it either.
		if (!passiveLinks) keepFold(lineKey, open);
	}
</script>

<li
	data-linked={link.recipe.id}
	class="col-span-full grid grid-cols-subgrid gap-x-2 border-dashed border-border text-body [--thread-axis:10px] [--thread-branch:22.25px] [--thread-ground:var(--color-surface)] [--thread-indent:30px] [--thread-reach:15px] [--thread-ring:19px] [--thread-row:2] [--thread-start:calc((1lh_-_20px)/2_+_20px)] md:[--thread-branch:20.25px] {klass}"
>
	<Thread icon={BookOpen} {open} small folds>
		{#snippet head()}
			<span class="group/tick contents">
				<IngredientTick
					id="{uid}-tick"
					label={title}
					checked={all}
					indeterminate={ticked > 0 && !all}
					ontoggle={() => toggleAll(keys)}
				/>
			</span>
			<!-- Amount, name and chevron are one button; the tick stays its own control. -->
			<button
				type="button"
				aria-expanded={open}
				aria-controls="{uid}-panel"
				onclick={toggle}
				class="group/link relative col-span-2 col-start-2 row-start-1 -mr-1 grid cursor-pointer grid-cols-subgrid items-baseline rounded-md pr-1 text-left after:absolute after:inset-x-0 after:-inset-y-[11px] after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
			>
				<IngredientLine {ingredient} {link} {from} {to} struck={all} hung={open}>
					{#snippet end()}
						<ChevronDown
							class="mt-[calc((1lh_-_18px)/2)] size-[18px] shrink-0 text-text-muted transition-transform duration-(--duration-glide) ease-glide motion-reduce:transition-none {open
								? 'rotate-180'
								: ''}"
							aria-hidden="true"
						/>
					{/snippet}
				</IngredientLine>
			</button>
		{/snippet}
		<div id="{uid}-panel">
			<LinkedHint
				recipe={link.recipe}
				servings={used}
				{need}
				line={linkAmount(ingredient, from, to)}
				passive={passiveLinks}
				beside
			/>
			{#if hasIngredients(link.recipe.ingredientGroups)}
				<!-- Muted ink: the orange column stays the linking recipe's own. -->
				<div class="quiet-amounts">
					<IngredientList
						recipeId={lineKey}
						groups={link.recipe.ingredientGroups}
						servings={used}
						baseServings={link.recipe.servings}
						nested={link.recipe.links ?? []}
						{strangers}
						{passiveLinks}
					/>
				</div>
			{/if}
		</div>
	</Thread>
</li>
