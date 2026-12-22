<script lang="ts">
	import Globe from '@lucide/svelte/icons/globe';
	import { Dialog } from 'bits-ui';
	import type { RecipeCard } from '#lib/api/recipes.js';
	import RecipeOptions from '#lib/components/editor/RecipeOptions.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import LoadFailure from '#lib/components/ui/LoadFailure.svelte';
	import QuietNote from '#lib/components/ui/QuietNote.svelte';
	import ResponsiveDialog from '#lib/components/ui/ResponsiveDialog.svelte';
	import { optionKeys } from '#lib/ui/option-keys.js';
	import { m } from '#lib/paraglide/messages.js';
	import { RecipeSearch } from '#lib/recipe/recipe-search.svelte.js';
	import { softKeyboard } from '#lib/visible-area.js';

	/**
	 * Picks the recipe a row links to, as the meal plan's add sheet picks one
	 * to plan: one search field as a combobox, the recipes changed last while
	 * it is empty. A recipe that would close a circle stays in the list, out
	 * of reach, and says why.
	 */
	let {
		open = $bindable(false),
		replacing = false,
		isPublic = false,
		blocked,
		onpick,
		onclosed
	}: {
		open?: boolean;
		/** Opened from a chip, to link another recipe in its place. */
		replacing?: boolean;
		/** Strangers read the recipe being edited, and with it whatever it links. */
		isPublic?: boolean;
		/** Why the row cannot link this recipe, or null. */
		blocked: (recipe: RecipeCard) => string | null;
		/** Resolves false when nothing was linked; the picker stays as it is then. */
		onpick: (recipe: RecipeCard) => Promise<boolean>;
		/** The dialog hands its focus back; true when the caller placed it. */
		onclosed: () => boolean;
	} = $props();

	const search = new RecipeSearch({ limit: 8 });
	let active = $state(0);
	/** The pick whose recipe is on its way; a reopened picker starts without one. */
	let sending = $state.raw<RecipeCard | null>(null);

	$effect(() => {
		if (!open) return;
		// Emptied here, not at the close: the rows stay while the dialog leaves.
		search.stop();
		search.query = '';
		active = 0;
		sending = null;
	});

	// Search results keep their order; the recent ones start with what can be picked.
	const rows = $derived.by(() => {
		const { answered, found } = search;
		return answered ? found : found.toSorted((a, b) => +!!blocked(a) - +!!blocked(b));
	});
	/** What can be picked: the keys walk these and pass the others. */
	const free = $derived(rows.filter((row) => !blocked(row)));
	/** The highlighted one, back on the first once the list got shorter. */
	const current = $derived(free[active] ?? free[0]);

	const idOf = (recipe: RecipeCard) => `recipe-pick-${recipe.id}`;

	async function take(recipe: RecipeCard | undefined) {
		if (!recipe || sending || search.pending || blocked(recipe)) return;
		sending = recipe;
		const done = await onpick(recipe);
		if (sending === recipe) sending = null;
		if (done) open = false;
	}

	function keydown(event: KeyboardEvent) {
		optionKeys(
			event,
			free.map(idOf),
			free.indexOf(current),
			(next) => (active = next),
			// An empty field lists recent recipes to pick by hand; Enter there links nothing.
			() => search.query.trim() && void take(current)
		);
	}

	/** The button goes with the press: the field takes the focus back. */
	function retry() {
		document.getElementById('recipe-pick-field')?.focus();
		search.retry();
	}

	// A focused field would raise a phone's keyboard over the recipes.
	function focusField(event: Event) {
		if (softKeyboard.current) return;
		event.preventDefault();
		document.getElementById('recipe-pick-field')?.focus();
	}
</script>

{#snippet body()}
	<Dialog.Title class="mb-4 font-display text-heading font-medium">
		{replacing ? m.editor_link_other() : m.editor_link_add()}
	</Dialog.Title>
	{#if isPublic}
		<Dialog.Description>
			{#snippet child({ props })}
				<div {...props} class="-mt-1 mb-4">
					<QuietNote
						icon={Globe}
						iconClass="mt-px text-accent-foreground"
						class="py-2.5 max-md:bg-surface"
					>
						<span class="font-semibold text-accent-foreground">{m.editor_link_public()}</span>
						{m.editor_link_public_detail()}
					</QuietNote>
				</div>
			{/snippet}
		</Dialog.Description>
	{/if}
	<Input
		id="recipe-pick-field"
		label={m.editor_link_search()}
		autocomplete="off"
		enterkeyhint="done"
		role="combobox"
		aria-expanded={rows.length > 0}
		aria-controls="recipe-pick-list"
		aria-autocomplete="list"
		aria-activedescendant={current && idOf(current)}
		bind:value={search.query}
		onkeydown={keydown}
	/>
	<!-- As high as its eight rows from the start: the dialog opens once, and the
	     field stays put while the results change. A phone's sheet has that height
	     itself (`bodyClass`) and scrolls what is more, such as rows with a reason. -->
	<RecipeOptions
		id="recipe-pick-list"
		options={rows.map((recipe) => ({
			id: idOf(recipe),
			recipe,
			blocked: blocked(recipe) ?? false,
			stale: search.pending
		}))}
		current={current && idOf(current)}
		query={search.query}
		answered={!!search.answered}
		pending={search.pending}
		whole
		class="md:min-h-119.5"
		ontake={({ recipe }) => take(recipe)}
		onpoint={({ recipe }) => (active = free.indexOf(recipe))}
	>
		<div role="status">
			{#if search.failed}
				<LoadFailure title={m.overview_load_error()} error={search.error} onretry={retry} />
			{:else if search.query.trim() && !search.pending && rows.length === 0}
				<p class="pt-1 text-body-sm text-text-muted">
					{m.editor_link_none({ query: search.query.trim() })}
				</p>
			{/if}
		</div>
	</RecipeOptions>
{/snippet}

<ResponsiveDialog
	bind:open
	onOpenAutoFocus={focusField}
	onCloseAutoFocus={(event) => {
		if (onclosed()) event.preventDefault();
	}}
	bodyClass="grow-0 basis-150 pb-6"
	top
	{body}
/>
