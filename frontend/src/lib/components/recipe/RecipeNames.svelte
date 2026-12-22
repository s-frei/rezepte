<script lang="ts">
	import { tick } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';

	// Recipe names in a running sentence, "Yeast dough and Custard". A short
	// one never breaks across lines, a long one may.
	let {
		names,
		limit = 6
	}: {
		names: string[];
		/** Past this many, the rest is a count that unfolds them. */
		limit?: number;
	} = $props();

	let text = $state<HTMLElement>();
	let unfolded = $state(false);
	// Never folds a single one away: its name is as short as the count.
	const hidden = $derived(!unfolded && names.length > limit + 1 ? names.length - limit : 0);
	const shown = $derived(hidden ? names.slice(0, limit) : names);

	const KEEP = 24;
	// Bold for a name or two at a glance, not for a paragraph of them. The
	// names that were there keep their weight when the rest unfold.
	const bold = $derived(
		names.slice(0, hidden || unfolded ? limit : undefined).join('').length <= 60
	);
	const weight = (i: number) =>
		bold && !(unfolded && i >= 2 * limit) ? 'font-semibold' : 'font-medium';
	const parts = $derived(
		new Intl.ListFormat(getLocale(), { type: 'conjunction' }).formatToParts(
			hidden ? [...shown, m.names_more({ count: hidden })] : shown
		)
	);

	async function unfold() {
		unfolded = true;
		await tick();
		// The count held the focus and is gone.
		text?.focus();
	}
</script>

<span bind:this={text} tabindex="-1" class="break-words hyphenate-words text-text outline-none"
	>{#each parts as part, i (i)}{#if hidden && i === parts.length - 1}
			<!-- eslint-disable-next-line design/raw-button-look -- a word of the sentence, at its size and on its line -->
			<button
				type="button"
				onclick={unfold}
				class="relative rounded-sm font-semibold whitespace-nowrap text-text-muted underline decoration-handle underline-offset-2 after:absolute after:-inset-x-2 after:-inset-y-3 hover:text-accent-foreground focus-visible:text-accent-foreground focus-visible:outline-2 focus-visible:outline-primary in-data-notice:text-accent-foreground dark:hover:text-primary dark:focus-visible:text-primary"
				>{part.value}</button
			>{:else}<span
				class={[
					weight(i),
					!unfolded && part.type === 'element' && part.value.length <= KEEP && 'whitespace-nowrap'
				]}>{part.value}</span
			>{/if}{/each}</span
>
