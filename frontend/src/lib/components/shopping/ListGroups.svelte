<script lang="ts">
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import Plus from '@lucide/svelte/icons/plus';
	import { getLocalTimeZone, today } from '@internationalized/date';
	import type { Snippet } from 'svelte';
	import type { ShoppingEntry } from '#lib/api/shopping.js';
	import { session } from '#lib/auth.svelte.js';
	import RecipeThumb, { coverOf } from '#lib/components/recipe/RecipeThumb.svelte';
	import LinkStamp from '#lib/components/shopping/LinkStamp.svelte';
	import { mondayOf } from '#lib/mealplan/week.js';
	import { planStamp } from '#lib/shopping/plan-ref.js';
	import ShoppingRow from '#lib/components/shopping/ShoppingRow.svelte';
	import DotLine from '#lib/components/ui/DotLine.svelte';
	import { formatServings } from '#lib/recipe/format.js';
	import { forRecipes, needParts, servingsLabel, typedNeed } from '#lib/recipe/links.js';
	import { departmentLabel } from '#lib/shopping/departments.js';
	import type { groupByDepartment, groupByRecipe, Row } from '#lib/shopping/rows.js';
	import { listView } from '#lib/shopping/view.svelte.js';
	import { LIT } from '#lib/ui/reveal.js';
	import { m } from '#lib/paraglide/messages.js';

	/**
	 * The open rows of a list, by department or by recipe (`listView`), on the
	 * list page and in shopping mode (`shop`: larger rows, no item sheet, no
	 * entry menu, and a recipe whose rows are all ticked drops out). On the
	 * list page (`stamps`) a planned block wears its plan's stamp, which
	 * names the day, and one added by hand says so. A recipe that links
	 * others ends in a line per linked one, which leads to that one's block
	 * (`onjump`); shopping mode leaves those lines out.
	 */
	let {
		departments,
		recipes,
		checkers,
		shop = false,
		flashIds = [],
		onToggle,
		onOpen,
		onjump,
		entryMenu,
		stamps = false
	}: {
		departments: ReturnType<typeof groupByDepartment>;
		recipes: ReturnType<typeof groupByRecipe>;
		checkers: boolean;
		shop?: boolean;
		/** The item just added: its row lights up once. */
		flashIds?: string[];
		onToggle: (row: Row) => void;
		onOpen?: (row: Row) => void;
		/** To the block of a linked recipe, by its entry's id. */
		onjump?: (entryId: string) => void;
		/** The ⋯ beside a recipe's title. */
		entryMenu?: Snippet<[ShoppingEntry]>;
		stamps?: boolean;
	} = $props();

	const flashing = $derived(new Set(flashIds));
	const thisMonday = mondayOf(today(getLocalTimeZone()).toString());
	/** Only beside planned blocks does "added by hand" tell anything. */
	const anyPlanned = $derived(recipes.some((g) => g.entry?.planId));

	const pointer = 'flex min-h-11 items-start gap-3 py-2.5';

	/** What an entry links: "1 serving Yeast dough", or that the list has none for it. */
	const pointers = (entry: ShoppingEntry, from: number) =>
		entry.links.map(({ entryId, recipeId, title }) => {
			const listed = recipeId && recipes.some((g) => g.entry?.recipeId === recipeId);
			const at = recipes.findIndex((g) => entryId && g.entry?.id === entryId);
			const needed = recipes[at]?.entry?.linked?.for.find((n) => n.entryId === entry.id);
			return !needed
				? {
						to: null,
						text: listed ? m.link_not_counted({ title }) : m.link_not_on_list({ title })
					}
				: {
						to: entryId,
						// A block two recipes share stands after the first of them.
						Arrow: at < from ? ArrowUp : ArrowDown,
						text: `${servingsLabel(needed.need, needed.typed)} ${title}`
					};
		});
</script>

