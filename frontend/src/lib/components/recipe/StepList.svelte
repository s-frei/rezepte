<script lang="ts">
	import { tick, untrack } from 'svelte';
	import type { IngredientGroup, LinkedContent, Step, StepPhoto } from '#lib/api/recipes.js';
	import {
		linkedPlaces,
		linkedServings,
		needIsTyped,
		neededServings,
		servingsLabel
	} from '#lib/recipe/links.js';
	import LinkedSteps from './LinkedSteps.svelte';
	import StepText from './StepText.svelte';
	import { foldOpen, keepFold } from '#lib/recipe/folds.js';
	import { unfold } from '#lib/ui/unfold.svelte.js';
	import Button from '#lib/components/ui/Button.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { revealAndFlash } from '#lib/ui/reveal.js';

	let {
		steps,
		groups,
		servings,
		baseServings,
		onphoto,
		linked = [],
		still = false
	}: {
		steps: Step[];
		groups: IngredientGroup[];
		servings: number;
		baseServings: number;
		/** A photo phrase was activated: its photo, the phrase, the 1-based number of its step, and the linked recipe it belongs to. */
		onphoto?: (
			photo: StepPhoto,
			trigger: HTMLElement,
			stepNumber: number,
			of?: LinkedContent
		) => void;
		/** The recipes the ingredients link; their steps unfold where they are needed. */
		linked?: LinkedContent[];
		/** In a picture: linked steps stand unfolded, with nothing to press. */
		still?: boolean;
	} = $props();

	// A recipe's steps unfold once per place: the dough for base and lid is
	// made once.
	type Aside = {
		key: string;
		recipe: LinkedContent;
		/** Servings its steps are shown for. */
		servings: number;
		at: number | null;
		/** Servings all of the recipe's lines need, wherever they are. */
		need: number;
		/** `servings` is the number of the one line that asks for them. */
		typed: boolean;
		/** What the fold says of a recipe that several places need and that is made once, at the first. */
		note?: string;
		/** The same over its unfolded steps, which say the amount themselves. */
		noteOpen?: string;
	};
	const asides = $derived.by(() => {
		const all: Aside[] = linkedPlaces({
			ingredientGroups: groups,
			steps,
			linkedRecipes: linked
		}).map(({ recipe, at, lines }) => ({
			key: `${at}/${recipe.id}`,
			recipe,
			at,
			servings: lines.reduce(
				(sum, line) => sum + linkedServings(line, recipe, baseServings, servings),
				0
			),
			need: neededServings(groups, recipe, baseServings, servings),
			typed: needIsTyped(groups, recipe, baseServings, servings)
		}));
		return all.map((one) => {
			const places = all.filter((other) => other.recipe.id === one.recipe.id);
			const [{ at }] = places;
			if (places.length === 1) return one;
			// Made at the first place, all of it.
			if (one.at === at)
				return {
					...one,
					servings: one.need,
					note: m.link_once({ servings: servingsLabel(one.need) }),
					noteOpen: m.link_once_open()
				};
			return { ...one, note: at === null ? m.link_made_before() : m.link_made({ step: at + 1 }) };
		});
	});
	const before = $derived(asides.filter((aside) => aside.at === null));

	const uid = $props.id();
	/** The folds that are open, by `key`. */
	const open = $state<Record<string, boolean>>(
		Object.fromEntries(untrack(() => asides).map(({ key }) => [key, foldOpen(key)]))
	);
	function setOpen(key: string, on: boolean) {
		open[key] = on;
		keepFold(key, on);
	}
	/** The fold a name in step `at` stands for: its own, else where the recipe is made. */
	const foldOf = (id: string, at: number) => {
		const all = asides.filter((one) => one.recipe.id === id);
		return all.find((one) => one.at === at) ?? all.at(0);
	};
	let list = $state<HTMLElement>();

	async function openFold(id: string, at: number) {
		const one = foldOf(id, at);
		if (!one) return;
		if (one.at === at) {
			setOpen(one.key, !open[one.key]);
			return;
		}
		setOpen(one.key, true);
		if (one.at === null) whole = true;
		await tick();
		const fold = list?.parentElement?.querySelector<HTMLElement>(
			`[data-fold="${CSS.escape(one.key)}"]`
		);
		// The head, not the fold's middle: open, it is taller than a phone.
		const head = fold?.querySelector('button');
		if (head) revealAndFlash(head, head, fold!);
	}

	/** Past this many before step 1, the rest is a count that unfolds them. */
	const LIMIT = 3;
	let whole = $state(untrack(() => before.slice(LIMIT).some(({ key }) => open[key])));
	let beforeBox = $state<HTMLElement>();
	// Never folds a single one away: its row is as tall as the count.
	const rest = $derived(!still && before.length > LIMIT + 1 ? before.slice(LIMIT) : []);

	const line =
		"before:pointer-events-none before:absolute before:border-l-2 before:border-(--thread-ink) before:content-['']";

	async function showRest() {
		whole = true;
		await tick();
		// The count held the focus and is gone.
		beforeBox?.querySelectorAll<HTMLElement>('button[aria-expanded]')[LIMIT]?.focus();
	}
