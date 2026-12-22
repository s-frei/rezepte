<script lang="ts">
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Globe from '@lucide/svelte/icons/globe';
	import { resolve } from '$app/paths';
	import type { RecipeRef } from '#lib/api/recipes.js';
	import type { PublicShare } from '#lib/api/shares.js';
	import Marquee from '#lib/components/ui/Marquee.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { recipesCount } from '#lib/recipe/format.js';
	import RecipeListDialog from './RecipeListDialog.svelte';
	import { HIT44 } from './TastyButton.svelte';

	// What the tag row says about a recipe strangers can read, in outlined
	// chips that never pass for a tag. The reader's own link is a button to
	// manage it; everyone else reads the bare fact, never whose link it is. A
	// recipe with no link of its own names those whose public page shows it.
	let {
		share,
		isPublic,
		through,
		onmanage
	}: {
		/** The reader's own link to the recipe. */
		share: PublicShare | null;
		/** Some link serves the recipe right now. */
		isPublic: boolean;
		/** The recipes whose links show this one. */
		through: RecipeRef[];
		onmanage: () => void;
	} = $props();

	let listed = $state(false);
	// Said beside a link of the reader's own that serves nothing, never beside one that does.
	const indirect = $derived(isPublic || share?.status === 'active' ? [] : through);

	// `rounded-2xl` is a pill at one line and clears the text of a name that takes two.
	const chip =
		'inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-2xl border px-[calc(0.75rem-var(--marquee-room,0px))] py-0.5 text-left text-caption';
	const live = `${HIT44} ${chip} transition hover:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary`;
</script>

{#snippet reads(what: string)}
	<Globe class="size-3.5 shrink-0" aria-hidden="true" />
	<Marquee>{m.public_through()} <span class="font-semibold text-text">{what}</span></Marquee>
{/snippet}

{#if share}
	<!-- eslint-disable-next-line design/raw-button-look -- a share-state chip that sits in the tag row at tag size, with its own status border -->
	<button
		type="button"
		onclick={onmanage}
		class="{live} font-semibold {share.status === 'active'
			? 'border-primary text-accent-foreground dark:text-primary'
			: 'border-border text-text-muted'}"
	>
		<Globe class="size-3.5 shrink-0" aria-hidden="true" />
		<Marquee>{m.public_share_marker()}</Marquee>
	</button>
{:else if isPublic}
	<span data-public class="{chip} border-border text-text-muted">
		<Globe class="size-3.5 shrink-0" aria-hidden="true" />
		<Marquee>{m.public_share_marker()}</Marquee>
	</span>
{/if}
{#if indirect.length === 1}
	<!-- eslint-disable-next-line design/raw-button-look -- the marker's own shape in the tag row, as a way to the recipe that shows this one -->
	<a
		data-public
		href={resolve('/recipes/[slug]', { slug: indirect[0].slug })}
		class="{live} border-border text-text-muted"
	>
		{@render reads(indirect[0].title)}
	</a>
{:else if indirect.length > 1}
	<!-- eslint-disable-next-line design/raw-button-look -- the marker's own shape in the tag row, opening the recipes that show this one -->
	<button
		type="button"
		data-public
		aria-haspopup="dialog"
		onclick={() => (listed = true)}
		class="{live} border-border text-text-muted"
	>
		{@render reads(recipesCount(indirect.length))}
		<ChevronRight class="-mr-1 size-4 shrink-0" aria-hidden="true" />
	</button>
	<RecipeListDialog
		bind:open={listed}
		title={m.public_through_title({ count: indirect.length })}
		text={m.public_through_text()}
		recipes={indirect}
	/>
{/if}
