<script lang="ts">
	import RequiredMark from '#lib/components/ui/RequiredMark.svelte';
	import { m } from '#lib/paraglide/messages.js';
</script>

<!-- What the star on a label means, once per form, by the heading of the
     first section, where the first star is. It keeps its star when the
     fields have turned to checks: it explains the star. Hidden from
     assistive tech, which hears `aria-required` on each field and has no
     star to decode. -->
<p aria-hidden="true" class="text-micro text-text-muted">
	<RequiredMark state="empty" />
	{m.editor_required_legend()}
</p>
