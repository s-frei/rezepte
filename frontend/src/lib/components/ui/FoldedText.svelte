<script lang="ts">
	import CutText from '#lib/components/recipe/CutText.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { foldable } from '#lib/ui/fold.js';
	import Button from './Button.svelte';

	/**
	 * A page head's description, folded to a few lines with "Show more" under
	 * them. It folds only when that hides more than the button's own line
	 * (`foldable`), and is cut after a whole word (`CutText`). The line breaks
	 * its writer typed stand; the blank lines between paragraphs only once it
	 * is opened, where the last folded line could be one. `self-start`: the
	 * drawn layer can need a line more than the text (its hyphens), and a text
	 * stretched to it folded, lost the line, and unfolded, without end.
	 */
	let {
		text,
		of,
		lines,
		clamp,
		type,
		toggle = ''
	}: {
		text: string;
		/** Whose text it is: another one opens folded. */
		of: string;
		/** How many lines a folded text shows; the same as `clamp`, for the measure. */
		lines: number;
		/** The `line-clamp-*` classes of the folded text. */
		clamp: string;
		/** The text's classes. */
		type: string;
		/** Classes of the button, for a width that does not fold. */
		toggle?: string;
	} = $props();

	const id = $props.id();
	let expanded = $derived.by(() => (void of, false));
	let folds = $state(false);
	const whole = $derived(text.trim());
	const closed = $derived(whole.replace(/\n\s*\n/g, '\n'));
	const folded = $derived(folds && !expanded);
	/** The lines only the opened text has, so both states fold alike. */
	const blank = $derived(whole.split('\n').length - closed.split('\n').length);
</script>

<!-- Folding is visual only: the whole text stays for screen readers. -->
<div class="mt-3 grid grid-cols-1 text-text-muted">
	<CutText
		{id}
		text={folded ? closed : whole}
		type="self-start [grid-area:1/1] text-pretty wrap-break-word whitespace-pre-line {type} {folded
			? clamp
			: ''}"
		{@attach foldable(
			() => lines + (folded ? 0 : blank),
			(on) => (folds = on)
		)}
	/>
</div>
{#if folds}
	<Button
		variant="text"
		size="sm"
		aria-expanded={expanded}
		aria-controls={id}
		onclick={() => (expanded = !expanded)}
		class="mt-1 self-start {toggle}"
	>
		{expanded ? m.recipe_description_less() : m.recipe_description_more()}
	</Button>
{/if}
