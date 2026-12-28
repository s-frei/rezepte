<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import { fade } from 'svelte/transition';
	import { toast } from 'svelte-sonner';
	import CalendarPlus from '@lucide/svelte/icons/calendar-plus';
	import ShoppingBasket from '@lucide/svelte/icons/shopping-basket';
	import { resolve } from '$app/paths';
	import type {
		GalleryImage,
		IngredientGroup,
		LinkedContent,
		RecipeRef
	} from '#lib/api/recipes.js';
	import { lineKeys, tickKey } from '#lib/recipe/checked.js';
	import { isChecked, toggleAll } from '#lib/recipe/checked.svelte.js';
	import { formatFactor, formatServings } from '#lib/recipe/format.js';
	import { linkOf, linkTitle, neededServings } from '#lib/recipe/links.js';
	import { MIN_ROWS, splitColumns, type ColumnPart } from '#lib/recipe/ingredient-columns.js';
	import { shoppingList } from '#lib/recipe/ingredient-text.js';
	import {
		countLines,
		hostLines,
		hostsOf,
		ownKeys,
		preselected,
		preselectedOf
	} from '#lib/shopping/add.js';
	import { copyText } from '#lib/clipboard.js';
	import CopyIcon from '#lib/components/icons/CopyIcon.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import IngredientLine from './IngredientLine.svelte';
	import IngredientTick from './IngredientTick.svelte';
	import LinkedIngredient from './LinkedIngredient.svelte';
	import LinkGone from './LinkGone.svelte';

	let {
		recipeId,
		groups,
		servings,
		baseServings,
		copyable = false,
		addable = false,
		columns: split = false,
		title,
		cover = null,
		onplanned,
		linked = [],
		unfold = true,
		nested,
		strangers = false,
		unfolded,
		passiveLinks = false
	}: {
		recipeId: string;
		groups: IngredientGroup[];
		/** The servings the user chose (1-99). */
		servings: number;
		/** The recipe's stored servings - what every quantity is written for. */
		baseServings: number;
		/** Ends the card in a tear-off shopping list. */
		copyable?: boolean;
		/** Adds the basket button; only where the recipe is the signed-in user's own to add. */
		addable?: boolean;
		/** Two columns on a tablet, where the stacked recipe spans the page. */
		columns?: boolean;
		/** The recipe's title, for the add-to-list dialog; the plan button needs it. */
		title?: string;
		/** The recipe's cover, for the plan dialog's picture. */
		cover?: GalleryImage | null;
		/** Called once the plan dialog has put the recipe on a plan. */
		onplanned?: () => void;
		/** The recipes its lines link; such a line unfolds. */
		linked?: LinkedContent[];
		/** Off, a linked line stays one row; its tick still stands for its recipe's ingredients. Cook
		 * mode's list of a linked recipe, whose amount the stepper above it says. */
		unfold?: boolean;
		/** The id of a linked recipe whose line starts unfolded. */
		unfolded?: string;
		/** No link leads out of the list, as in cook mode: a recipe that does not unfold shows as
		 * a closed book. */
		passiveLinks?: boolean;
		/** Set, the list is a linked recipe unfolded in another one: bare rows, one
		 * type step down. A recipe one of its lines links in turn, named here, is
		 * a way to that recipe and does not unfold. */
		nested?: RecipeRef[];
		/** Read through a public link: a line whose recipe is not shown says nothing of why. */
		strangers?: boolean;
	} = $props();

	const uid = $props.id();
	let slipIcon = $state<CopyIcon>();
	const focus =
		'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
	// A label too long for its key (large text) wraps inside it, centered.
	const key =
		'flex min-w-0 items-center justify-center rounded-xl text-center leading-tight font-semibold text-balance transition active:scale-[.98]';
	const quiet =
		'min-h-11 flex-1 gap-1.5 bg-surface px-2 py-1.5 text-body-sm text-accent-foreground shadow-card hover-tint dark:text-primary';
	let adding = $state(false);
	let planning = $state(false);
	// Chunks of their own, loaded beside the member's own recipe: a public
	// share, which adds nothing, never downloads the lists' and the plans'
	// code. A failed load says so on the tap that needs it, and the next tap
	// tries again.
	let AddToListDialog =
		$state.raw<typeof import('#lib/components/shopping/AddToListDialog.svelte').default>();
	let AddToPlanDialog =
		$state.raw<typeof import('#lib/components/mealplan/AddToPlanDialog.svelte').default>();
	const loadList = async () =>
		(AddToListDialog = (await import('#lib/components/shopping/AddToListDialog.svelte')).default);
	const loadPlan = async () =>
		(AddToPlanDialog = (await import('#lib/components/mealplan/AddToPlanDialog.svelte')).default);
	$effect(() => {
		if (addable) loadList().catch(() => {});
		if (addable && title) loadPlan().catch(() => {});
	});
	function addToList() {
		adding = true;
		loadList().catch(() => {
			adding = false;
			toast.error(m.list_action_error());
		});
	}
	function addToPlan() {
		planning = true;
		loadPlan().catch(() => {
			planning = false;
			toast.error(m.list_action_error());
		});
	}
	const scaled = $derived(servings !== baseServings);
	const grow = $derived(prefersReducedMotion.current ? 0 : 150);
	// A line that unfolds needs the width, and one column that grew past the
	// other would leave it empty: such a list stays in one, folded or not.
	const unfolds = $derived(
		groups.some((group) => group.ingredients.some((ing) => linkOf(ing, linked)?.recipe))
	);
	const columns = $derived(splitColumns(groups, split && !unfolds ? MIN_ROWS : Infinity));
	const twoUp = $derived(columns[1].length > 0);
	const columnGrid = $derived(
		`col-span-full grid grid-cols-subgrid content-start ${
			twoUp
				? 'min-[600px]:max-[840px]:col-span-1 min-[600px]:max-[840px]:grid-cols-[22px_max-content_minmax(0,1fr)] min-[600px]:max-[840px]:gap-x-2'
				: ''
		}`
	);
	// A divider under every row but a group's last; a group broken across the
	// columns keeps it under the left column's last row only while they stack.
	const rowRule = (part: ColumnPart, index: number) =>
		index === groups[part.group].ingredients.length - 1
			? ''
			: index === part.to - 1
				? 'border-b min-[600px]:max-[840px]:border-b-0'
				: 'border-b';
	/**
	 * A fold changes its row's height on every frame, and WebKit lays out
	 * every row on the list's columns again each time: with 78 it drew every
	 * second frame. While one runs, the rows hold the amounts' column as
	 * measured instead of the `subgrid`, so only the folding row is laid out
	 * and no amount moves. Held before the fold is there, so its first layout
	 * is the rows' only one, and on the rows themselves: a property they
	 * inherit would restyle all that is in them.
	 */
	let grid = $state<HTMLElement>();
	let held: HTMLElement[] = [];
	function holdColumns() {
		if (!grid || held.length || prefersReducedMotion.current) return;
		const [tick, amount] = getComputedStyle(grid).gridTemplateColumns.split(' ');
		held = [...grid.querySelectorAll<HTMLElement>(':scope > div > ul > li')];
		for (const row of held) row.style.gridTemplateColumns = `${tick} ${amount} minmax(0, 1fr)`;
	}
	/** Svelte's transition events do not bubble: caught on their way down. */
	function freeColumns(event: Event) {
		const folds = [...grid!.querySelectorAll('[data-thread-panel]')];
		if (!folds.includes(event.target as Element)) return;
		// ponytail: a row taken away in mid-fold never says it is done; the next fold frees them.
		if (folds.some((fold) => fold !== event.target && fold.getAnimations().length)) return;
		for (const row of held) row.style.gridTemplateColumns = '';
		held = [];
	}
	// Rows in a thread and rows that open one start at the top with a fixed
	// inset, so the guide line meets their tick however far the name wraps;
	// one line fills them like any other row.
	const topRow = 'min-h-11 content-start pt-[11px] pb-2 md:min-h-10 md:pt-[9px]';
	const nameSize = $derived(nested ? 'text-body-sm' : 'text-body');
	/** The keys of a line's tick: its own, or those of the recipe it links. */
	const keysAt = (g: number, i: number) =>
		lineKeys(
			tickKey(recipeId, g, i),
			linkOf(groups[g].ingredients[i], linked)?.recipe?.ingredientGroups
		);
	/** Ticked: the line, one ingredient of the recipe it links, or without `child` all of those. */
	function checkedAt(g: number, i: number, child?: { g: number; i: number }): boolean {
		const key = tickKey(recipeId, g, i);
		if (child) return isChecked(tickKey(key, child.g, child.i));
		return keysAt(g, i).every(isChecked);
	}
	/** What the slip puts on a list, as the add dialog opens with it. */
	const { selected: open, total } = $derived.by(() => {
		const hosts = hostsOf(groups, linked);
		return countLines(
			hosts.map((host) => ({
				lines: hostLines(host),
				picked: { size: preselectedOf(host, recipeId, isChecked).length }
			})),
			ownKeys(groups, hosts),
			new Set(preselected(recipeId, groups, isChecked))
		);
	});
