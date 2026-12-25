<script lang="ts" module>
	import type { RecipeCard as RecipeCardData } from '#lib/api/recipes.js';
	import { tileRatio } from '#lib/images/focus.js';

	/** The recipe's overview card without its cover, which the dialog sets. */
	export type CardDraft = Omit<
		RecipeCardData,
		'coverImageId' | 'coverWidth' | 'coverHeight' | 'coverFocus'
	>;

	/**
	 * The recipe page's cover at both ends of its stretch (4:3 up to 2:3),
	 * the card's tile and the meal plan's square, for a photo of `ratio`: the
	 * tile keeps some of the photo's own shape.
	 */
	export const recipeFocusShapes = (ratio: number) => [4 / 3, 2 / 3, tileRatio(ratio), 1];
</script>

<script lang="ts">
	import { innerWidth } from 'svelte/reactivity/window';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import CalendarDays from '@lucide/svelte/icons/calendar-days';
	import RecipeCard from '#lib/components/recipe/RecipeCard.svelte';
	import RecipeGrid from '#lib/components/recipe/RecipeGrid.svelte';
	import { PAGE_COLUMN } from '#lib/components/shell/AppShell.svelte';
	import { cardSize } from '#lib/recipe/card-size.svelte.js';
	import { TILE_MAX } from '#lib/images/focus.js';
	import { m } from '#lib/paraglide/messages.js';
	import { FOCUS_CAPTION, type FocusView } from './ImageFocusDialog.svelte';

	let { card, view }: { card: CardDraft; view: FocusView } = $props();

	const long = $derived(!view.phone);

	// The card preview is the overview's own card with this photo as its
	// cover, laid out as wide as a card on "/" is on this device: the
	// overview's grid, out of sight and as wide as the window, gives that
	// width in its first cell. Where it does not fit the preview's slot the
	// whole card is scaled down, so it is the same picture, only smaller.
	// The point is a getter: the card re-places its photo as it moves, and
	// nothing else on it lays out again.
	const preview = $derived({
		...card,
		coverImageId: view.photo.key,
		coverWidth: view.photo.width,
		coverHeight: view.photo.height,
		get coverFocus() {
			return view.focus;
		}
	});
	let cell = $state<DOMRectReadOnly>();
	let slotW = $state(0);
	let slotH = $state(0);
	let cardH = $state(0);
	// On a phone the card's slot holds the tallest the card can grow to: its
	// height without the room it grew (`onheight`, measured with that room
	// in one read) plus the most that room can be, a third of the flattest
	// tile. The card hangs from the slot's top, so moving the point never
	// resizes the slot, and the stage above, which takes what the slot
	// leaves, stays put under the finger.
	let baseH = $state(0);
	const tallest = $derived(baseH && cell?.width ? baseH + cell.width / TILE_MAX / 3 : 0);
	const zoom = $derived(
		cell?.width ? Math.min(1, slotW / cell.width, !view.phone && cardH ? slotH / cardH : 1) : 0
	);
</script>

<!-- Each preview is the place itself in small: the recipe page's cover, the
     overview's own card, a meal plan entry. Pointing at the cover or the
     plan entry draws its crop onto the photo. Under the phone's stage they
     sit in a row; beside the stage they are the column's items. -->
{#snippet figures()}
	<figure class="m-0" {...view.hover(4 / 3)}>
		<img
			src={view.src}
			alt=""
			class="block aspect-[4/3] w-full rounded-xl object-cover shadow-cover transition-[object-position] duration-200 motion-reduce:transition-none"
			style:object-position={view.pos(4 / 3)}
		/>
		<figcaption class={FOCUS_CAPTION}>
			<BookOpen class="size-3.5 shrink-0" aria-hidden="true" />
			{long ? m.images_focus_page() : m.images_focus_page_short()}
		</figcaption>
	</figure>
	<!-- `min-w-0`: the card's own width must not widen the phone's column.
	     Beside the stage the card takes the column's height the other two
	     leave, and is scaled to fit it as well. -->
	<figure class="m-0 min-w-0 {long ? 'flex min-h-0 flex-1 flex-col' : ''}">
		<!-- The overview's grid, measured out of sight (see `preview`). -->
		<div aria-hidden="true" inert class="relative h-0 overflow-hidden">
			<div class="invisible absolute top-0 left-0" style:width="{innerWidth.current}px">
				<div class={PAGE_COLUMN}>
					<RecipeGrid><div bind:contentRect={cell}></div></RecipeGrid>
				</div>
			</div>
		</div>
		<!-- Not a link here: a tap stays in the dialog. The size and the
		     columns the reader chose give the card its look, as RecipeGrid's
		     attributes do on "/". -->
		<div
			bind:clientWidth={slotW}
			bind:clientHeight={slotH}
			class="relative {long ? 'min-h-0 flex-1' : ''}"
			style:height={long ? undefined : `${tallest * zoom}px`}
		>
			{#if cell?.width}
				<div
					inert
					data-size={cardSize.desktop}
					data-wide={cardSize.phone === 1 || undefined}
					bind:offsetHeight={cardH}
					class="absolute {long ? 'bottom-0 origin-bottom-left' : 'top-0 origin-top-left'}"
					style:left="{(slotW - cell.width * zoom) / 2}px"
					style:width="{cell.width}px"
					style:scale={zoom}
				>
					<RecipeCard recipe={preview} src={view.photo.thumb} onheight={(px) => (baseH = px)} />
				</div>
			{/if}
		</div>
		<figcaption class="{FOCUS_CAPTION} flex-wrap">
			<LayoutGrid class="size-3.5 shrink-0" aria-hidden="true" />
			{long ? m.images_focus_card() : m.images_focus_card_short()}
			{#if long}
				<span class="basis-full font-normal">{m.images_focus_card_note()}</span>
			{/if}
		</figcaption>
	</figure>
	<figure class="m-0" {...view.hover(1)}>
		<div class="flex items-center gap-2 rounded-xl bg-surface p-1 shadow-card {long ? 'pr-2' : ''}">
			<img
				src={view.src}
				alt=""
				class="block aspect-square shrink-0 rounded-lg object-cover transition-[object-position] duration-200 motion-reduce:transition-none {long
					? 'size-10'
					: 'w-full'}"
				style:object-position={view.pos(1)}
			/>
			{#if long}
				<span class="line-clamp-2 min-w-0 text-micro leading-tight font-semibold text-text"
					>{card.title}</span
				>
			{/if}
		</div>
		<figcaption class={FOCUS_CAPTION}>
			<CalendarDays class="size-3.5 shrink-0" aria-hidden="true" />
			{long ? m.images_focus_plan() : m.images_focus_plan_short()}
		</figcaption>
	</figure>
{/snippet}

{#if view.phone}
	<div class="grid grid-cols-[4fr_3fr_3fr] items-end gap-3">
		{@render figures()}
	</div>
{:else}
	{@render figures()}
{/if}
