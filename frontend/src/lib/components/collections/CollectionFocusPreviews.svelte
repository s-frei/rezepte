<script lang="ts">
	import { FOCUS_CAPTION, type FocusView } from '#lib/components/editor/ImageFocusDialog.svelte';
	import { m } from '#lib/paraglide/messages.js';

	/**
	 * The collection's two places in small: its card in the overview, whose
	 * 3:2 picture the top of its page shows on a computer too, and the 2:1
	 * banner atop its page on a phone.
	 */
	let { title, view }: { title: string; view: FocusView } = $props();
</script>

{#snippet figures()}
	<figure class="m-0" {...view.hover(3 / 2)}>
		<div
			class="overflow-hidden rounded-xl bg-surface-elevated shadow-card dark:ring-1 dark:ring-border"
		>
			<img
				src={view.src}
				alt=""
				class="block aspect-[3/2] w-full object-cover transition-[object-position] duration-200 motion-reduce:transition-none"
				style:object-position={view.pos(3 / 2)}
			/>
			<p class="line-clamp-2 px-2 pt-1.5 pb-2 font-display text-micro leading-tight font-medium">
				{title}
			</p>
		</div>
		<figcaption class={FOCUS_CAPTION}>{m.collection_focus_card()}</figcaption>
	</figure>
	<figure class="m-0" {...view.hover(2)}>
		<img
			src={view.src}
			alt=""
			class="block aspect-[2/1] w-full rounded-xl object-cover shadow-cover transition-[object-position] duration-200 motion-reduce:transition-none"
			style:object-position={view.pos(2)}
		/>
		<figcaption class={FOCUS_CAPTION}>{m.collection_focus_header()}</figcaption>
	</figure>
{/snippet}

{#if view.phone}
	<div class="grid grid-cols-[3fr_4fr] items-end gap-3">{@render figures()}</div>
{:else}
	{@render figures()}
{/if}
