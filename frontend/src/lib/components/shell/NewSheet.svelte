<script lang="ts">
	import Camera from '@lucide/svelte/icons/camera';
	import Import from '@lucide/svelte/icons/import';
	import LibraryBig from '@lucide/svelte/icons/library-big';
	import ListPlus from '@lucide/svelte/icons/list-plus';
	import PencilLine from '@lucide/svelte/icons/pencil-line';
	import { Dialog } from 'bits-ui';
	import { flushSync } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import BottomSheet from '#lib/components/ui/BottomSheet.svelte';
	import { openImport } from '#lib/import.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import { shell } from '#lib/shell.svelte.js';
	import { listImport, onDraft, startList } from '#lib/shopping/new-list.svelte.js';

	// On the lists the "+" makes a list, by the same two ways; in a collection
	// a new collection stands in for writing a recipe.
	let {
		open = $bindable(false),
		lists = false,
		collections = false
	}: { open?: boolean; lists?: boolean; collections?: boolean } = $props();

	// Back and forward navigate without a tap in the sheet; it closes with
	// them, as the You sheet does.
	afterNavigate(({ from, to, type }) => {
		// A page rewriting its own query (the overview's filters, once its
		// list arrives) has not been left; anything else closes it.
		if (type === 'goto' && from?.url.pathname === to?.url.pathname) return;
		open = false;
	});

	// A new list's draft takes the keyboard (`startList`). While the sheet is
	// open its focus trap pulls the stand-in's focus back, and closing hands
	// focus to "+"; iOS drops the keyboard with either. So the sheet closes
	// first, synchronously and without that hand-back, still inside the tap.
	let handing = $state(false);
	function write() {
		if (lists && !onDraft()) {
			handing = true;
			open = false;
			flushSync();
			startList();
			return;
		}
		open = false;
		if (!lists) void goto(resolve(collections ? '/collections/new' : '/recipes/new'));
	}

	function closeFocus(event: Event) {
		if (!handing) return;
		handing = false;
		event.preventDefault();
	}

	function startImport(side: 'text' | 'photo' = 'text') {
		open = false;
		if (lists) listImport.open = true;
		else openImport('', side);
	}
</script>

{#snippet way(
	Icon: typeof Import,
	label: string,
	hint: string,
	onclick: () => void,
	disabled = false
)}
	<button
		type="button"
		{onclick}
		{disabled}
		class="group flex w-full items-center gap-3 border-b border-border py-3.5 text-left last:border-b-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
	>
		<span
			class="flex size-10 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground group-disabled:opacity-50"
			aria-hidden="true"><Icon class="size-5" /></span
		>
		<span>
			<span class="block font-semibold group-disabled:opacity-50">{label}</span>
			<!-- Not faded: disabled, it says why. -->
			<span class="block text-body-sm text-text-muted">{hint}</span>
		</span>
	</button>
{/snippet}

<!-- The phone's "+": the ways to something new where you are: writing,
     importing or scanning a recipe, or a list, after what the page itself
     takes (`shell.first`). -->
<BottomSheet bind:open onCloseAutoFocus={closeFocus}>
	<div data-sheet-body class="min-h-0 flex-1 overflow-y-auto px-5 pb-8">
		<Dialog.Title class="font-display text-heading font-medium"
			>{lists ? m.lists_new() : shell.first ? m.nav_new() : m.new_sheet_title()}</Dialog.Title
		>
		<div class="mt-2">
			{#if shell.first}
				{@const { label, hint, disabled, open: start } = shell.first}
				{@render way(
					ListPlus,
					label,
					hint,
					() => {
						open = false;
						start();
					},
					disabled
				)}
			{/if}
			{#if collections}
				{@render way(
					LibraryBig,
					m.collection_new_title(),
					m.new_sheet_collection_new_hint(),
					write
				)}
			{:else}
				{@render way(
					PencilLine,
					lists ? m.new_sheet_list_write() : m.new_sheet_write(),
					lists ? m.new_sheet_list_write_hint() : m.new_sheet_write_hint(),
					write
				)}
			{/if}
			{@render way(
				Import,
				m.new_sheet_import(),
				lists ? m.new_sheet_list_import_hint() : m.new_sheet_import_hint(),
				() => startImport()
			)}
			{#if !lists}
				{@render way(Camera, m.new_sheet_scan(), m.new_sheet_scan_hint(), () =>
					startImport('photo')
				)}
			{/if}
		</div>
	</div>
</BottomSheet>