</script>

{#snippet aside({ key, recipe, servings, need, typed, note, noteOpen }: Aside)}
	<LinkedSteps
		id="{uid}-{key}"
		bind:open={() => !!open[key], (on) => setOpen(key, on)}
		{recipe}
		{servings}
		{need}
		{typed}
		{note}
		{noteOpen}
		{still}
		onphoto={onphoto && ((photo, trigger, step) => onphoto(photo, trigger, step, recipe))}
	/>
{/snippet}

{#snippet folds(all: Aside[])}
	{#each all as one (one.key)}
		<div data-fold={one.key} class="rounded-md">{@render aside(one)}</div>
	{/each}
{/snippet}

{#if before.length > 0}
	<div bind:this={beforeBox} class="mb-[22px] flex max-w-[calc(68ch+52px)] flex-col gap-1">
		{@render folds(before.slice(0, before.length - rest.length))}
		{#if rest.length && whole}
			<!-- Grows out of the count's row. -->
			<div transition:unfold={{ from: 44 }} class="flex flex-col gap-1">{@render folds(rest)}</div>
		{:else if rest.length}
			<Button variant="text-quiet" onclick={showRest} class="ml-[52px] min-h-11 self-start"
				>{m.names_more({ count: rest.length })}</Button
			>
		{/if}
	</div>
{/if}

<ol bind:this={list} class="flex flex-col gap-[22px] [--chip-ground:var(--color-background)]">
	{#each steps as step, index (index)}
		{@const here = asides.filter((one) => one.at === index)}
		<li class="flex gap-4 {here.length ? 'threaded' : ''}">
			<span
				aria-hidden="true"
				class="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent font-display text-card-sm font-semibold text-accent-foreground {here.length
					? 'relative z-1'
					: ''}"
			>
				{index + 1}
			</span>
			<!-- A step reads in one sweep: the measure stops near 68 characters
			     however wide the method column grows. -->
			<div class="max-w-[68ch] min-w-0 flex-1 text-card-sm">
				<!-- The guide line runs down from the step's circle, 18px in, through
				     every linked recipe to the last one's ring. A step of one line
				     keeps room for it to show. It starts under the circle, so no
				     rounding of its edge leaves a gap. -->
				<p
					class="pt-1 leading-[1.6] wrap-long-words text-text {here.length
						? `${line} relative min-h-10 before:top-[30px] before:bottom-0 before:-left-[35px]`
						: ''}"
				>
					<StepText
						{step}
						{groups}
						{servings}
						{baseServings}
						{linked}
						onphoto={onphoto && ((photo, trigger) => onphoto(photo, trigger, index + 1))}
						onlink={still ? undefined : ({ id }) => openFold(id, index)}
						foldOf={(id) => {
							const fold = foldOf(id, index);
							if (!fold) return;
							return fold.at === index
								? { open: !!open[fold.key], id: `${uid}-${fold.key}` }
								: 'elsewhere';
						}}
					/>
				</p>
				{#each here as one, i (one.key)}
					<div
						data-fold={one.key}
						class="{line} relative -ml-[52px] rounded-md pt-1.5 before:top-0 before:left-[17px] {i ===
						here.length - 1
							? 'before:h-2.5'
							: 'before:bottom-0'}"
					>
						{@render aside(one)}
					</div>
				{/each}
			</div>
		</li>
	{/each}
</ol>
