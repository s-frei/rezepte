<script lang="ts">
	import type { Snippet } from 'svelte';
	import Plus from '@lucide/svelte/icons/plus';
	import { ACCEPTED_IMAGE_TYPES } from '#lib/api/recipes.js';

	/**
	 * The dashed tile that picks photos: a label around a hidden file input,
	 * so a tap anywhere on it opens the picker. Without `icon` a plus stands
	 * over the label, large when a hint follows; with one, the icon stands on
	 * top and the label carries a small plus, so it reads as the button the
	 * tile is. Shape, size and type come from `class`.
	 */
	let {
		label,
		hint,
		name,
		multiple = false,
		dropping = false,
		onfiles,
		icon,
		class: className = ''
	}: {
		label: string;
		/** A quiet line under the label, such as that files may be dropped. */
		hint?: string;
		/** The file input's accessible name; the label unless given. */
		name?: string;
		multiple?: boolean;
		/** Files hover over the place that takes them: the tile turns primary. */
		dropping?: boolean;
		onfiles: (files: File[]) => void;
		icon?: Snippet;
		class?: string;
	} = $props();
</script>

<label
	class="flex cursor-pointer flex-col items-center justify-center border-2 border-dashed bg-background text-center font-semibold transition focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary hover:border-primary {dropping
		? 'border-primary text-primary'
		: 'border-border text-text-muted'} {className}"
>
	{#if icon}
		{@render icon()}
		<span class="inline-flex items-center gap-1.5 text-text">
			<Plus class="size-4.5 text-primary" strokeWidth={2.5} aria-hidden="true" />
			{label}
		</span>
	{:else}
		<Plus class="text-handle {hint ? 'size-7' : 'size-[22px]'}" aria-hidden="true" />
		<span>{label}</span>
	{/if}
	{#if hint}
		<span class="text-caption font-normal text-text-muted">{hint}</span>
	{/if}
	<input
		type="file"
		{multiple}
		accept={ACCEPTED_IMAGE_TYPES.join(',')}
		aria-label={name ?? label}
		onchange={(event) => {
			const input = event.currentTarget;
			if (input.files) onfiles([...input.files]);
			input.value = '';
		}}
		class="sr-only"
	/>
</label>
