<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import SquareArrowOutUpRight from '@lucide/svelte/icons/square-arrow-out-up-right';
	import { DropdownMenu } from 'bits-ui';
	import { resolve } from '$app/paths';
	import type { LinkedRecipe } from '#lib/api/recipes.js';
	import RecipeThumb from '#lib/components/recipe/RecipeThumb.svelte';
	import FieldBox from './FieldBox.svelte';
	import LinkMenuItems from './LinkMenuItems.svelte';
	import MenuContent from '#lib/components/ui/MenuContent.svelte';
	import MenuItem from '#lib/components/ui/MenuItem.svelte';
	import { m } from '#lib/paraglide/messages.js';

	/**
	 * A linked row's name cell: the recipe as one button in the row's field
	 * box, labeled "Recipe" as the others are, set apart by its thumb and the
	 * named group tab's serif italic, opening its menu. A long title takes the
	 * lines it needs in a column of its own: thumb and chevron stay on the
	 * first one, clear of the label in the border.
	 */
	let {
		id,
		recipe,
		error = false,
		changed = false,
		describedby,
		errorKey,
		onother,
		onunlink
	}: {
		id: string;
		recipe: Pick<LinkedRecipe, 'id' | 'slug' | 'title' | 'coverImageId' | 'images'>;
		error?: boolean;
		changed?: boolean;
		describedby?: string;
		/** The field's key, which a save's walk through the problems finds it by. */
		errorKey: string;
		onother: () => void;
		onunlink: () => void;
	} = $props();

	const cover = $derived(recipe.images.find((image) => image.id === recipe.coverImageId));
	// In a new tab: the editor may hold changes nobody saved.
	const open = () =>
		window.open(resolve('/recipes/[slug]', { slug: recipe.slug }), '_blank', 'noopener');
</script>

<FieldBox
	for={id}
	label={m.editor_link_recipe()}
	filled
	{error}
	data-changed={changed || undefined}
	class={error
		? ''
		: 'hover:border-handle has-data-[state=open]:border-2 has-data-[state=open]:border-primary has-data-[state=open]:p-0 has-data-[state=open]:text-primary'}
>
	<DropdownMenu.Root>
		<DropdownMenu.Trigger
			{id}
			aria-label={m.editor_link_chip({ title: recipe.title })}
			aria-describedby={describedby}
			data-error-key={errorKey}
			class="group/chip flex min-h-10 w-full min-w-0 items-center pt-2 pr-2.5 pb-1.5 pl-1.5 text-left text-accent-foreground outline-none @xl:min-h-9 @xl:py-[3px]"
		>
			<!-- The name's first line is centered on the thumb by the padding above it. -->
			<span class="flex w-full min-w-0 items-start">
				<RecipeThumb
					recipeId={recipe.id}
					title={recipe.title}
					image={cover}
					fallback="drawing"
					class="mr-2.5 size-7 shrink-0 rounded-sm @xl:mr-2"
				/>
				<span
					class="min-w-0 flex-1 py-1 font-display text-body leading-5 font-medium break-words hyphenate-words italic"
					>{recipe.title}</span
				>
				<ChevronDown
					class="mt-1.5 ml-2.5 size-4 shrink-0 opacity-70 transition-transform group-data-[state=open]/chip:rotate-180 motion-reduce:transition-none @xl:ml-2"
					aria-hidden="true"
				/>
			</span>
		</DropdownMenu.Trigger>
		<!-- As wide as the chip, on its edges. -->
		<MenuContent
			align="start"
			sideOffset={6}
			collisionPadding={16}
			class="w-(--bits-floating-anchor-width) min-w-48"
		>
			<MenuItem onSelect={open}>
				<SquareArrowOutUpRight class="size-4 text-text-muted" aria-hidden="true" />
				{m.link_open()}
			</MenuItem>
			<LinkMenuItems {onother} {onunlink} />
		</MenuContent>
	</DropdownMenu.Root>
</FieldBox>
