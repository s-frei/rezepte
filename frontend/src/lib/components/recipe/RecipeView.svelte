<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Tabs } from 'bits-ui';
	import {
		imageUrl,
		type ImageVariant,
		type RecipeContent,
		type StepPhoto
	} from '#lib/api/recipes.js';
	import TagChip from '#lib/components/ui/TagChip.svelte';
	import ImageGallery from './ImageGallery.svelte';
	import IngredientList from './IngredientList.svelte';
	import RecipeFacts from './RecipeFacts.svelte';
	import PlaceholderTile from './PlaceholderTile.svelte';
	import SourceCredit from './SourceCredit.svelte';
	import ServingsFact from './ServingsFact.svelte';
	import StepList from './StepList.svelte';
	import StepPhotoPreview from './StepPhotoPreview.svelte';
	import { fullList } from '#lib/recipe/ingredient-text.js';
	import { createServings } from '#lib/recipe/servings.svelte.js';
	import { copyText } from '#lib/recipe/share.svelte.js';
	import CopyIcon from '#lib/components/icons/CopyIcon.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		recipe,
		imageSrc,
		tagHref,
		onopenimage,
		byline,
		kicker,
		belowMeta,
		belowSource,
		plan,
		onplanned,
		footer,
		diary,
		diaryCount = 0,
		diaryNew = false,
		ondiaryopen,
		diaryFirst = false,
		addable = false,
		servingsAsked = null
	}: {
		/** The servings a link asked for (`?servings=` from the week), else the remembered ones. */
		servingsAsked?: number | null;
		recipe: RecipeContent;
		/** Offers "add to shopping list"; only the signed-in recipe page sets it. */
		addable?: boolean;
		/** Forwarded to `ImageGallery`; defaults there to the signed-in `imageUrl` route. */
		imageSrc?: (imageId: string, variant: ImageVariant) => string;
		/** A tag's destination. Omitted renders plain, non-interactive chips. */
		tagHref?: (tag: string) => string;
		/** Called with the index of the picture the caller tapped/clicked, for a lightbox it owns. */
		onopenimage: (index: number) => void;
		/** The line under the title, before the description - the detail page
		 * sets its favorite star, tasty heart and "tasty" people here, so the
		 * title keeps the whole width. */
		byline?: Snippet;
		/** Rendered at the end of the tag row above the title, which it opens
		 * even for a recipe without tags - the detail page's public-link
		 * marker lives here: a status of the recipe as a whole, which wraps
		 * with the tags instead of crowding the title. */
		kicker?: Snippet;
		/** The plan row in the facts card; only the signed-in recipe page sets it. */
		plan?: Snippet;
		/** Called once "Add to plan" has put the recipe on a plan. */
		onplanned?: () => void;
		/** Rendered after the facts card, mobile-only in practice - the detail
		 * page's sticky "start cooking" call to action lives here: it needs the
		 * slug-based cook route, which is not part of `RecipeContent`. */
		belowMeta?: Snippet;
		/** Rendered after the source line, closing the title block - the
		 * public page's "Shared by" ribbon and the recipe page's author
		 * ribbon (`PersonRibbon`) live here. */
		belowSource?: Snippet;
		/** Rendered after the ingredients/steps - the detail page puts `RecipeColophon` here. */
		footer?: Snippet;
		/** The second tab of the steps column - the detail page puts the
		 * comments here. Without it the column keeps its plain heading:
		 * the public share page and the share image never pass it, the comments
		 * stay among the members. */
		diary?: Snippet;
		/** The diary's entries, counted on its tab. */
		diaryCount?: number;
		/** Some entry is new for the reader: a dot on the diary tab. */
		diaryNew?: boolean;
		/** Called whenever the diary tab is chosen. */
		ondiaryopen?: () => void;
		/** Open on the diary instead of the steps; `ondiaryopen` is the caller's to call. */
		diaryFirst?: boolean;
	} = $props();

	const tabClass =
		'-mb-px inline-flex items-baseline gap-[7px] border-b-2 border-transparent pb-2.5 font-display text-card font-medium whitespace-nowrap text-text-muted transition-colors hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary data-[state=active]:border-text data-[state=active]:text-text md:text-heading';

	// One store per recipe: `$derived` re-creates it when `recipe` changes (a
	// caller reusing this component for another recipe), reading that
	// recipe's stored choice. Mutations go through `servings.set()`, not this
	// binding.
	const servings = $derived(createServings(recipe.id, recipe.servings, servingsAsked));
	let copyIcon = $state<CopyIcon>();

	// The photo a step's phrase opened, into the caller's lightbox from there.
	let photo = $state<{ photo: StepPhoto; anchor: HTMLElement; step: number } | null>(null);
	let photoOpen = $state(false);
