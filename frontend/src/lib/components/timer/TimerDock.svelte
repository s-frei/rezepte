<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { narrow } from '#lib/ui/narrow.js';
	import { unfold } from '#lib/ui/unfold.svelte.js';
	import TimerRow from './TimerRow.svelte';
	import TimerSummary from './TimerSummary.svelte';
	import { timerLine, timerStatus } from './status';
	import { m } from '#lib/paraglide/messages.js';
	import { byEnding, formatClock, remainingMs, type Timer } from '#lib/recipe/timers.js';
	import { timers } from '#lib/recipe/timers.svelte.js';
	import { pushUnavailable } from '#lib/push.svelte.js';

	let {
		recipeId,
		onopen,
		slim = false
	}: {
		recipeId: string;
		onopen: (t: Timer) => void;
		/** A low screen: a capsule at any width, in the footer's row; it unfolds over the whole page. */
		slim?: boolean;
	} = $props();

	// A ringing timer is the banner's, not the dock's.
	const list = $derived(byEnding(timers.list, timers.now).filter((t) => t.state !== 'ringing'));
	const first = $derived(list[0]);
	const own = $derived(first?.recipeId === recipeId);
	/** The capsule of a low screen says another recipe's timer on one line; the panel says it all. */
	const line = $derived(slim && first && !own ? timerLine(first) : undefined);
	// Phones only: wide screens always show the rows, unless they are low. Held for this visit.
	let expanded = $state(false);
	let capsule = $state<HTMLButtonElement>();
	let collapse = $state<HTMLButtonElement>();
	/** What the panel grows from, and shrinks back to. */
	let capsuleHeight = $state(0);
	/** How high the panel of a low screen may be: from its lower edge up to the header's own padding. */
	let room = $state(0);
	const measure = () => (room = (capsule?.getBoundingClientRect().bottom ?? 0) - 12);
	/** Wide screens have the rows bare, in the page. */
	const bare = $derived(!slim && !narrow.current);

	// The pressed button goes away, so focus follows to its counterpart.
	async function setExpanded(value: boolean) {
		if (value) {
			capsuleHeight = capsule?.offsetHeight ?? 0;
			measure();
		}
		expanded = value;
		await tick();
		(value ? collapse : capsule)?.focus();
	}

	const over = $derived(slim && expanded);
	// The banner of a ringing timer is in the header, which the panel would cover.
	const ringing = $derived(timers.ringing.length);
	let rang = 0;
	$effect(() => {
		if (ringing > rang && untrack(() => over)) void setExpanded(false);
		rang = ringing;
	});
	// The panel goes with its last timer; the next one starts as the capsule.
	$effect(() => {
		if (!first) expanded = false;
	});

	// Before the page's own Escape, which leaves cook mode.
	function onkeydowncapture(event: KeyboardEvent) {
		if (!over || event.key !== 'Escape') return;
		event.preventDefault();
		void setExpanded(false);
	}

	// What a screen reader hears: a start, a pause and a resume, once each -
	// never the countdown. The end is the banner's `role="alert"`.
	let announcement = $state('');
	onMount(() =>
		timers.listen((event, t) => {
			const name = m.timer_name({ number: t.step + 1, phrase: t.phrase });
			if (event === 'pause') {
				announcement = `${name} · ${m.timer_paused()}`;
			} else if (event === 'start' || event === 'resume') {
				announcement = `${name} · ${formatClock(remainingMs(t, Date.now()))}`;
			}
		})
	);
</script>

<svelte:window {onkeydowncapture} onresize={measure} />

<p class="sr-only" aria-live="polite">{announcement}</p>