<!-- The book stands where the rows have their circle: nothing to tick here. -->
{#snippet pointed(text: string)}
	<span class="flex h-[1lh] w-[22px] shrink-0 items-center justify-center">
		<BookOpen class="size-4" aria-hidden="true" />
	</span>
	<span class="min-w-0 flex-1 break-words hyphens-auto [hyphenate-limit-chars:12_6_6]">{text}</span>
{/snippet}

{#snippet item(row: Row, bySource = false)}
	<ShoppingRow
		{checkers}
		{row}
		{bySource}
		{shop}
		flash={row.itemIds.some((id) => flashing.has(id))}
		{onToggle}
		{onOpen}
	/>
{/snippet}

{#if listView.current === 'department'}
	{#each departments as group (group.department)}
		<section>
			<h2
				class="mt-4.5 mb-0.5 flex items-baseline justify-between gap-3 font-display {shop
					? 'text-heading'
					: 'text-body-lg'} font-medium text-primary italic"
			>
				{departmentLabel(group.department)}
				<span
					class="font-sans {shop
						? 'text-body-sm'
						: 'text-caption'} font-semibold text-text-muted not-italic">{group.rows.length}</span
				>
			</h2>
			<ul>
				{#each group.rows as row (row.key)}
					{@render item(row)}
				{/each}
			</ul>
		</section>
	{/each}
{:else}
	{#each recipes as group, i (group.entry?.id ?? 'free')}
		{@const rows = group.rows.filter((r) => !r.checked)}
		{#if (group.entry && !shop) || rows.length > 0}
			<section
				data-entry-block={group.entry?.id}
				class="{LIT} scroll-mt-4 md:scroll-mt-24 {!shop && i > 0
					? 'mt-2 border-t border-border data-lit:border-transparent'
					: ''} {shop ? '' : '[&[data-lit]+section]:border-transparent'}"
			>
				<!-- A recipe's head, one for every block: picture, title and ⋯ share
				     the first line, however long the title; the plan stamp and the
				     servings, or what a linked recipe is for, run under them. -->
				<div
					class="{group.entry
						? 'grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3'
						: 'flex items-center gap-3'} pt-4 pb-1 {shop ? 'mt-2' : ''}"
				>
					{#if group.entry}
						<RecipeThumb
							recipeId={group.entry.recipeId}
							title={group.entry.title}
							tint={group.entry.recipeId ?? group.entry.id}
							image={coverOf(group.entry)}
							letter="font-medium"
							class="row-span-2 mt-0.5 size-10 shrink-0 rounded-lg text-body-lg"
						/>
						{@const plan = stamps ? planStamp(group.entry, session.user?.id, thisMonday) : null}
						<h2
							tabindex="-1"
							class="col-start-2 row-start-1 pt-[calc((2.75rem_-_1lh)/2)] pb-1 font-display text-card font-medium text-pretty break-words hyphens-auto outline-none [hyphenate-limit-chars:12_6_6]"
						>
							<!-- "Mi ·" stays one piece; with a stamp, the stamp names the day. -->
							{#if group.day && !stamps}<span class="text-text-muted">{group.day}&nbsp;·</span>{/if}
							{group.entry.title}
						</h2>
						<div class="col-start-3 row-start-1 md:mt-0.5">
							{@render entryMenu?.(group.entry)}
						</div>
						<!-- A container: the stamp's date gives way before its plan's name. -->
						<div
							class="@container col-span-2 col-start-2 row-start-2 min-w-0 {group.entry.linked
								? 'pt-1'
								: ''}"
						>
							<!-- How much of it first, then what it is for or where it came from. A
							     linked recipe's two are one above the other in every block, or in
							     a wide list side by side in every one, whatever their length. -->
							<div
								class="flex gap-x-2.5 gap-y-1 {group.entry.linked
									? 'flex-col @md:flex-row'
									: 'flex-wrap items-center'}"
							>
								<span
									class="text-caption text-text-muted {group.entry.linked ? '@md:shrink-0' : ''}"
								>
									<DotLine
										parts={group.entry.linked
											? needParts(
													group.entry.linked.need,
													group.entry.baseServings,
													group.entry.linked.whole,
													typedNeed(group.entry.linked.for)
												)
											: [formatServings(group.entry.servings)]}
									/>
								</span>
								{#if group.entry.linked}
									<span class="flex min-w-0 items-start gap-1 text-caption text-text-muted">
										<BookOpen
											class="mt-[calc((1lh_-_0.875rem)/2)] size-3.5 shrink-0"
											aria-hidden="true"
										/>
										<!-- Every name in full; only a word longer than the line is parted. -->
										<span class="min-w-0 break-words hyphens-auto [hyphenate-limit-chars:20_6_6]"
											>{forRecipes(group.entry.linked.for.map((n) => n.title))}</span
										>
									</span>
								{:else if plan}
									<LinkStamp
										kind="plan"
										label={plan.label}
										day={group.entry.planDay}
										href={plan.href}
										quiet={!plan.member}
									/>
								{:else if stamps && anyPlanned}
									<!-- Added by hand: said, not left to a missing stamp. -->
									<span class="text-caption whitespace-nowrap text-text-muted"
										>{m.link_single()}</span
									>
								{/if}
							</div>
						</div>
					{:else}
						<span
							aria-hidden="true"
							class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground"
						>
							<Plus class="size-[18px]" />
						</span>
						<div class="min-w-0 flex-1">
							<h2 class="font-display text-card font-medium">{m.list_free_items()}</h2>
							{#if !shop}
								<p class="text-caption text-text-muted">{m.list_free_items_hint()}</p>
							{/if}
						</div>
					{/if}
				</div>
				<ul>
					{#each rows as row (row.key)}
						{@render item(row, true)}
					{/each}
					{#if group.entry && !shop}
						{#each pointers(group.entry, i) as { to, Arrow, text }, l (l)}
							<li class="text-body text-text-muted">
								{#if to}
									<button
										type="button"
										onclick={() => onjump?.(to)}
										class="{pointer} w-full rounded-md text-left hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
									>
										{@render pointed(text)}
										<Arrow class="mt-[calc((1lh_-_1rem)/2)] size-4 shrink-0" aria-hidden="true" />
									</button>
								{:else}
									<p class={pointer}>{@render pointed(text)}</p>
								{/if}
							</li>
						{/each}
					{/if}
				</ul>
			</section>
		{/if}
	{/each}
{/if}
