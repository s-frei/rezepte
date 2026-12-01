<script lang="ts">
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { parseDate } from '@internationalized/date';
	import type { RecipeDate } from '#lib/api/mealplan.js';
	import FaceStack from '#lib/components/ui/FaceStack.svelte';
	import PersonPeek from '#lib/components/ui/PersonPeek.svelte';
	import { planLabel, relativeDay, type pickShown } from '#lib/mealplan/recipe-dates.js';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import RecipePlanOverview from './RecipePlanOverview.svelte';

	// The recipe page's plan row: the page's one date (`pickShown`) as a
	// calendar block, the plan's name, "Planned · in 2 days" and the plan's
	// people. It opens every date of the recipe: a sheet on phones, a popover
	// of the row's width from md.
	let {
		dates,
		today,
		shown
	}: { dates: RecipeDate[]; today: string; shown: ReturnType<typeof pickShown> } = $props();

	const titleId = $props.id();
	const locale = $derived(getLocale());
	let open = $state(false);
	// A past date's phone strip: a wash of text on the card, written out so
	// the faces' ring can cut them from the very same tone.
	const pastGround = 'bg-[color-mix(in_oklab,var(--color-text)_4%,var(--color-surface))]';
	const pastRing = 'ring-[color-mix(in_oklab,var(--color-text)_4%,var(--color-surface))]';

	/** "Dez" / "Dec": the month as a calendar's tab writes it, de's dot dropped. */
	const month = (day: string) =>
		new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' })
			.format(parseDate(day).toDate('UTC'))
			.replace(/\.$/, '');
</script>

{#if shown}
	{@const { date, kind } = shown}
	{@const past = kind === 'recent'}
	<!-- Phones: the card's honey strip (neutral when past). From md: a row of
	     its own under the card, a hairline and no fill; `w-0 min-w-full` keeps
	     its text out of the card's width, so a long name truncates. -->
	<PersonPeek
		bind:open
		hover={false}
		labelledby={titleId}
		class="flex w-0 min-w-full items-center gap-3 py-2.5 pr-3 pl-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary md:rounded-xl md:border md:border-border md:bg-transparent md:px-3.5 md:hover:not-data-[state=open]:bg-text/4 {past
			? pastGround
			: 'bg-plan-soft'}"
		panelClass="flex max-h-(--bits-popover-content-available-height) w-(--bits-popover-anchor-width) flex-col overflow-hidden border border-popover-border bg-popover"
	>
		{#snippet trigger()}
			<span
				class="w-10 shrink-0 overflow-hidden rounded-sm bg-surface text-center ring-1 {past
					? 'ring-border'
					: 'ring-plan-foreground/20'}"
			>
				<span
					class="block border-b text-label leading-[15px] font-semibold tracking-normal {past
						? 'border-border bg-text/6 text-text-muted'
						: 'border-plan-foreground/16 bg-plan-soft text-plan-foreground'}"
					>{month(date.day)}</span
				>
				<span
					class="block font-display text-card leading-[23px] font-semibold {past
						? 'text-text-muted'
						: 'text-text'}">{parseDate(date.day).day}</span
				>
			</span>
			<span class="flex min-w-0 flex-1 flex-col">
				<span class="truncate text-body leading-5 font-semibold">{planLabel(date)}</span>
				<span class="truncate text-caption leading-4.5 text-text-muted">
					<b class="font-semibold {past ? '' : 'text-plan-foreground'}"
						>{kind === 'today'
							? m.recipe_plan_today()
							: past
								? m.recipe_plan_last()
								: m.recipe_plan_planned()}</b
					>{#if kind !== 'today'}{` · ${relativeDay(date.day, today, locale)}`}{/if}
				</span>
			</span>
			<FaceStack
				people={date.people}
				slots={3}
				size="xs-plus"
				ring="md:ring-background {past ? pastRing : 'ring-plan-soft'}"
				class="shrink-0 max-[339px]:hidden"
			/>
			<ChevronRight class="size-4.5 shrink-0 text-text-muted" aria-hidden="true" />
			<!-- The row's own words name it; this says what a tap does. -->
			<span class="sr-only">{m.recipe_plan_open()}</span>
		{/snippet}
		{#snippet card(sheet)}
			{#if sheet}
				<RecipePlanOverview {dates} {today} {titleId} sheet onnavigate={() => (open = false)} />
			{:else}
				<!-- A weekly dish has dozens of dates: the popover stops at the
				     screen's edge and its rounded frame clips a plain scroller.
				     No `overscroll-contain`: the recipe under it keeps scrolling. -->
				<div class="min-h-0 overflow-y-auto px-4.5 py-3.5">
					<RecipePlanOverview
						{dates}
						{today}
						{titleId}
						sheet={false}
						onnavigate={() => (open = false)}
					/>
				</div>
			{/if}
		{/snippet}
	</PersonPeek>
{/if}