</script>

<div class="mb-6 h-[260px] overflow-hidden rounded-3xl bg-surface p-3 md:hidden">
	{#if recipe.images.length > 0}
		<ImageGallery
			recipeId={recipe.id}
			title={recipe.title}
			images={recipe.images}
			coverId={recipe.coverImageId}
			layout="mobile"
			onopen={onopenimage}
			src={imageSrc}
		/>
	{:else}
		<PlaceholderTile
			id={recipe.id}
			title={recipe.title}
			size="detail"
			class="size-full rounded-2xl"
		/>
	{/if}
</div>

<!--
	The cover column is `minmax(0,420px)`, not a flat `420px`: a `1fr`
	track cannot shrink past its own min-content, and here that floor
	is the longest word of the title at 52px - 335px for "Königsberger".
	With a rigid 420px beside it the row demanded 795px, which is more
	than this card has between 768px (where the two columns appear) and
	about 858px, and the cover hung over the edge of the page. Letting
	the cover give way keeps the title's floor intact; above 858px the
	cover still takes its full 420px and nothing about this row changes.

	The text column keeps its plain `1fr` on purpose. `minmax(0,1fr)`
	there would take the floor out from under the title instead, and
	the word would leave its column rather than the cover leaving the
	page - the same overflow, one step further in.
-->
<div class="md:grid md:grid-cols-[1fr_minmax(0,420px)] md:items-start md:gap-10">
	<div>
		{#if recipe.tags.length > 0 || kicker}
			<div class="flex flex-wrap items-center gap-2">
				{#each recipe.tags as tag (tag)}
					{#if tagHref}
						<!-- `tagHref` is a caller-built address, not a route id this
						     component could resolve() itself. -->
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
						<a href={tagHref(tag)}><TagChip label={tag} /></a>
					{:else}
						<TagChip label={tag} />
					{/if}
				{/each}
				{@render kicker?.()}
			</div>
		{/if}
		<!-- The title has the column to itself. A long compound that still
		     does not fit a 320px phone breaks, as in cook mode, rather than
		     push the page sideways. -->
		<h1
			class="mt-3 font-display text-display-md font-medium wrap-break-word hyphens-auto [hyphenate-limit-chars:12_4_4] md:mt-4 md:text-display-xl"
		>
			{recipe.title}
		</h1>
		{#if byline}
			<div class="mt-3 flex flex-wrap items-center gap-x-2 gap-y-2">
				{@render byline()}
			</div>
		{/if}
		{#if recipe.description}
			<p class="mt-3 text-body-lg text-text-muted">{recipe.description}</p>
		{/if}
		<div class="mt-2 empty:hidden">
			<SourceCredit name={recipe.sourceName} url={recipe.sourceUrl} />
		</div>
		{@render belowSource?.()}
		{#snippet stepper()}
			<ServingsFact {servings} />
		{/snippet}
		<!-- The card turns into one row by the width it gets, not the screen's.
		     A container hides its content's width from the grid, so it carries
		     the card's floor itself, or the text column shrinks under it. -->
		<div class="@container mt-5 md:min-w-90">
			<RecipeFacts
				prepMinutes={recipe.prepMinutes}
				cookMinutes={recipe.cookMinutes}
				{plan}
				servings={stepper}
			/>
		</div>
		{#if belowMeta}
			{@render belowMeta()}
		{/if}
	</div>
	<div class="hidden md:block">
		{#if recipe.images.length > 0}
			<ImageGallery
				recipeId={recipe.id}
				title={recipe.title}
				images={recipe.images}
				coverId={recipe.coverImageId}
				layout="desktop"
				onopen={onopenimage}
				src={imageSrc}
			/>
		{:else}
			<PlaceholderTile
				id={recipe.id}
				title={recipe.title}
				size="detail"
				class="aspect-[4/3] rounded-3xl shadow-cover"
			/>
		{/if}
	</div>
</div>

<!-- Side by side from 840px, so the method keeps at least 420px for its text and
     tabs; stacked, the ingredients span the width and IngredientList sets them in
     two columns from 600px. One column below that is `minmax(0,1fr)`: an
     implicit track grows to its widest unbreakable row, and at 200% text the
     tabs widened it to 439px on a 360px phone. -->
<div
	class="mt-8 grid grid-cols-[minmax(0,1fr)] gap-8 min-[840px]:grid-cols-[minmax(300px,400px)_minmax(420px,1fr)] md:mt-10 md:gap-10"
>
	<section>
		<!-- A contents-sheet leader ties the copy action to the heading of the list it copies. -->
		<div class="mb-4 flex items-baseline gap-3">
			<h2 class="font-display text-heading font-medium">{m.recipe_ingredients()}</h2>
			<span
				class="h-1 flex-1 bg-[radial-gradient(circle,var(--color-handle)_1.6px,transparent_2px)] bg-[length:9px_4px] bg-repeat-x"
				aria-hidden="true"
			></span>
			<button
				type="button"
				aria-label={m.ingredients_copy_all()}
				onclick={async () => {
					if (
						await copyText(
							fullList(recipe.ingredientGroups, servings.base, servings.value),
							m.ingredients_copied()
						)
					) {
						copyIcon?.play();
					}
				}}
				class="relative inline-flex items-center gap-1.5 font-display text-card-sm font-medium text-primary italic underline-offset-4 transition after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
			>
				<CopyIcon bind:this={copyIcon} class="size-[15px]" />
				{m.ingredients_copy()}
			</button>
		</div>
		<IngredientList
			recipeId={recipe.id}
			groups={recipe.ingredientGroups}
			servings={servings.value}
			baseServings={servings.base}
			copyable
			{addable}
			columns
			title={recipe.title}
			cover={recipe.coverImageId}
			{onplanned}
		/>
	</section>
	<section>
		{#snippet steps()}
			<StepList
				steps={recipe.steps}
				groups={recipe.ingredientGroups}
				servings={servings.value}
				baseServings={servings.base}
				onphoto={(next, anchor, step) => {
					photo = { photo: next, anchor, step };
					photoOpen = true;
				}}
			/>
		{/snippet}
		{#if diary}
			<!-- The comments wait behind the method's heading, out of the reading
			     flow. Both panels stay mounted, so a half-written comment survives
			     a look at the steps; each recipe opens on its steps, or on the
			     diary when the caller asks. -->
			<!-- The tabs stand in for the method's heading, and wrap onto a second
			     line when 200% text leaves no room for both side by side. `?tab=comments` scrolls
			     to them (`recipe-diary`), clear of the phone's fixed 64px header. -->
			<h2 class="sr-only">{m.recipe_steps()}</h2>
			{#key recipe.id}
				<Tabs.Root
					value={diaryFirst ? 'diary' : 'steps'}
					onValueChange={(value) => value === 'diary' && ondiaryopen?.()}
				>
					<Tabs.List
						id="recipe-diary"
						class="mb-5.5 flex scroll-mt-20 flex-wrap items-end gap-x-5 gap-y-2 border-b border-border md:scroll-mt-8 md:gap-7.5"
					>
						<Tabs.Trigger value="steps" class={tabClass}>{m.recipe_steps()}</Tabs.Trigger>
						<Tabs.Trigger value="diary" class={tabClass}>
							{m.diary_title()}
							{#if diaryCount > 0}
								<span aria-hidden="true" class="text-card-sm font-normal text-primary italic"
									>{diaryCount}</span
								>
							{/if}
							<span class="sr-only"
								>{diaryCount === 0
									? m.diary_count_none()
									: diaryCount === 1
										? m.diary_count_one()
										: m.diary_count({ count: diaryCount })}</span
							>
							{#if diaryNew}
								<span class="size-[7px] rounded-full bg-primary" aria-hidden="true"></span>
								<span class="sr-only">{m.diary_new()}</span>
							{/if}
						</Tabs.Trigger>
					</Tabs.List>
					<!-- Paper gets the method, whichever tab is open. -->
					<Tabs.Content value="steps" class="print:block">{@render steps()}</Tabs.Content>
					<Tabs.Content value="diary" class="print:hidden">{@render diary()}</Tabs.Content>
				</Tabs.Root>
			{/key}
		{:else}
			<h2 class="mb-5 font-display text-heading font-medium">{m.recipe_steps()}</h2>
			{@render steps()}
		{/if}
	</section>
</div>

{#if footer}
	{@render footer()}
{/if}

<StepPhotoPreview
	bind:open={photoOpen}
	photo={photo?.photo ?? null}
	anchor={photo?.anchor ?? null}
	images={recipe.images}
	src={imageSrc ?? ((id, variant) => imageUrl(recipe.id, id, variant))}
	stepNumber={photo?.step ?? 1}
	onenlarge={onopenimage}
/>
