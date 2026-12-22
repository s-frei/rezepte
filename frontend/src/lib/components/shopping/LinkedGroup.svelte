<script module lang="ts">
	// A dish may link twenty recipes, and a dialog that built all their rows
	// in one go would stand still for it. So only about a screen of rows comes
	// with the dialog; the rest follows from the top down, a few recipes a
	// frame, each keeping the room its rows will take.
	/** Recipes are built until this many rows are: more than a screen shows. */
	const ROWS_AT_ONCE = 16;
	/** Rows built at once since the dialog, or whatever else, began to build its recipes. */
	let begun = 0;
	let frame = 0;
	const waiting: { lines: number; show: () => void }[] = [];

	function nextFrame() {
		for (let rows = 0; waiting.length > 0 && rows < ROWS_AT_ONCE;) {
			const group = waiting.shift()!;
			rows += group.lines;
			group.show();
		}
		frame = waiting.length > 0 ? requestAnimationFrame(nextFrame) : 0;
	}

	/** Calls `show` when the rows may be built: now, or in the frame that reaches them. Returns how to stop waiting for it. */
	function inTurn(lines: number, show: () => void) {
		if (begun < ROWS_AT_ONCE) {
			// One recipe after the other in the same task: the next task starts over.
			if (begun === 0) queueMicrotask(() => (begun = 0));
			begun += lines || 1;
			show();
			return () => {};
		}
		const group = { lines, show };
		waiting.push(group);
		frame ||= requestAnimationFrame(nextFrame);
		return () => {
			const at = waiting.indexOf(group);
			if (at >= 0) waiting.splice(at, 1);
		};
	}
</script>

<script lang="ts">
	import { onDestroy, untrack, type Snippet } from 'svelte';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import LinkMark from '#lib/components/recipe/LinkMark.svelte';
	import Thread from '#lib/components/recipe/Thread.svelte';
	import Checkbox from '#lib/components/ui/Checkbox.svelte';
	import Switch from '#lib/components/ui/Switch.svelte';
	import DotLine from '#lib/components/ui/DotLine.svelte';
	import type { GroupLine, Join } from '#lib/shopping/join.js';
	import { LIT } from '#lib/ui/reveal.js';
	import { glideHeight, unfold } from '#lib/ui/unfold.svelte.js';
	import { m } from '#lib/paraglide/messages.js';
	import PickRow from './PickRow.svelte';

	// A linked recipe in an add dialog: one box for all of it, its ingredients
	// in the recipe page's thread below, and whether to buy whole recipes.
	// Where the chosen list has enough of it already, the head alone says so.
	// `aside` is the control at the end of an ingredient's row.
	let {
		id,
		title,
		join,
		picked,
		onpick,
		onwhole,
		small = false,
		aside
	}: {
		id?: string;
		title: string;
		/** What adding it does to the chosen list. */
		join: Join;
		/** Whether any of it goes on the list. */
		picked: boolean;
		/** Picks or drops the ingredients of these keys; without keys all of them. */
		onpick: (picked: boolean, keys?: string[]) => void;
		onwhole: (whole: boolean) => void;
		/** One type step down, as the plan's dialog sets its lines. */
		small?: boolean;
		aside?: Snippet<[GroupLine]>;
	} = $props();

	const uid = $props.id();
	let open = $state(true);
	/** Its rows are built; until then their room is kept. */
	let built = $state(false);
	onDestroy(
		inTurn(
			untrack(() => join.lines.length),
			() => (built = true)
		)
	);

	const unfolded = $derived(open && !join.enough);
	const all = $derived(join.enough ? picked : join.picked.size === join.lines.length);

	/** The last count there was: with enough on the list it fades out and keeps its room. */
	let last = { selected: 0, total: 0 };
	const count = $derived.by(() => {
		if (!join.enough) last = { selected: join.picked.size, total: join.lines.length };
		return last;
	});

	let need = $state<HTMLElement>();
	glideHeight(
		() => need,
		() => join.says
	);
</script>

{#snippet name()}
	<span
		class="block break-words hyphens-auto [hyphenate-limit-chars:12_6_6] {picked
			? 'text-text'
			: 'text-text-muted'}"><LinkMark caption={title} hung={unfolded} /></span
	>
{/snippet}

