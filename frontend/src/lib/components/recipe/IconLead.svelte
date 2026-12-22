<script lang="ts" module>
	const headOf = (text: string) => String.fromCodePoint(text.codePointAt(0) ?? 0x200b);
	/** What `IconLead` leaves of `text` for the caller to write after it. */
	export const tailOf = (text: string) => text.slice(headOf(text).length);
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	// An icon that opens a phrase, never parted from it at a line's end. Only
	// the first letter is kept beside it: a whole first word in `nowrap` could
	// no longer hyphenate and overflowed cook mode's column at its largest
	// size. The caller writes the rest (`tailOf`).
	let {
		text,
		icon,
		class: klass,
		struck
	}: {
		text: string;
		icon: Snippet;
		/** The letter's own classes, where the rest of the phrase carries them too. */
		class?: string;
		struck?: boolean;
	} = $props();
</script>

<span class="whitespace-nowrap"
	>{@render icon()}{#if klass}<span class={klass} data-struck={struck || undefined}
			>{headOf(text)}</span
		>{:else}{headOf(text)}{/if}</span
>