</script>

<div class={nested ? '' : 'rounded-2xl bg-surface px-6 pt-[22px] pb-2.5'}>
	{#if scaled && !nested && unfold}
		<!-- A group heading starts its column without a top margin, so the hint keeps the gap. -->
		<p
			class="text-caption font-medium text-text-muted {groups[0]?.name ? 'mb-5' : 'mb-3'}"
			in:fade={{ duration: grow }}
		>
			{@render scaledHint(formatFactor(baseServings, servings))}
		</p>
	{/if}
	<!-- The factor is the hint's one figure: orange and semibold, as an amount. -->
	{#snippet scaledHint(factor: string)}
		{@const hint = m.servings_scaled_hint({ servings: formatServings(servings), factor })}
		{@const at = hint.lastIndexOf(`×${factor}`)}
		{#if at < 0}{hint}{:else}{hint.slice(0, at)}<span
				class="font-semibold text-accent-foreground dark:text-primary">×{factor}</span
			>{hint.slice(at + factor.length + 1)}{/if}
	{/snippet}
	{#snippet column(parts: ColumnPart[], right: boolean)}
		{#each parts as part (part.group)}
			{@const group = groups[part.group]}
			{@const groupIndex = part.group}
			{#if part.heading}
				<h3
					class="col-span-full font-display font-medium text-primary italic {nested
						? 'pt-3 pb-0.5 text-body-sm first:pt-2.5'
						: `mt-5 mb-2 text-body-lg ${right ? 'min-[600px]:max-[840px]:first:mt-0' : 'first:mt-0'}`}"
				>
					{group.name}
				</h3>
			{/if}
			<ul class="col-span-full grid grid-cols-subgrid">
				{#each group.ingredients.slice(part.from, part.to) as ingredient, i (i)}
					{@const ingredientIndex = part.from + i}
					{@const key = tickKey(recipeId, groupIndex, ingredientIndex)}
					{@const rowKeys = keysAt(groupIndex, ingredientIndex)}
					{@const ticked = rowKeys.filter(isChecked).length}
					{@const rowChecked = ticked === rowKeys.length}
					{@const host = linkOf(ingredient, linked)}
					{@const link = nested ? linkOf(ingredient, nested) : host}
					<!-- A stranger gets one level and is not told whether the next one was
					     deleted or is too deep: either way it is only an ingredient here. -->
					{@const own = link?.recipe
						? passiveLinks
						: !!nested && strangers && !!ingredient.linkedAs}
					{#if host?.recipe && unfold}
						<LinkedIngredient
							{ingredient}
							{passiveLinks}
							open={host.recipe.id === unfolded || undefined}
							link={{ ...host, recipe: host.recipe }}
							from={baseServings}
							to={servings}
							need={neededServings(groups, host.recipe, baseServings, servings)}
							{strangers}
							lineKey={key}
							onfold={holdColumns}
							class="{topRow} {rowRule(part, ingredientIndex)}"
						/>
					{:else}
						<li
							class="group/tick col-span-full grid grid-cols-subgrid items-baseline gap-x-2 border-dashed border-border {nested
								? topRow
								: 'min-h-11 content-center py-2 md:min-h-10'} {rowRule(part, ingredientIndex)}"
						>
							<IngredientTick
								id="{uid}-tick-{groupIndex}-{ingredientIndex}"
								label={linkTitle(ingredient, link)}
								checked={rowChecked}
								indeterminate={ticked > 0 && !rowChecked}
								ontoggle={() => toggleAll(rowKeys)}
							/>
							<!-- Cooks tap the word, not the circle: amount and name label the
						     checkbox, so the whole row ticks and the box stays the one control.
						     `contents` keeps both cells on the row's subgrid. -->
							<label
								for="{uid}-tick-{groupIndex}-{ingredientIndex}"
								class="contents cursor-pointer"
							>
								<IngredientLine
									{ingredient}
									{link}
									from={baseServings}
									to={servings}
									struck={rowChecked}
									{own}
									href={own || !link?.recipe?.slug
										? undefined
										: resolve('/recipes/[slug]', { slug: link.recipe.slug })}
									class={nameSize}
								>
									{#if link && !link.recipe && !strangers}
										<LinkGone />
									{/if}
								</IngredientLine>
							</label>
						</li>
					{/if}
				{/each}
			</ul>
		{/each}
	{/snippet}
	<!-- Two columns only on a tablet, where the stacked list spans the full card;
	     the split lives in splitColumns, so a column never ends on a stray divider.
	     Stacked, both columns share this grid, so every number ends on one edge;
	     side by side, each column lines up its own. -->
	<div
		bind:this={grid}
		onintroendcapture={freeColumns}
		onoutroendcapture={freeColumns}
		class="grid grid-cols-[22px_max-content_minmax(0,1fr)] content-start gap-x-2 {twoUp
			? 'min-[600px]:max-[840px]:grid-cols-2 min-[600px]:max-[840px]:gap-x-5'
			: ''}"
	>
		<div class="{columnGrid} min-w-0">{@render column(columns[0], false)}</div>
		{#if twoUp}
			<div
				class="{columnGrid} min-w-0 border-dashed border-border min-[600px]:max-[840px]:border-l min-[600px]:max-[840px]:pl-5"
			>
				{@render column(columns[1], true)}
			</div>
		{/if}
	</div>
	{#if copyable}
		<!-- One sheet with the list: the notches are page-colored circles centered on the tear line, so card and stub each lose half. -->
		<div class="relative -mx-6 mt-2.5 -mb-2.5">
			<div class="mx-[18px] dotted-rule" aria-hidden="true"></div>
			<span
				class="absolute top-0.5 -left-[11px] size-[22px] -translate-y-1/2 rounded-full bg-background"
				aria-hidden="true"
			></span>
			<span
				class="absolute top-0.5 -right-[11px] size-[22px] -translate-y-1/2 rounded-full bg-background"
				aria-hidden="true"
			></span>
			<!-- Title over a tray of actions; side by side only where the card is
			     wide enough for both whole (the stacked tablet card). A phone and
			     the desktop column always stack, so nothing wraps by chance. -->
			<div class="@container px-6 pt-4 pb-5">
				<div
					class="flex flex-col gap-3.5 @[34rem]:flex-row @[34rem]:items-center @[34rem]:justify-between @[34rem]:gap-8"
				>
					<span class="min-w-0">
						<span
							id="{uid}-slip-title"
							class="block font-display text-body-lg/normal font-medium text-primary italic"
						>
							{m.ingredients_slip_title()}
						</span>
						<span id="{uid}-slip" class="block text-caption text-text-muted">
							{open === 0
								? m.ingredients_slip_done()
								: total === 1
									? m.ingredients_slip_count_one({ open, servings: formatServings(servings) })
									: m.ingredients_slip_count({ open, total, servings: formatServings(servings) })}
						</span>
					</span>
					{#if addable || open > 0}
						<!-- A tray pressed into the stub: the primary is a ticket across
						     it, punched like the slip, with the quieter keys under it. -->
						<!-- Copy alone (a recipe not the reader's own) is a plain key: a
						     tray says "a set of actions". -->
						<div
							role="group"
							aria-labelledby="{uid}-slip-title"
							class="@container/tray flex shrink-0 flex-col gap-1.5 @[34rem]:w-88 {addable
								? '-mx-3 rounded-2xl bg-background p-1.5 inset-shadow-hole @[34rem]:mx-0'
								: ''}"
						>
							{#if addable}
								<button
									type="button"
									onclick={addToList}
									class="relative {key} min-h-12 gap-2 px-3 py-1.5 text-body-sm md:min-h-11 {open ===
									0
										? 'text-accent-foreground dark:text-primary'
										: 'text-primary-foreground drop-shadow-lift'} {focus}"
								>
									<!-- Everything at home: nothing is left to add, so the ticket
									     is quiet, still there for adding on purpose. -->
									<span
										class="ticket absolute inset-0 rounded-lg {open === 0
											? 'bg-surface dark:inset-ring dark:inset-ring-border'
											: 'bg-primary'}"
										aria-hidden="true"
									></span>
									<ShoppingBasket class="relative size-[18px] shrink-0" aria-hidden="true" />
									<span class="relative">{m.ingredients_slip_add()}</span>
								</button>
							{/if}
							<!-- Side by side while both labels fit; stacked when the text is
							     large (the query is in rem, which grows with it). -->
							<div class="flex gap-1.5 empty:hidden @max-[15rem]/tray:flex-col">
								{#if open > 0}
									<button
										type="button"
										aria-describedby="{uid}-slip"
										onclick={async () => {
											if (
												await copyText(
													shoppingList(groups, baseServings, servings, checkedAt, linked),
													m.ingredients_slip_copied()
												)
											) {
												slipIcon?.play();
											}
										}}
										class="{key} {quiet} {focus}"
									>
										<CopyIcon bind:this={slipIcon} class="size-[18px] shrink-0" />
										{m.ingredients_slip_copy()}
									</button>
								{/if}
								{#if addable && title}
									<button
										type="button"
										aria-haspopup="dialog"
										onclick={addToPlan}
										class="{key} {quiet} {focus}"
									>
										<CalendarPlus class="size-[18px] shrink-0" aria-hidden="true" />
										{m.plan_add_from_recipe()}
									</button>
								{/if}
							</div>
						</div>
					{/if}
				</div>
			</div>
		</div>
	{/if}
</div>
{#if addable && AddToListDialog}
	<AddToListDialog
		bind:open={adding}
		{recipeId}
		{groups}
		{linked}
		{baseServings}
		{servings}
		{title}
	/>
{/if}
{#if addable && title && AddToPlanDialog}
	<AddToPlanDialog bind:open={planning} {recipeId} {title} {servings} {cover} {onplanned} />
{/if}

<style>
	/* The ticket's hover veil is on the ticket, not under it: the button
	   behind the mask shows only at the notches. The same veil as the
	   `hover-tint` utility in app.css; change both together. */
	@media (hover: hover) {
		button:hover > .ticket {
			background-image: linear-gradient(color-mix(in oklab, currentColor 14%, transparent) 0 0);
		}
	}
	/* The ticket's punched sides, the tray showing through. A mask takes only
	   alpha, so the gradient's color is no color of the design. */
	.ticket {
		--notch: 7px;
		mask:
			radial-gradient(circle at 0 50%, transparent var(--notch), black calc(var(--notch) + 0.5px))
				left / 51% 100% no-repeat,
			radial-gradient(
					circle at 100% 50%,
					transparent var(--notch),
					black calc(var(--notch) + 0.5px)
				)
				right / 51% 100% no-repeat;
	}
</style>