{#snippet about()}
	<span
		id="{uid}-need"
		bind:this={need}
		class="block overflow-clip text-caption text-pretty text-text-muted"
	>
		{#each join.says as parts, i (i)}<DotLine {parts} />{/each}
	</span>
{/snippet}

<!-- The guide line starts under the box, on its axis (10px in), its ring
	     hangs beside the first caption, and it branches to the middle of each
	     ingredient's first line. -->
<div
	{id}
	class="{LIT} grid scroll-mt-4 grid-cols-[auto_minmax(0,1fr)] gap-x-3 border-b border-dashed border-border [--thread-axis:10px] [--thread-branch:calc(0.625rem_+_0.5lh_-_0.5px)] [--thread-ground:var(--color-surface-elevated)] [--thread-head:2] [--thread-indent:32px] [--thread-reach:17px] [--thread-ring:14.75px] [--thread-row:2] [--thread-start:calc(0.625rem_+_(1lh_-_20px)/2_+_20px)] last:border-b-0 {small
		? 'text-body-sm'
		: 'text-body'}"
>
	<Thread icon={BookOpen} open={unfolded} small folds>
		{#snippet head()}
			<!-- The box's own column, 44px wide and the head's height, is its target. -->
			<label
				class="col-start-1 row-span-2 row-start-1 -mx-3 {join.enough && picked
					? ''
					: 'cursor-pointer'} self-stretch px-3 pt-[calc(0.625rem_+_(1lh_-_20px)/2)]"
			>
				<Checkbox
					bind:checked={() => all, (on) => onpick(on)}
					indeterminate={picked && !all}
					disabled={join.enough && picked}
					label={title}
				/>
			</label>
			<!-- With enough on the list there is nothing to unfold: a tap picks, as on any row. -->
			<button
				type="button"
				data-group-fold
				aria-expanded={join.enough ? undefined : open}
				aria-controls={join.enough ? undefined : `${uid}-lines`}
				tabindex={join.enough ? -1 : undefined}
				disabled={join.enough && picked}
				onclick={() => (join.enough ? onpick(true) : (open = !open))}
				class="group/link col-start-2 row-span-2 row-start-1 grid min-h-11 min-w-0 cursor-pointer grid-cols-[minmax(0,1fr)] grid-rows-subgrid rounded-md py-2.5 text-left focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-default"
			>
				<span class="flex items-start gap-2">
					<span class="min-w-0 flex-1">{@render name()}</span>
					<span
						class="flex h-[1lh] shrink-0 items-center gap-1 whitespace-nowrap text-text-muted transition-[opacity,visibility] duration-(--duration-glide) ease-glide motion-reduce:transition-none {join.enough
							? 'invisible opacity-0'
							: ''}"
					>
						<span class="text-caption tabular-nums">{m.plan_to_list_picked(count)}</span>
						<ChevronDown
							class="size-4 transition-transform duration-(--duration-glide) ease-glide motion-reduce:transition-none {open
								? 'rotate-180'
								: ''}"
							aria-hidden="true"
						/>
					</span>
				</span>
				<!-- Lower than the text asks for: the ring beside it stays clear of the box. -->
				<span class="pt-[5px]">{@render about()}</span>
			</button>
		{/snippet}
		<div id="{uid}-lines">
			{#if join.wholeSwitch}
				<div transition:unfold data-thread-through>
					<div
						class="flex min-h-11 items-center justify-between gap-3 py-1.5 text-body-sm text-text-muted"
					>
						<label for="{uid}-whole" class="min-w-0 flex-1 cursor-pointer">{join.wholeSwitch}</label
						>
						<Switch
							id="{uid}-whole"
							checked={join.whole}
							label={join.wholeSwitch}
							describedby="{uid}-need"
							onchange={onwhole}
						/>
					</div>
				</div>
			{/if}
			<!-- A row is 44px and its rule at the least. -->
			<ul style:min-height={built ? undefined : `calc(${join.lines.length} * (2.75rem + 1px))`}>
				{#each built ? join.lines : [] as line (line.key)}
					<li class="flex items-start gap-1 border-t border-dashed border-border">
						<PickRow
							picked={join.picked.has(line.key)}
							label={line.name}
							locked={line.locked}
							onpick={(on) => onpick(on, [line.key])}
							{small}
							class="flex-1"
						>
							{line.amount}
							{line.name}
							{#if line.note}<span class="text-caption text-text-muted">({line.note})</span>{/if}
							{#if line.ticked}
								<span class="block text-caption text-pretty text-text-muted"
									>{line.ticked === 'opens' ? m.link_line_opens() : m.link_line_ticked()}</span
								>
							{/if}
							{#if line.staple}
								<span class="block text-caption text-text-muted">{m.plan_staple()}</span>
							{/if}
						</PickRow>
						{@render aside?.(line)}
					</li>
				{/each}
			</ul>
		</div>
	</Thread>
</div>
