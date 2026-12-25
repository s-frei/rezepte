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

	// Bits UI closes on a touch's click, but adds the listener for it only
	// 10 ms after the finger lands. The click of a quicker tap, or of any on a
	// busy page, came before it and the dialog stayed. So the click is said
	// again once the listener is there; it hears one only, so a click that was
	// heard the first time does nothing twice.
	function repeat(event: MouseEvent & { currentTarget: HTMLElement }) {
		if (!event.isTrusted) return;
		const dim = event.currentTarget;
		setTimeout(() => dim.click(), 20);
	}
</script>

<Dialog.Overlay forceMount>
	{#snippet child({ props, open })}
		{#if open}
			<div
				{...props}
				{@attach endGlide}
				onclick={repeat}
				class="fixed inset-0 z-50 bg-overlay"
				style:clip-path={clipPath}
				transition:fade={{ duration: prefersReducedMotion.current ? 0 : 200 }}
			></div>
		{/if}
	{/snippet}
</Dialog.Overlay>
