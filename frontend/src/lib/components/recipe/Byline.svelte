<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Person } from '#lib/api/recipes.js';
	import { m } from '#lib/paraglide/messages.js';
	import { split, WHO } from '#lib/recipe/authorship.js';
	import PersonCard from '#lib/components/ui/PersonCard.svelte';
	import PersonMark from '#lib/components/ui/PersonMark.svelte';
	import PersonPeek from '#lib/components/ui/PersonPeek.svelte';
	import { HIT44 } from './TastyButton.svelte';

	let {
		person,
		authorOpen = $bindable(false),
		trail,
		mark
	}: {
		/** Who made it: a recipe's author, a collection's creator. */
		person: Person;
		/** The person card, opened by the name and the avatar alike. */
		authorOpen?: boolean;
		/** What follows the name after a dot (a recipe's Lecker, a collection's count); without it no dot. */
		trail?: Snippet;
		/** The trail's box carries `data-byline-<mark>`, as specs and pages find it. */
		mark: string;
	} = $props();

	const name = $derived(person.displayName);
	// "by Sam" translated whole and cut around the name (`split`).
	const parts = split(m.recipe_by({ name: WHO }));
</script>

<!--
	"(S) by Sam · <trail>". The avatar keeps its own column; the name and the
	trail wrap beside it. The trail's dot sits in a 20px box the trail pulls
	back over the name's margin (`-ml-5` against `mr-5`): beside the name it
	reads as a separator, wrapped it falls left of the box's clip edge, so no
	dot leads a line and the trail starts under the name's text. Clipped on x
	only, so a 44px hit in the trail (the heart) still reaches over and under
	the line; the `-mx-1.5 px-1.5` keeps focus rings, and a wrapped trail's
	hit, inside the clip, still short of where the hidden dot draws.
-->
<div data-byline class="flex min-w-0 basis-full items-start gap-2 text-body text-text-muted">
	<!-- The name is the control; the avatar is a bigger target for the same card. -->
	<!-- eslint-disable-next-line design/raw-button-look -- a person's mark as a second, untabbable target for the name's card -->
	<button
		type="button"
		tabindex="-1"
		aria-hidden="true"
		onclick={() => (authorOpen = true)}
		class="flex h-7 shrink-0 items-center"
	>
		<PersonMark {person} size="sm" />
	</button>
	<div class="-mx-1.5 flex min-w-0 flex-1 flex-wrap items-center gap-y-2 overflow-x-clip px-1.5">
		<!-- It truncates only with a line to itself: beside the trail, its
		     `max-w` leaves the dot's box free. -->
		<span data-name class="mr-5 flex h-7 max-w-[calc(100%-1.25rem)] min-w-0 items-center">
			<PersonPeek
				bind:open={authorOpen}
				lifted
				label={m.recipe_by({ name })}
				class="{HIT44} max-w-full min-w-0 rounded-pill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
				panelClass="w-80 max-w-[calc(100vw-24px)] text-caption"
			>
				{#snippet trigger()}
					<span class="block truncate"
						>{#each parts as part, i (i)}{#if part === WHO}<span class="font-semibold text-text"
									>{name}</span
								>{:else}{part}{/if}{/each}</span
					>
				{/snippet}
				{#snippet card(sheet)}
					<PersonCard
						{person}
						asTitle={sheet}
						compact={!sheet}
						colored
						onnavigate={() => (authorOpen = false)}
					/>
				{/snippet}
			</PersonPeek>
		</span>
		{#if trail}
			<span
				{...{ [`data-byline-${mark}`]: '' }}
				class="-ml-5 flex shrink-0 items-center whitespace-nowrap tabular-nums"
			>
				<span aria-hidden="true" class="w-5 text-center">·</span>
				{@render trail()}
			</span>
		{/if}
	</div>
</div>
