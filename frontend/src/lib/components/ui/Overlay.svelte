<script lang="ts">
	import { Dialog } from 'bits-ui';
	import { prefersReducedMotion } from 'svelte/motion';
	import { fade } from 'svelte/transition';

	// The dim behind every dialog and sheet, fading in and out with it. On
	// the dialogs' own layer (`z-50`), so a dialog opened over another (a
	// confirmation over a sheet) dims and blocks the one below: they stack
	// by DOM order. Below them it left the sheet under it live and bright.
	let { clipPath }: { clipPath?: string } = $props();

	// The pictures of a glide under way lie over the page, this layer
	// included: a dialog opened by its shortcut meanwhile came up under the
	// bars and the cards. The new page is already there, so the glide ends.
	const endGlide = () => document.activeViewTransition?.skipTransition();
</script>

<Dialog.Overlay forceMount>
	{#snippet child({ props, open })}
		{#if open}
			<div
				{...props}
				{@attach endGlide}
				class="fixed inset-0 z-50 bg-overlay"
				style:clip-path={clipPath}
				transition:fade={{ duration: prefersReducedMotion.current ? 0 : 200 }}
			></div>
		{/if}
	{/snippet}
</Dialog.Overlay>
