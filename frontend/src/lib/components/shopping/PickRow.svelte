<script lang="ts">
	import type { Snippet } from 'svelte';
	import Checkbox from '#lib/components/ui/Checkbox.svelte';

	// An ingredient of an add dialog: the box and, all of it the box's label,
	// what it would put on the list. The box sits on the text's first line.
	let {
		id,
		picked,
		label,
		onpick,
		locked = false,
		small = false,
		class: klass = '',
		children
	}: {
		id?: string;
		picked: boolean;
		label: string;
		onpick: (picked: boolean) => void;
		/** It goes along with the rest and cannot be left out by itself. */
		locked?: boolean;
		/** One type step down, as the plan's dialog sets its lines. */
		small?: boolean;
		class?: string;
		children: Snippet;
	} = $props();
</script>

<label
	{id}
	class="flex min-h-11 min-w-0 {locked ? '' : 'cursor-pointer'} items-start gap-3 py-2.5 {small
		? 'text-body-sm'
		: 'text-body'} {picked ? 'text-text' : 'text-text-muted'} {klass}"
>
	<span class="mt-[calc((1lh_-_20px)/2)] flex">
		<Checkbox bind:checked={() => picked, onpick} {label} disabled={locked} />
	</span>
	<span class="min-w-0 wrap-break-word hyphens-auto [hyphenate-limit-chars:12_6_6]">
		{@render children()}
	</span>
</label>