{#snippet rows(size: string)}
	{#each list as t (t.id)}
		<div class={size}>
			<TimerRow
				timer={t}
				now={timers.now}
				showRecipe={t.recipeId !== recipeId}
				onopen={() => {
					// Focus stays out of the dock, so that the keys page the step it opens.
					if (over) expanded = false;
					onopen(t);
				}}
			/>
		</div>
	{/each}
{/snippet}

{#if first}
	<div
		data-timer-dock
		transition:unfold
		class={slim ? 'max-w-[392px] min-w-[min(17.5rem,50vw)] flex-[1_1_240px]' : 'shrink-0'}
	>
		<div
			class="flex flex-col items-center {slim
				? 'min-h-14 justify-center'
				: 'gap-1.5 px-5 pb-2.5 md:px-8'}"
		>
			<!-- Below `md` the panel on `time`, the capsule's own color, grows out
			     of the capsule and shrinks back into it, both on one lower edge:
			     a slim panel lies over the page, as wide as it needs, and the
			     hidden capsule keeps its place;
			     from `md` the bare rows, two side by side, always - one alone as
			     wide as the footer under it. -->
			<div
				class="relative grid w-full items-end justify-items-center *:[grid-area:1/1] {slim
					? 'grid-cols-1'
					: ''}"
			>
				{#if (slim || !expanded) && !bare}
					<button
						type="button"
						bind:this={capsule}
						onclick={() => setExpanded(true)}
						aria-label={line ? `${m.timer_expand()} · ${line}` : m.timer_expand()}
						aria-expanded="false"
						class="flex min-h-12 w-full max-w-[392px] items-center gap-2.5 rounded-3xl bg-time hover-tint py-1.5 pr-3.5 pl-2 text-time-foreground transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary active:scale-[.98] {expanded
							? 'invisible'
							: ''}"
					>
						<TimerSummary
							timer={first}
							now={timers.now}
							title={own ? m.timer_name({ number: first.step + 1, phrase: first.phrase }) : line}
							detail={own
								? timerStatus(first, timers.now)
								: line
									? undefined
									: [timerStatus(first, timers.now), first.phrase]}
							more={list.length - 1}
							chevronClass="rotate-180"
						/>
					</button>
				{/if}
				{#if bare}
					<div class="flex w-full max-w-[760px] flex-wrap justify-center gap-2">
						{@render rows(list.length === 1 ? 'w-full max-w-[392px]' : 'w-[calc(50%-4px)]')}
					</div>
				{:else if expanded}
					{#if slim}
						<!-- A tap beside the panel folds it and reaches nothing below. -->
						<div
							role="presentation"
							onclick={() => setExpanded(false)}
							class="fixed inset-0 z-60"
						></div>
					{/if}
					<!-- The rounded panel clips and the rows scroll inside its padding,
					     so a scrollbar runs on the straight part of the edge (as
					     SearchBar's list). The head stays outside the scroll, so it
					     stays in view and its button's focus ring has the panel's
					     padding. -->
					<div
						transition:unfold={{ from: capsuleHeight }}
						class="w-full max-w-[392px] overflow-hidden rounded-3xl bg-time {slim
							? 'absolute bottom-0 left-0 z-60 min-w-[min(20rem,calc(100vw-7rem))] shadow-lift'
							: 'z-10 min-w-0'}"
					>
						<div
							class="flex flex-col gap-2 p-2 {slim ? '' : 'max-h-[40dvh]'}"
							style:max-height={slim ? `${room}px` : undefined}
						>
							<div class="-mt-0.5 flex shrink-0 items-center justify-between pl-2.5">
								<p class="text-caption font-semibold text-time-foreground">
									{list.length === 1 ? m.timer_count_one() : m.timer_count({ count: list.length })}
								</p>
								<button
									type="button"
									bind:this={collapse}
									onclick={() => setExpanded(false)}
									aria-label={m.timer_collapse()}
									aria-expanded="true"
									class="grid size-11 place-items-center rounded-full hover-tint text-time-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
								>
									<ChevronDown class="size-[18px]" aria-hidden="true" />
								</button>
							</div>
							<div class="flex min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain">
								{@render rows('')}
							</div>
						</div>
					</div>
				{/if}
			</div>
			{#if !slim && pushUnavailable()}
				<p data-push-unavailable class="text-center text-caption text-balance text-text-muted">
					{m.timer_push_unavailable()}
				</p>
			{/if}
		</div>
	</div>
{/if}
