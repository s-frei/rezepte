<script lang="ts">
	import { tick } from 'svelte';
	import { flip, type FlipParams } from 'svelte/animate';
	import { prefersReducedMotion } from 'svelte/motion';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import Minus from '@lucide/svelte/icons/circle-minus';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import X from '@lucide/svelte/icons/x';
	import { DropdownMenu } from 'bits-ui';
	import { dragHandleZone, SOURCES, TRIGGERS, type DndEvent } from 'svelte-dnd-action';
	import type { CollectionRecipe } from '#lib/api/collections.js';
	import { Announcement } from '#lib/announcement.svelte.js';
	import DragHandle from '#lib/components/editor/DragHandle.svelte';
	import DropSlot from '#lib/components/editor/DropSlot.svelte';
	import RecipeOption from '#lib/components/editor/RecipeOption.svelte';
	import MenuContent from '#lib/components/ui/MenuContent.svelte';
	import MenuItem from '#lib/components/ui/MenuItem.svelte';
	import MenuSeparator from '#lib/components/ui/MenuSeparator.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import {
		applyDrag,
		flashPlaced,
		isShadow,
		liftDragged,
		slotHeight,
		zoneOptions
	} from '#lib/recipe/dnd.js';

	/**
	 * The collection's recipes as rows to arrange, on the recipe editor's
	 * drag and drop. On a phone a row's menu also moves it one place up or
	 * down and takes it out; on a computer the row ends in a quiet x.
	 */
	let {
		recipes = $bindable([]),
		onremove
	}: {
		recipes: CollectionRecipe[];
		/** The row's x or its menu's "Take out": the caller holds it for Undo. */
		onremove: (index: number) => void;
	} = $props();

	const FLIP_DURATION = $derived(prefersReducedMotion.current ? 0 : 150);
	/**
	 * `flip` for the rows the screen shows before or after a move. A row that
	 * moves unseen takes its place at once: one row taken out of 500 started
	 * 1,000 animations, each restyling its row twice, and the next frame took
	 * a second on a phone.
	 */
	function flipSeen(node: Element, rects: { from: DOMRect; to: DOMRect }, params: FlipParams) {
		const seen = (rect: DOMRect) => rect.bottom > 0 && rect.top < window.innerHeight;
		return flip(node, rects, seen(rects.from) || seen(rects.to) ? params : { duration: 0 });
	}
	let slot = $state(0);
	const said = new Announcement();
	let list = $state<HTMLUListElement>();

	/** The row a keyboard drag holds, drawn lifted like a pressed one. */
	let held = $state<string | null>(null);

	function reorder(event: CustomEvent<DndEvent<CollectionRecipe>>) {
		const { id, source, trigger } = event.detail.info;
		if (source === SOURCES.KEYBOARD) held = trigger === TRIGGERS.DRAG_STOPPED ? null : String(id);
		slot = slotHeight(event) ?? slot;
		applyDrag(event, recipes, (items) => (recipes = items));
	}

	/** The dragged copy shows the place it would land on, as the rows under it renumber. */
	function numberDragged(element?: HTMLElement, _data?: unknown, index?: number) {
		liftDragged(element);
		const at = element?.querySelector('[data-position]');
		if (at && index !== undefined) at.textContent = String(index + 1);
	}

	/** The menu's "Move up" and "Move down": one place, announced, lit where it landed. */
	async function move(index: number, by: -1 | 1) {
		const to = index + by;
		const next = [...recipes];
		const [row] = next.splice(index, 1);
		next.splice(to, 0, row);
		recipes = next;
		said.say(m.collection_recipe_moved({ title: row.title, position: to + 1, count: next.length }));
		await tick();
		flashPlaced(list?.children[to]);
	}
</script>

<p class="sr-only" aria-live="polite">{said.text}</p>
<!-- The `aria-label`s are what svelte-dnd-action reads out while dragging. -->
<ul
	bind:this={list}
	use:dragHandleZone={{
		...zoneOptions(recipes, 'collection-recipe', FLIP_DURATION),
		transformDraggedElement: numberDragged
	}}
	onconsider={reorder}
	onfinalize={reorder}
	aria-label={m.collection_section_recipes()}
	data-collection-rows
>
	{#each recipes as recipe, index (recipe.id)}
		<li
			animate:flipSeen={{ duration: FLIP_DURATION }}
			aria-label={recipe.title}
			class="list-none outline-none [--flash-offset:1px] data-lift:relative data-lift:z-10"
			data-slot={isShadow(recipe) ? '' : undefined}
			data-lift={held === recipe.id ? 'up' : undefined}
			style:height={isShadow(recipe) ? `${slot}px` : undefined}
		>
			{#if isShadow(recipe)}
				<DropSlot />
			{:else}
				<!-- A hairline above each row but the first and the one under the slot. -->
				<div
					class="lift-row relative flex min-h-15 items-center gap-2.5 border-t border-border in-data-[lift=up]:border-t-transparent in-[[data-slot]+li]:border-t-0 in-[li:first-child]:border-t-0 max-md:py-1.5 md:gap-3"
				>
					<DragHandle
						label={m.collection_recipe_reorder({ title: recipe.title, position: index + 1 })}
						position={index + 1}
						held={held === recipe.id}
						class="relative min-w-13 shrink-0 content-center tabular-nums **:data-position:flex-1 **:data-position:text-center"
					/>
					<RecipeOption {recipe} />

					<!-- Phone: up, down and out behind one menu. The glyph ends on the
					     row's edge, its tap area hangs over, and so does the x's. -->
					<DropdownMenu.Root>
						<DropdownMenu.Trigger
							aria-label={m.collection_recipe_menu({ title: recipe.title })}
							data-row-menu
							data-take-out
							class="group/menu -mr-3.5 inline-flex size-11 shrink-0 items-center justify-center text-text-muted outline-none hover:text-text data-[state=open]:text-text md:hidden"
						>
							<span
								class="flex size-8 items-center justify-center rounded-pill transition group-hover/menu:bg-current/14 group-focus-visible/menu:outline-2 group-focus-visible/menu:outline-offset-2 group-focus-visible/menu:outline-primary group-data-[state=open]/menu:bg-current/14"
							>
								<Ellipsis class="size-5" aria-hidden="true" />
							</span>
						</DropdownMenu.Trigger>
						<MenuContent align="end" collisionPadding={16} class="w-52">
							<MenuItem disabled={index === 0} onSelect={() => move(index, -1)}>
								<ArrowUp class="size-4" aria-hidden="true" />{m.collection_recipe_up()}
							</MenuItem>
							<MenuItem disabled={index === recipes.length - 1} onSelect={() => move(index, 1)}>
								<ArrowDown class="size-4" aria-hidden="true" />{m.collection_recipe_down()}
							</MenuItem>
							<MenuSeparator />
							<MenuItem variant="destructive" onSelect={() => onremove(index)}>
								<Minus class="size-4" aria-hidden="true" />{m.collection_recipe_out()}
							</MenuItem>
						</MenuContent>
					</DropdownMenu.Root>

					<!-- eslint-disable-next-line design/raw-button-look -- a row's x, the design system's muted icon -->
					<button
						type="button"
						onclick={() => onremove(index)}
						data-take-out
						aria-label={m.collection_recipe_remove({ title: recipe.title })}
						class="tap-44 -mr-3.25 hidden size-9 shrink-0 items-center justify-center rounded-pill text-text-muted transition hover:bg-current/10 hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary md:flex"
					>
						<X class="size-4" aria-hidden="true" />
					</button>
				</div>
			{/if}
		</li>
	{/each}
</ul>
