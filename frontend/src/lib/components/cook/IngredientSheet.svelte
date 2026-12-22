<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import { fade, fly } from 'svelte/transition';
	import { tick } from 'svelte';
	import type { Recipe } from '#lib/api/recipes.js';
	import IngredientList from '#lib/components/recipe/IngredientList.svelte';
	import ServingsStepper from '#lib/components/recipe/ServingsStepper.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import type { Servings } from '#lib/recipe/servings.svelte.js';
	import { ingredientCount } from '#lib/shopping/add.js';
	import { m } from '#lib/paraglide/messages.js';
	import { backEntry } from '#lib/ui/back-entry.svelte.js';

	let {
		open = $bindable(false),
		recipe,
		servings,
		wakeLockActive,
		amount,
		unfolded
	}: {
		open?: boolean;
		recipe: Recipe;
		/** The page's store - the same instance the step view will read in later phases. */
		servings: Pick<Servings, 'value' | 'base' | 'scaled' | 'set' | 'reset'>;
		/** Shows the "Bildschirm bleibt an" caption only while a lock is really held. */
		wakeLockActive: boolean;
		/** A linked recipe inside another's cook mode: how much of it is cooked, "1 of 3 servings". */
		amount?: string;
		/** The id of a linked recipe the sheet opens at, unfolded. */
		unfolded?: string;
	} = $props();

	// Inside another recipe those it links are ingredients here.
	const count = $derived(
		ingredientCount(recipe.ingredientGroups, amount ? [] : recipe.linkedRecipes)
	);
	const duration = $derived(prefersReducedMotion.current ? 0 : 250);
	/** The backdrop fades a touch faster than the panel flies in. */
	const fadeDuration = $derived(prefersReducedMotion.current ? 0 : 200);
	const resetFade = $derived(prefersReducedMotion.current ? 0 : 150);

	// Move focus into the panel when it opens so keyboard users land on the
	// sheet, and back onto the collapsed card when it closes, so they never
	// have to find their place again.
	let restoreFocus = $state(false);

	// A card or a name in the step that opened the sheet gets the focus back
	// itself; the collapsed card, invisible meanwhile, takes it as it returns.
	let opener: HTMLElement | null = null;

	function focusOnMount(node: HTMLElement) {
		opener = unfolded ? (document.activeElement as HTMLElement | null) : null;
		node.focus();
	}

	// The browser's Back closes the open sheet.
	const leave = backEntry(
		'sheet',
		() => open,
		(on) => (on ? (open = true) : closed())
	);

	function closed() {
		if (!open) return;
		const back = opener;
		restoreFocus = !back;
		open = false;
		void tick().then(() => back?.focus());
	}

	/** Every close path goes through here, so focus always comes back. */
	export async function close(): Promise<unknown> {
		if (!open) return;
		closed();
		return leave();
	}

	/** Brings the line the sheet was opened for to the top of the list. */
	function showUnfolded(list: HTMLElement) {
		const line = unfolded && list.querySelector(`[data-linked="${CSS.escape(unfolded)}"]`);
		if (line) list.scrollTop += line.getBoundingClientRect().top - list.getBoundingClientRect().top;
	}

	// The sheet owns Escape while it is open: it closes the list instead of
	// leaving cooking mode. The page's own handler stands down for as long
	// as `open` is true.
	function onkeydown(event: KeyboardEvent) {
		if (!open || event.key !== 'Escape') {
			return;
		}
		event.preventDefault();
		close();
	}

	const handleClass = 'flex w-full flex-col items-center px-5 pt-2 pb-3';
</script>

<svelte:window {onkeydown} />

<!-- The collapsed card stays mounted while the sheet is open, only invisible:
     unmounting it would take its height out of the column and shift the step
     underneath. `visibility: hidden` also removes it from the tab order and
     the accessibility tree, so the open sheet's `aria-modal` stays truthful. -->
<button
	type="button"
	onclick={() => (open = true)}
	aria-expanded={open}
	class="mx-auto w-full max-w-[640px] shrink-0 rounded-t-3xl bg-background shadow-sheet {handleClass} {open
		? 'invisible'
		: ''}"
	{@attach (node) => {
		if (restoreFocus) {
			node.focus();
			restoreFocus = false;
		}
	}}
>
	<span class="h-1 w-9 rounded-pill bg-handle" aria-hidden="true"></span>
	<span class="mt-2 text-body-sm font-semibold text-balance"
		>{amount
			? m.cook_sheet_summary_amount({ count, amount })
			: m.cook_sheet_summary({ count })}</span
	>
	{#if wakeLockActive}
		<span class="mt-0.5 text-label tracking-normal text-text-muted">{m.cook_wake_lock()}</span>
	{/if}
</button>

{#if open}
	<button
		type="button"
		aria-label={m.cook_sheet_close()}
		onclick={close}
		class="fixed inset-0 z-50 bg-overlay"
		transition:fade={{ duration: fadeDuration }}
	></button>
	<div
		role="dialog"
		aria-modal="true"
		aria-label={m.recipe_ingredients()}
		tabindex="-1"
		{@attach focusOnMount}
		class="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-(--sheet-height) w-full max-w-[640px] flex-col rounded-t-3xl bg-background shadow-sheet outline-none"
		transition:fly={{ y: 200, duration }}
	>
		<button type="button" onclick={close} aria-expanded="true" class={handleClass}>
			<span class="h-1 w-9 rounded-pill bg-handle" aria-hidden="true"></span>
			<span class="mt-2 text-body-sm font-semibold">{m.cook_sheet_summary({ count })}</span>
		</button>
		<div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 pb-3">
			<ServingsStepper
				value={servings.value}
				label={amount}
				ground="sheet"
				changed={servings.scaled}
				onchange={(next) => servings.set(next)}
			/>
			{#if servings.scaled}
				<span in:fade={{ duration: resetFade }} class="ml-auto flex max-[340px]:ml-1">
					<Button variant="text" onclick={() => servings.reset()}>
						{m.servings_reset()}
					</Button>
				</span>
			{/if}
		</div>
		<div class="min-h-0 flex-1 overflow-y-auto px-4 pb-6" {@attach showUnfolded}>
			<IngredientList
				recipeId={recipe.id}
				groups={recipe.ingredientGroups}
				servings={servings.value}
				baseServings={servings.base}
				linked={recipe.linkedRecipes}
				unfold={!amount}
				{unfolded}
				passiveLinks
			/>
		</div>
	</div>
{/if}
