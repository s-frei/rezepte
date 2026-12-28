<script lang="ts" module>
	/** The page's column, which the overview's grid fills (the photo dialog measures a card in it). */
	export const PAGE_COLUMN = 'mx-auto max-w-[1280px] px-5 md:px-8';
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import { untrack } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import { session } from '#lib/auth.svelte.js';
	import { importDialog } from '#lib/import.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import { refineDialog } from '#lib/recipe/refine-dialog.svelte.js';
	import { invitations } from '#lib/shopping/invitations.svelte.js';
	import { bottomNav, navPlace, playerCount } from '#lib/shell.svelte.js';
	import TimerIndicator from '#lib/components/timer/TimerIndicator.svelte';
	import CommandPalette from '#lib/components/ui/CommandPalette.svelte';
	import ImportDialog from '#lib/components/import/ImportDialog.svelte';
	import IosInstallSheet from '#lib/components/install/IosInstallSheet.svelte';
	import { listHref } from '#lib/shopping/href.js';
	import { listImport } from '#lib/shopping/new-list.svelte.js';
	import { scanJobs } from '#lib/scan/jobs.svelte.js';
	import BottomNav from './BottomNav.svelte';
	import TopBar from './TopBar.svelte';
	import { isField } from './typing';

	let { children }: { children: Snippet } = $props();

	// The phone's nav shows only where one of its places is current; pages
	// with their own action bar, and the error page, go without it.
	const place = $derived(navPlace(page.route.id, page.error !== null));
	const withNav = $derived(place !== null);
	// A running timer's player sits above the phone's nav (or the bottom
	// edge), and from `md` in the bottom right corner: the page ends above it.
	// The scan capsule stacks above it, one player's height and gap more.
	const players = $derived(playerCount());
	const bottom = $derived(
		players === 2
			? `md:pb-[9.25rem] ${withNav ? 'pb-[12.25rem]' : 'pb-[9.25rem]'}`
			: players === 1
				? `md:pb-24 ${withNav ? 'pb-36' : 'pb-24'}`
				: `md:pb-8 ${withNav ? 'pb-20' : 'pb-10'}`
	);

	// Whose session it is: derived, so a saved profile, which replaces
	// `session.user` with the same account, reopens no stream and reads
	// neither the jobs nor the lists and plans again.
	const userId = $derived(session.user?.id);
	// The scans stream keeps the list and the room live while the tab shows:
	// a hidden tab holds none of the browser's few connections per host, and
	// gets the list anew with the stream it opens when it comes back.
	let visible = $state(!document.hidden);
	// Derived, so a navigation that stays off /s/ keeps the stream open.
	const shared = $derived(page.url.pathname.startsWith('/s/'));
	$effect(() => {
		if (userId && visible && !shared) return untrack(() => scanJobs.follow());
	});
	// The member's AI jobs: looked at on start, for another account, and
	// whenever the import or the refine dialog closes, so a job left running
	// there shows at once.
	$effect(() => {
		void userId;
		if (!importDialog.open && !refineDialog.open) untrack(() => void scanJobs.look());
	});
	// The capsule is a chunk of its own, loaded beside that first read
	// rather than in every page's first load.
	const capsule = import('#lib/components/scan/ScanCapsule.svelte');

	// A chunk of its own - its preview brings the row editor and its drag and
	// drop - loaded on the lists, the only place that opens it. A failed load
	// says so once the dialog is asked for, and the next opening tries again.
	let ListImportDialog =
		$state.raw<typeof import('#lib/components/shopping/ListImportDialog.svelte').default>();
	$effect(() => {
		if (place !== 'lists') return;
		const asked = listImport.open;
		import('#lib/components/shopping/ListImportDialog.svelte').then(
			(loaded) => (ListImportDialog = loaded.default),
			() => {
				if (!asked) return;
				listImport.open = false;
				toast.error(m.list_action_error());
			}
		);
	});

	// The nav dot: on mount, on sign-in and whenever the tab comes back.
	$effect(() => {
		if (userId) void invitations.look(userId);
	});

	// A navigation can take the focused field away without a `focusout`, so
	// it reads the focus afresh; one that keeps the focus keeps `typing`.
	afterNavigate(() => {
		bottomNav.typing = isField(document.activeElement);
	});
</script>

<!-- A window that never hid (a laptop beside the phone) learns of a scan
     started elsewhere when it gets the focus back, its stream dead or not. -->
<svelte:window
	onfocus={() => {
		if (session.user) void scanJobs.refresh();
	}}
	onfocusin={(event) => (bottomNav.typing = isField(event.target))}
	onfocusout={() => (bottomNav.typing = false)}
/>

<svelte:document
	onvisibilitychange={() => {
		visible = !document.hidden;
		if (document.hidden) invitations.hid();
		else if (session.user) void invitations.look(session.user.id);
	}}
/>

<TopBar />
<main class="{PAGE_COLUMN} {bottom}">
	{@render children()}
</main>
<TimerIndicator aboveNav={withNav} />
{#await capsule then { default: ScanCapsule }}
	<ScanCapsule aboveNav={withNav} />
{/await}
{#if place}
	<BottomNav {place} />
{/if}
<CommandPalette />
<ImportDialog />
{#if place === 'lists' && ListImportDialog}
	<ListImportDialog
		bind:open={listImport.open}
		mode={{ kind: 'new' }}
		ondone={(list) => void goto(listHref(list.id))}
	/>
{/if}
<IosInstallSheet />
