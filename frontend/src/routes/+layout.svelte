<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { toast, Toaster } from 'svelte-sonner';
	import { afterNavigate, onNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { listImport } from '#lib/shopping/new-list.svelte.js';
	import { headedTop } from '#lib/components/ui/BottomSheet.svelte';
	import { authPages, session } from '#lib/auth.svelte.js';
	// Imported here, before any page mounts, so the install state takes over
	// the `beforeinstallprompt` app.html kept and listens for the next one.
	import '#lib/install.svelte.js';
	// Registers the service worker and arms a push alarm for each running timer.
	import '#lib/push.svelte.js';
	import { palette } from '#lib/palette.svelte.js';
	import { loadUpdateStatus } from '#lib/update.svelte.js';
	import { navPlace, playerCount } from '#lib/shell.svelte.js';
	import { narrow } from '#lib/ui/narrow.js';
	import { pageTransition } from '#lib/page-transition.js';
	import { arrive } from '#lib/arrival.js';
	import { listenForLaunches } from '#lib/launch.js';
	import { listenForPushToasts } from '#lib/push-toast.js';
	import { followSession } from '#lib/session-broadcast.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import {
		needAudio,
		prepareAudio,
		startChime,
		stopChime,
		unlockAudio
	} from '#lib/recipe/chime.js';
	import { timers } from '#lib/recipe/timers.svelte.js';
	import { openDialogs } from '#lib/ui/open-dialogs.svelte.js';

	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
	// The member's shell, loaded with the session (routes/+layout.ts).
	const Shell = $derived(data.Shell);

	// At the bottom of cook mode is its big button, of a dialog its actions, of
	// a phone's menu its entries.
	const cooks = $derived(page.route.id === '/recipes/[slug]/cook');
	const wantsUp = $derived(cooks || openDialogs.any || (narrow.current && openDialogs.menu));
	const toastsCentered = $derived(cooks || narrow.current);
	// A toast stays at the edge it came in at until its exit has run; another
	// page starts anew. svelte-sonner names a toast active until its exit begins
	// and removes it 200ms later (its TIME_BEFORE_UNMOUNT, not exported).
	const TOAST_EXIT = 200;
	const toasting = $derived(toast.getActiveToasts().length > 0);
	let toastShows = $state(false);
	$effect.pre(() => {
		if (toasting) {
			toastShows = true;
			return;
		}
		const gone = setTimeout(() => (toastShows = false), TOAST_EXIT + 50);
		return () => clearTimeout(gone);
	});
	let toastsUp = $state(false);
	let toastsOn: string | null = null;
	$effect.pre(() => {
		if (!toastShows || page.route.id !== toastsOn) toastsUp = wantsUp;
		toastsOn = page.route.id;
	});
	// Up there it stands below the page's bar or head row, whatever their
	// height; beside a dialog, whose dim covers them, just below the edge.
	let covered = $state(0);
	$effect(() => {
		void page.route.id;
		if (!toastsUp || !toasting) return;
		const measure = () => (covered = headedTop());
		const bars = new ResizeObserver(measure);
		for (const bar of document.querySelectorAll('[data-covers-top]')) bars.observe(bar);
		// The head row comes and goes with the page.
		addEventListener('scroll', measure, { passive: true });
		measure();
		return () => {
			bars.disconnect();
			removeEventListener('scroll', measure);
		};
	});
	const toastsTop = $derived(
		`max(calc(16px + env(safe-area-inset-top)), ${toastsCentered ? covered + 8 : 0}px)`
	);

	// /login, /welcome (a setup or reset link's landing page), /forgot-password
	// and /confirm-email are reachable with no session at all (see
	// routes/+layout.ts) and render bare: each is its own full-page card, not
	// a page inside the app's nav.
	const isLoginRoute = $derived(authPages.some((p) => page.url.pathname.startsWith(p)));
	// Full-screen routes render without the app shell: no top bar, no bottom
	// nav, no command palette and no Cmd+K. Matched on the route id rather
	// than the pathname so the check is exact and independent of the slug.
	const isFullscreenRoute = $derived(
		page.route.id === '/recipes/[slug]/cook' || page.route.id === '/lists/[id]/shop'
	);
	// A public share has no session and no member to show a nav for -
	// its own page owns the whole viewport, wordmark and footer included.
	const isPublicShareRoute = $derived(page.url.pathname.startsWith('/s/'));
	// The error page for a failed session load (the server unreachable, say)
	// has no account to show a nav for.
	const isSessionError = $derived(page.error !== null && !session.user);
	const bare = $derived(isLoginRoute || isFullscreenRoute || isPublicShareRoute || isSessionError);
	/** Whether the phone's bottom nav shows, which a toast must clear. */
	const dock = $derived(!bare && narrow.current && navPlace(page.route.id, page.error !== null));
	/** Clear of the nav, in its own units: its height (4rem and the safe area), its lift and a gap. */
	const dockClear = 'calc(5.25rem + env(safe-area-inset-bottom))';
	// The timer player and the scan capsule above it: the toasts clear both,
	// one player's height and gap (52px) for the second.
	const players = $derived(bare ? 0 : playerCount());
	const stacked = $derived(players > 1 ? 52 : 0);

	// app.html ships a static lang attribute; the real locale is only known
	// once Paraglide has resolved it. Screen readers and spell checking read
	// this, so it has to agree with what is on screen.
	//
	// getLocale() reads the cookie, which Svelte cannot track. Login and
	// sign-out rewrite that cookie without a reload, and both set session.user
	// right after, so reading it here re-runs the effect at exactly those two
	// points. Every other locale change reloads the page.
	$effect(() => {
		void session.user;
		document.documentElement.lang = getLocale();
	});

	// The chime rings while any timer rings. A timer that starts ringing after
	// the chime gave up (or while another still rings) restarts it.
	let seenRinging = new Set<string>();
	$effect(() => {
		const ids = new Set(timers.ringing.map((t) => t.id));
		const fresh = [...ids].some((id) => !seenRinging.has(id));
		seenRinging = ids;
		if (ids.size === 0) {
			stopChime();
		} else if (fresh) {
			stopChime();
			startChime();
		}
	});

	// The audio output is open while a timer runs or rings, and closed again
	// with the last one. Browsers open it only in a gesture: the tap that
	// starts or resumes a timer, and for a timer that has had none (it came
	// back with the page, or iOS took the output while the page was away) the
	// next click anywhere. A click, since a finger's `pointerdown` is no
	// gesture to a browser.
	const sounding = $derived(timers.list.some((t) => t.state !== 'paused'));
	$effect(() => {
		needAudio(sounding);
		if (sounding) prepareAudio();
	});
	onMount(() =>
		timers.listen((event) => {
			if (event === 'start' || event === 'resume') unlockAudio();
		})
	);
	function handleClick() {
		if (sounding) {
			unlockAudio();
		}
	}

	// After an arrival (a switch or a sign-in) the reload opens under the splash's ground (app.html),
	// which closes into the avatar now that the app is there.
	onMount(() => void arrive());
	onMount(listenForLaunches);
	onMount(listenForPushToasts);
	// The owner's update status, for the overview's note and the menu's band
	// on any page; once, and again on a switch (#lib/update.svelte.ts).
	$effect(() => {
		if (session.user) void loadUpdateStatus();
	});
	// Another tab switched, signed in or out: the cookie is no longer this
	// tab's person (#lib/session-broadcast.ts).
	onMount(() => followSession(() => session.user?.id ?? null));
	onNavigate(pageTransition);
	// The root's marks for app.css, which reads them there rather than ask
	// `:root:has()` about the whole document on every change.
	$effect(() => {
		document.documentElement.toggleAttribute('data-bare', bare);
	});
	onMount(() => {
		const root = document.documentElement;
		const look = () =>
			root.toggleAttribute('data-modal', document.querySelector('[aria-modal="true"]') !== null);
		const modals = new MutationObserver(look);
		modals.observe(document.body, {
			subtree: true,
			childList: true,
			attributeFilter: ['aria-modal']
		});
		look();
		return () => modals.disconnect();
	});
	// The list import lives here, above every page, so it closes as a page
	// would have taken it along; a page rewriting its own query is not left.
	afterNavigate(({ from, to, type }) => {
		// `url` is null, whatever its type says, when the first load redirects (to the login).
		if (type === 'goto' && from?.url?.pathname === to?.url.pathname) return;
		listImport.open = false;
	});

	function handleKeydown(event: KeyboardEvent) {
		if (bare) {
			return;
		}
		if (
			(event.metaKey || event.ctrlKey) &&
			!event.shiftKey &&
			!event.altKey &&
			event.key.toLowerCase() === 'k'
		) {
			event.preventDefault();
			palette.open = !palette.open;
		}
	}
