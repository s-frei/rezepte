<script lang="ts">
	import DotLine from '#lib/components/ui/DotLine.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { Timer } from '#lib/recipe/timers.js';

	// Another recipe's timer: its recipe leads, so "Step 4" is never read as
	// the open recipe's. It wraps in full, before "Step 4" without the dot.
	let { timer, class: klass = '' }: { timer: Timer; class?: string } = $props();
</script>

<span
	data-timer-name
	class="text-balance break-words hyphens-auto [hyphenate-limit-chars:16_6_6] {klass}"
	><DotLine parts={[timer.recipeTitle, m.timer_step({ number: timer.step + 1 })]} /></span
>
