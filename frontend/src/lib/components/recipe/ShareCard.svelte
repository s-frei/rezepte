<script lang="ts">
	import BookOpen from '@lucide/svelte/icons/book-open';
	import Clock from '@lucide/svelte/icons/clock';
	import Users from '@lucide/svelte/icons/users';
	import {
		imageUrl,
		type IngredientGroup,
		type LinkedContent,
		type RecipeContent
	} from '#lib/api/recipes.js';
	import Lockup from '#lib/components/brand/Lockup.svelte';
	import { SOURCE_URL } from '#lib/docs.js';
	import { formatMinutes, formatServings } from '#lib/recipe/format.js';
	import {
		linkAmount,
		linkedServings,
		lineUnit,
		linkOf,
		linkTitle,
		type Link
	} from '#lib/recipe/links.js';
	import { readFor } from '#lib/recipe/scale.js';
	import { hasIngredients, hasSteps } from '#lib/recipe/fill.js';
	import { m } from '#lib/paraglide/messages.js';
	import { objectFocus } from '#lib/images/focus.js';
	import LinkedHint from './LinkedHint.svelte';
	import PlaceholderTile from './PlaceholderTile.svelte';
	import StepList from './StepList.svelte';
	import Thread from './Thread.svelte';

	// The recipe card a member passes on as a picture (see `ShareSheet`).
	// Laid out at the phone page's 420px with the page's own type sizes, so
	// the picture reads like the page however far a messenger scales it.
	// Nothing here is interactive: no checkboxes, no stepper, no links. A
	// linked recipe stands unfolded, since whoever gets the picture cannot
	// open it.
	let {
		recipe,
		servings,
		attribution
	}: {
		recipe: RecipeContent;
		/** The servings the user chose; quantities are scaled to them. */
		servings: number;
		/** The instance's "name Rezepte when sharing" setting: the footer. */
		attribution: boolean;
	} = $props();

	const coverId = $derived(recipe.coverImageId ?? recipe.images[0]?.id ?? null);
	const cover = $derived(recipe.images.find((image) => image.id === coverId));
	let coverFailed = $state(false);
	// As on the page: no ingredients, no servings; nothing is drawn empty.
	const stocked = $derived(hasIngredients(recipe.ingredientGroups));
	const linked = $derived(recipe.linkedRecipes ?? []);
	const source = SOURCE_URL.replace(/^https?:\/\//, '');
	const columns = 'grid-cols-[var(--amount)_1fr] gap-x-2';
	/** The amounts' column in px: 72, or as much as a linked line's "12 servings" takes on one line. */
	const amountWidth = (groups: IngredientGroup[], from: number, to: number) =>
		Math.max(
			72,
			...groups.flatMap((group) =>
				group.ingredients.map((i) => (i.linkedAs ? linkAmount(i, from, to).length * 7.75 : 0))
			)
		);
	const pill =
		'inline-flex h-8 items-center gap-1.5 rounded-pill border border-border bg-surface px-3 text-caption font-medium';
</script>

<!-- `unfold` holds the recipes a line may unfold into; without it the list is
     a linked recipe's own, one type step down in muted ink, and what that
     links in turn is a plain line. -->
{#snippet list(
	groups: IngredientGroup[],
	from: number,
	to: number,
	unfold: LinkedContent[] | null,
	links: { id: string; title: string }[] = unfold ?? []
)}
	{#each groups as group, groupIndex (groupIndex)}
		{#if group.name}
			<h3
				class="font-display font-medium text-primary italic {unfold
					? 'mt-4 mb-1 text-body-lg first:mt-0'
					: 'pt-3 pb-0.5 text-body-sm'}"
			>
				{group.name}
			</h3>
		{/if}
		<ul style:--amount="{amountWidth(groups, from, to)}px">
			{#each group.ingredients as ingredient, ingredientIndex (ingredientIndex)}
				{@const link = linkOf(ingredient, links)}
				{@const full = unfold?.find((r) => r.id === link?.recipe?.id)}
				<li
					class="border-b border-dashed border-border py-2 last:border-b-0 {full
						? '[--thread-axis:calc(var(--amount)_+_19px)] [--thread-branch:calc(0.5rem_+_10.5px)] [--thread-columns:minmax(0,1fr)] [--thread-ground:var(--color-surface)] [--thread-indent:calc(var(--amount)_+_38px)] [--thread-reach:15px] [--thread-ring:12px]'
						: ''}"
				>
					{#if link && full}
						<Thread icon={BookOpen} open small>
							{#snippet head()}
								<span class="col-span-full col-start-1 row-start-1 grid {columns}"
									>{@render cells(link)}</span
								>
							{/snippet}
							{@const used = linkedServings(ingredient, full, from, to)}
							<LinkedHint
								recipe={full}
								servings={used}
								line={linkAmount(ingredient, from, to)}
								passive
							/>
							{#if hasIngredients(full.ingredientGroups)}
								<div class="-mb-2 quiet-amounts">
									{@render list(full.ingredientGroups, full.servings, used, null, full.links)}
								</div>
							{/if}
						</Thread>
					{:else}
						<div class="grid {columns}">{@render cells(link)}</div>
					{/if}
				</li>
				{#snippet cells(link: Link<{ id: string; title: string }> | null)}
					<span
						class="text-body-sm font-semibold tabular-nums {unfold ? '' : 'text-text-muted'} {link
							? 'whitespace-nowrap'
							: ''}"
					>
						{readFor(ingredient.quantity, ingredient.unit, from, to)?.text}
						{lineUnit(ingredient, from, to)}
					</span>
					<!-- The name stands beside the ring, however it wraps. -->
					<span
						class="relative min-w-0 break-words hyphenate-words {unfold
							? 'text-body'
							: 'text-body-sm'} {full ? 'pl-[30px]' : ''}"
					>
						<span class={full ? 'font-medium' : ''}>{linkTitle(ingredient, link)}</span>
						{#if ingredient.note}
							<span class="text-caption text-text-muted">({ingredient.note})</span>
						{/if}
						{#if link && !link.recipe}
							<span class="text-caption text-text-muted">({m.link_deleted()})</span>
						{/if}
					</span>
				{/snippet}
			{/each}
		</ul>
	{/each}
{/snippet}

<div class="w-[420px] bg-background text-text">
	{#if coverId && !coverFailed}
		<img
			src={imageUrl(recipe.id, coverId, 'detail')}
			alt=""
			{@attach objectFocus(() => cover ?? {})}
			class="block h-[290px] w-full object-cover"
			onerror={() => (coverFailed = true)}
		/>
	{:else}
		<PlaceholderTile id={recipe.id} title={recipe.title} size="detail" class="h-[290px] w-full" />
	{/if}
	<div class="px-6 pt-6 pb-14">
		<h1 class="font-display text-display-md font-medium wrap-break-word hyphenate-words">
			{recipe.title}
		</h1>
		{#if recipe.description}
			<p class="mt-2.5 text-body text-text-muted">{recipe.description}</p>
		{/if}
		{#if stocked || recipe.prepMinutes !== null || recipe.cookMinutes !== null}
			<div data-facts class="mt-4 flex flex-wrap gap-1.5">
				{#if stocked}
					<span class={pill}>
						<Users class="size-3.5 text-primary" aria-hidden="true" />
						{formatServings(servings)}
					</span>
				{/if}
				{#if recipe.prepMinutes !== null}
					<span class={pill}>
						<Clock class="size-3.5 text-primary" aria-hidden="true" />
						{formatMinutes(recipe.prepMinutes)}
						{m.recipe_prep_time()}
					</span>
				{/if}
				{#if recipe.cookMinutes !== null}
					<span class={pill}>
						<Clock class="size-3.5 text-primary" aria-hidden="true" />
						{formatMinutes(recipe.cookMinutes)}
						{m.recipe_cook_time()}
					</span>
				{/if}
			</div>
		{/if}

		{#if stocked}
			<h2 class="mt-7 mb-3 font-display text-heading font-medium">{m.recipe_ingredients()}</h2>
			<div class="rounded-2xl bg-surface px-5 pt-[18px] pb-2">
				{@render list(recipe.ingredientGroups, recipe.servings, servings, linked)}
			</div>
		{/if}

		{#if hasSteps(recipe)}
			<h2 class="mt-7 mb-3.5 font-display text-heading font-medium">{m.recipe_steps()}</h2>
			<StepList
				steps={recipe.steps}
				groups={recipe.ingredientGroups}
				{servings}
				baseServings={recipe.servings}
				{linked}
				still
			/>
		{/if}
	</div>

	{#if attribution}
		<!-- The ingredient list's perforation, so the credit reads as a stub
		     torn off the card rather than part of the recipe. -->
		<footer class="relative flex items-center justify-between gap-4 px-6 pt-[22px] pb-[26px]">
			<span class="absolute inset-x-[18px] top-0 dotted-rule" aria-hidden="true"></span>
			<Lockup variant="horizontal" class="h-10" />
			<p class="text-right text-caption text-text-muted">
				{m.share_card_footer()}<br />
				<span class="font-semibold text-accent-foreground dark:text-primary">{source}</span>
			</p>
		</footer>
	{/if}
</div>