</script>

<!-- A page the back-forward cache restores shows whoever was signed in when
	 it was left, maybe the person before a switch: it loads again instead. -->
<svelte:window
	onkeydown={handleKeydown}
	onclickcapture={handleClick}
	onpageshow={(e) => e.persisted && location.reload()}
/>

<!-- `min-h-dvh`, not `min-h-screen`: on mobile browsers `100vh` is taller than
     the visible viewport, so the wrapper would outgrow the `h-dvh` cooking
     page and the document would scroll under a full-screen route. -->
<!-- `overflow-x-clip`: on a phone, anything past the right edge for even one
     layout (a lifted photo) widens Chrome's layout viewport, which at the
     page's end lowers the scroll for good. `clip`, not `hidden`: no scroll
     container, so every sticky header and bar keeps sticking. -->
<div data-app class="min-h-dvh overflow-x-clip bg-background font-sans text-text">
	{#if bare || !Shell}
		{@render children()}
	{:else}
		<Shell>
			{@render children()}
		</Shell>
	{/if}
</div>

<!--
	svelte-sonner ships its own unlayered styles for `[data-styled]` toasts,
	and unlayered CSS beats anything in Tailwind's utilities layer whatever
	its specificity - without the `!` every toast rendered white, with a black
	action button. Only the properties sonner sets carry it.
-->
<!-- A running timer's player sits at the bottom of a phone, above the nav
     where there is one, and from `md` at the bottom right, with the scan
     capsule above it; the toasts stack above both instead of on them, and above the phone's nav without one: an
     undo toast lay over the nav for its whole life. The action's hit area
     grows into the toast's padding to a finger's 44px: 11px each way from
     the padding box, which the 24px button's border leaves 22px tall. While
     a dialog or sheet is open, or a menu on a phone, and in cook mode, they
     show at the top: at the bottom they would cover its actions or the big
     button, and a tap meant for "Fertig" would land on one. From `md` a
     dialog has them at the right, over its empty corner and not its title.
     The action goes under a text that does not fit on one line beside it. -->
<Toaster
	class="font-sans!"
	position={toastsUp ? (toastsCentered ? 'top-center' : 'top-right') : undefined}
	offset={toastsUp
		? { top: toastsTop }
		: players
			? { bottom: `${(dock ? 140 : 84) + stacked}px`, right: '24px' }
			: dock
				? { bottom: dockClear }
				: undefined}
	mobileOffset={toastsUp
		? { top: toastsTop }
		: players
			? { bottom: `${(dock ? 140 : 68) + stacked}px` }
			: dock
				? { bottom: dockClear }
				: undefined}
	richColors={false}
	toastOptions={{
		classes: {
			toast:
				'rounded-toast! border-none! bg-inverse! px-[18px]! py-3.5! text-body-sm! font-semibold! text-inverse-foreground! shadow-dialog! flex-wrap!',
			content: 'basis-auto! [[data-icon]~&]:max-w-[calc(100%-1.75rem)]!',
			description: 'text-inverse-muted!',
			actionButton:
				'relative! rounded-pill! border! border-inverse-muted! bg-transparent! px-3.5! py-1.5! font-semibold! text-inverse-foreground! hover:bg-inverse-foreground/10! after:absolute after:-inset-x-1 after:-inset-y-[11px]',
			cancelButton: 'bg-transparent! font-medium! text-inverse-muted!',
			closeButton: 'border-border! bg-inverse! text-inverse-foreground!'
		}
	}}
/>
