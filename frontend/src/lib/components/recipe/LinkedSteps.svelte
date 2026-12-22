<script lang="ts">
	import BookOpen from '@lucide/svelte/icons/book-open';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import type { LinkedContent, StepPhoto } from '#lib/api/recipes.js';
	import { m } from '#lib/paraglide/messages.js';
	import { formatMinutes } from '#lib/recipe/format.js';
	import DotLine from '#lib/components/ui/DotLine.svelte';
	import { unfold } from '#lib/ui/unfold.svelte.js';
	import LinkedHint from './LinkedHint.svelte';
	import StepText from './StepText.svelte';
	import Thread from './Thread.svelte';

	// A linked recipe's steps, an aside of the step that names it. They keep
	// their own numbers, small and without a circle: never steps of the
	// recipe that links them.
	let {
		id,
		recipe,
		servings,
		need,
		typed,
		note,
		noteOpen = note,
		open = $bindable(false),
		still = false,
		onphoto
	}: {
		/** Of the unfolded part, for whatever else unfolds it. */
		id: string;
		recipe: LinkedContent;
		/** Servings of the linked recipe that are made here. */
		servings: number;
		/** Servings the linking recipe needs in all, which the way to it opens at. */
		need: number;
		/** `servings` is the number the line that asks for it says. */
		typed: boolean;
		/** A line under the title. */
		note?: string;
		/** The same unfolded, where the amount stands below. */
		noteOpen?: string;
		open?: boolean;
		/** In a picture: unfolded, with nothing to press. */
		still?: boolean;
		/** As `StepList`'s; the photo is one of the linked recipe's. */
		onphoto?: (photo: StepPhoto, trigger: HTMLElement, stepNumber: number) => void;
	} = $props();

	const steps = $derived(recipe.steps);
</script>

{#snippet title()}
	<span class="min-w-0 flex-1 text-body-sm leading-[21px]">
		<span
			class="block font-semibold text-pretty break-words hyphens-auto text-text decoration-handle underline-offset-4 [hyphenate-limit-chars:12_6_6] group-hover/bar:underline"
			>{recipe.title}</span
		>
		<span class="block text-caption text-text-muted">
			<DotLine
				parts={[
					m.link_own(),
					steps.length === 1 ? m.link_steps_one() : m.link_steps({ count: steps.length }),
					formatMinutes(recipe.totalMinutes)
				].filter(Boolean)}
			/>
			{#if note && noteOpen && !still && note !== noteOpen}
				<!-- One gives way to the other in place; the head shrinks to the shorter one's line. -->
				<span class="grid *:[grid-area:1/1]">
					{#if open}<span>{noteOpen}</span>{:else}<span transition:unfold={{ from: 19.5 }}
							>{note}</span
						>{/if}
				</span>
			{:else if note}
				<span class="block">{still ? noteOpen : note}</span>
			{/if}
		</span>
	</span>
{/snippet}

<!-- Lies on the step's left edge: the ring under the middle of its circle
     (18px in), the words on its text (52px in). The linked steps' text is on
     that edge too on a phone, their numbers hanging before it; with more room
     they are a step in. A branch stops short of its number, right-aligned in a
     column of two digits (a digit is 0.525rem wide); two of them come closer
     to their text on a phone, or no branch would fit. -->
<div
	class="[--thread-axis:18px] [--thread-branch:calc(0.75rem_+_0.5lh_+_1px)] [--thread-columns:minmax(0,1fr)] [--thread-ring:14.5px] {steps.length >
	9
		? '[--gap:0.25rem] md:[--gap:0.625rem]'
		: '[--gap:0.625rem]'} {still
		? '[--thread-indent:52px]'
		: '[--thread-indent:calc(52px_-_1.05rem_-_var(--gap))] md:[--thread-indent:52px]'}"
>
	<Thread icon={BookOpen} open={open || still}>
		{#snippet head()}
			{#if still}
				<p class="col-start-1 row-start-1 py-1 pl-[52px]">{@render title()}</p>
			{:else}
				<button
					type="button"
					aria-expanded={open}
					aria-controls={id}
					onclick={() => (open = !open)}
					class="group/bar relative col-start-1 row-start-1 -mr-1 flex min-h-11 cursor-pointer items-start gap-3 rounded-md py-1 pr-1 pl-[52px] text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
				>
					{@render title()}
					<ChevronDown
						class="mt-[1.5px] size-[18px] shrink-0 text-text-muted transition-transform duration-(--duration-glide) ease-glide motion-reduce:transition-none {open
							? 'rotate-180'
							: ''}"
						aria-hidden="true"
					/>
				</button>
			{/if}
		{/snippet}
		<div {id}>
			<LinkedHint {recipe} {servings} {need} {typed} inset={!still} passive={still} />
			<ol class="quiet-amounts">
				{#each steps as step, index (index)}
					<li
						style:--short="calc({2 - String(index + 1).length} * 0.525rem + 32.4px - 1.05rem - var(--gap))"
						class="pt-3 text-body-sm leading-[1.6] {still
							? '[--thread-reach:29.5px]'
							: '[--thread-reach:var(--short)] md:[--thread-reach:29.5px]'}"
					>
						<!-- Without the gap above it, so a spotlight on the step stays off the line before. -->
						<div data-step class="flex items-baseline gap-(--gap)">
							<span
								aria-hidden="true"
								class="w-[1.05rem] shrink-0 text-right font-display font-semibold text-text-muted tabular-nums"
								>{index + 1}</span
							>
							<p class="min-w-0 wrap-long-words text-text">
								<StepText
									{step}
									groups={recipe.ingredientGroups}
									{servings}
									baseServings={recipe.servings}
									linked={recipe.links}
									nested={!still}
									onphoto={onphoto && ((photo, trigger) => onphoto(photo, trigger, index + 1))}
								/>
							</p>
						</div>
					</li>
				{/each}
			</ol>
		</div>
	</Thread>
</div>
