<script lang="ts" module>
	import type { RecipeCard } from '#lib/api/recipes.js';

	/** One option: a recipe, or what the caller's `other` draws. */
	export type Option = {
		/** Its element id. */
		id: string;
		recipe?: RecipeCard;
		/** It cannot be taken; a recipe says why under its title. */
		blocked?: string | boolean;
		/** The element that says why instead. */
		describedby?: string;
		/** Left from the last answer: dimmed. */
		stale?: boolean;
	};
</script>

<script lang="ts" generics="T extends Option">
	import type { Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { keepFocus } from '#lib/ui/keep-focus.js';
	import { settleHeight, STALE_ROW } from '#lib/ui/settle-height.js';
	import RecipeOption from './RecipeOption.svelte';

	/**
	 * The options under a combobox that searches recipes: "Results" or
	 * "Recently changed" over them, a row each. Arrows and Enter are the
	 * field's (`optionKeys`). The box settles: it grows with the rows right
	 * away and shrinks only once they rest.
	 */
	let {
		id,
		options,
		current,
		query,
		answered,
		pending,
		whole = false,
		class: klass = '',
		ontake,
		onpoint,
		other,
		children
	}: {
		/** The list's element id, for the field's `aria-controls`. */
		id: string;
		options: T[];
		/** The highlighted one's id. */
		current: string | undefined;
		query: string;
		/** The rows answer a text; else they are the recipes changed last. */
		answered: boolean;
		pending: boolean;
		/** Titles in full, however long. */
		whole?: boolean;
		class?: string;
		ontake: (option: T) => void;
		/** The pointer is on an option that can be taken. */
		onpoint: (option: T) => void;
		/** Draws an option that is no recipe. */
		other?: Snippet<[T]>;
		/** Under the options. */
		children?: Snippet;
	} = $props();

	const recipes = $derived(options.some((option) => option.recipe));
</script>

<div
	{@attach settleHeight(
		() => pending,
		() => query
	)}
	class="overflow-y-clip transition-[height] duration-200 ease-out motion-reduce:transition-none {klass}"
>
	<div>
		{#if recipes}
			<p class="mt-4 mb-1 text-caption font-semibold text-text-muted" aria-hidden="true">
				{answered ? m.plan_add_results() : m.plan_add_recent()}
			</p>
		{/if}
		<!-- A press keeps the field's focus: a blur would unfold a sheet's top
		     under the finger and move the row away before the click. -->
		<ul
			{id}
			role="listbox"
			aria-label={m.plan_add_results()}
			aria-busy={pending}
			{@attach keepFocus()}
			class="-mx-2 pb-1 {recipes ? '' : 'mt-3'}"
		>
			{#each options as option (option.id)}
				{@const { recipe, blocked, stale } = option}
				{@const lit = option.id === current}
				{#snippet reason()}{blocked}{/snippet}
				<!-- The keys are the field's (arrows, Enter): an option of a combobox takes no focus. -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<li
					id={option.id}
					role="option"
					aria-selected={lit}
					aria-disabled={stale || !!blocked}
					aria-describedby={option.describedby}
					onclick={() => ontake(option)}
					onpointermove={() => !blocked && !stale && onpoint(option)}
					style:animation-fill-mode="backwards"
					class="flex min-h-12 w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-body-sm text-text transition-opacity {recipe
						? 'animate-fade-in'
						: ''} {stale ? STALE_ROW : ''} {blocked
						? 'cursor-default'
						: 'cursor-pointer'} {blocked && !recipe ? 'opacity-50' : ''} {lit && !blocked
						? 'bg-background'
						: ''}"
				>
					{#if recipe}
						<RecipeOption
							{recipe}
							muted={!!blocked}
							wrap={whole ? 'whole' : true}
							sub={blocked ? reason : undefined}
						/>
					{:else}
						{@render other?.(option)}
					{/if}
				</li>
			{/each}
		</ul>
		{@render children?.()}
	</div>
</div>
