<script lang="ts">
	import type { Person, Recipe } from '#lib/api/recipes.js';
	import Byline from './Byline.svelte';
	import TastyButton from './TastyButton.svelte';
	import TastyPeople from './TastyPeople.svelte';

	let {
		recipe,
		own,
		tastyBy,
		changed,
		ontasty,
		authorOpen = $bindable(false)
	}: {
		recipe: Pick<Recipe, 'id' | 'createdBy' | 'tasty' | 'tastyCount'>;
		/** The reader wrote it: no heart to press, and no Lecker at all until
		 * somebody else marked it. */
		own: boolean;
		tastyBy: Person[];
		/** Whose circle in the stack the reader just added or took away. */
		changed: string | null;
		ontasty: (active: boolean) => void;
		/** The author's person card, opened by the name and the avatar alike. */
		authorOpen?: boolean;
	} = $props();
</script>

<!-- "(S) by Sam · ♥ 2 (M)(J)": the shared byline with the Lecker unit as its
     trail. The heart's 44px hit reaches over and under the line, which the
     byline's x-only clip leaves room for. -->
{#snippet tasty()}
	<TastyButton
		id={recipe.id}
		active={recipe.tasty}
		count={recipe.tastyCount}
		readonly={own}
		onchange={ontasty}
	/>
	{#if tastyBy.length > 0}
		<span class="ml-2 flex"><TastyPeople people={tastyBy} {changed} max={3} /></span>
	{/if}
{/snippet}

<Byline
	person={recipe.createdBy}
	bind:authorOpen
	mark="tasty"
	trail={!own || recipe.tastyCount > 0 ? tasty : undefined}
/>
