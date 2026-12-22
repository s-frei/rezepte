<script lang="ts">
	import BookPlus from '@lucide/svelte/icons/book-plus';
	import Plus from '@lucide/svelte/icons/plus';
	import { m } from '#lib/paraglide/messages.js';
	import { addDot } from './AddButton.svelte';

	/**
	 * A group's add control, `AddButton`'s tint split in two: the ingredient,
	 * the main action, takes the room on the right, where the thumb rests; a
	 * recipe the content-wide part on the left.
	 */
	let {
		groupId,
		disabled = false,
		linksFull = false,
		describedby,
		oningredient,
		onrecipe
	}: {
		groupId: string;
		disabled?: boolean;
		/** Only the recipe is disabled. */
		linksFull?: boolean;
		/** The id of the note that says why they are disabled. */
		describedby?: string;
		oningredient: () => void;
		onrecipe: () => void;
	} = $props();

	const half =
		'flex h-11 min-w-0 items-center gap-1.5 font-semibold text-accent-foreground transition hover:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:opacity-45 motion-reduce:transition-none @xl:h-10';
</script>

<div
	class="grid grid-cols-[auto_1px_minmax(0,1fr)] items-stretch overflow-hidden rounded-md bg-accent/55 ring-1 ring-accent-foreground/25 ring-inset"
>
	<button
		type="button"
		id="ingredient-add-recipe-{groupId}"
		aria-label={m.editor_link_add()}
		title={m.editor_link_add()}
		aria-describedby={describedby}
		onclick={onrecipe}
		disabled={disabled || linksFull}
		class="{half} justify-center rounded-l-md px-3 text-body-sm max-[340px]:gap-1 max-[340px]:px-1.75"
	>
		<BookPlus class="size-4 shrink-0" strokeWidth={2.25} aria-hidden="true" />
		{m.editor_link_recipe()}
	</button>
	<span aria-hidden="true" class="my-2.5 bg-accent-foreground/20"></span>
	<button
		type="button"
		id="ingredient-add-{groupId}"
		aria-describedby={disabled ? describedby : undefined}
		onclick={oningredient}
		{disabled}
		class="{half} rounded-r-md pr-1.5 pl-2.5 text-left text-body leading-tight max-[340px]:justify-center max-[340px]:gap-1 max-[340px]:pr-1.5 max-[340px]:pl-0 max-[340px]:text-body-sm @md:gap-2 @md:pr-3 @md:pl-3.25 @md:text-input"
	>
		<span class="{addDot} max-[340px]:size-5"
			><Plus class="size-3.5" strokeWidth={3} aria-hidden="true" /></span
		>
		{m.editor_ingredient_add_ghost()}
	</button>
</div>
