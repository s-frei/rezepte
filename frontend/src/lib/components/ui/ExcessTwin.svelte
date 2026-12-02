<script lang="ts">
	import { excessStart } from '#lib/validation/check.js';
	import type { Rule } from '#lib/validation/rule.js';

	/**
	 * Marks a text area's excess over its limit: a twin behind the
	 * transparent text area with its box, font and wrapping, the glyphs
	 * transparent and the part past the limit `limit-excess` (app.css). Put
	 * it right before the text area in a `relative` box the text area fills;
	 * the text area takes `relative` to stand above it, and `class` repeats
	 * the text area's padding, font and wrapping. Both keep
	 * `scrollbar-gutter: stable`, so they wrap alike beside a scrollbar that
	 * takes room. It follows the text area's scroll.
	 */
	let {
		value,
		rule,
		area,
		class: className = ''
	}: {
		value: string;
		rule: Rule | undefined;
		area: HTMLTextAreaElement | undefined;
		class?: string;
	} = $props();

	const split = $derived.by(() => {
		const cut = excessStart(value, rule);
		if (cut === null) return null;
		const points = [...value];
		return { kept: points.slice(0, cut).join(''), excess: points.slice(cut).join('') };
	});

	let twin = $state<HTMLDivElement>();

	$effect(() => {
		void value;
		if (!area || !twin) return;
		const follow = () => {
			if (area && twin) twin.scrollTop = area.scrollTop;
		};
		follow();
		area.addEventListener('scroll', follow);
		return () => area.removeEventListener('scroll', follow);
	});
</script>

{#if split}
	<div
		bind:this={twin}
		aria-hidden="true"
		data-excess-twin
		class="pointer-events-none absolute inset-0 [scrollbar-gutter:stable] overflow-hidden whitespace-pre-wrap text-transparent {className}"
	>
		{split.kept}<mark class="limit-excess">{split.excess}</mark>{value.endsWith('\n') ? ' ' : ''}
	</div>
{/if}
