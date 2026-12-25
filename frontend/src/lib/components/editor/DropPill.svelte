<script lang="ts">
	import Upload from '@lucide/svelte/icons/upload';

	/**
	 * The pill that says a drop is taken, centered over the place that takes
	 * it (`dropTarget`); the caller shows it while files hover and gives it a
	 * positioned parent.
	 */
	let { label }: { label: string } = $props();
</script>

<div class="pointer-events-none absolute inset-0 z-20 grid place-items-center">
	<span
		class="inline-flex items-center gap-2 rounded-pill bg-primary px-4 py-2.5 text-body-sm font-semibold text-primary-foreground shadow-cta"
	>
		<Upload class="size-4" aria-hidden="true" />
		{label}
	</span>
</div>
