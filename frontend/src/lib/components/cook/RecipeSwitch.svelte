<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { innerWidth } from 'svelte/reactivity/window';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { m } from '#lib/paraglide/messages.js';
	import { rovingRadio } from '#lib/ui/roving-radio.js';
	import { scrollFades } from '#lib/ui/scroll-fades.svelte.js';
	import { glideHeight, unfold } from '#lib/ui/unfold.svelte.js';
	import RecipeRow from './RecipeRow.svelte';
	import StateMark, { type InPlay } from './StateMark.svelte';

	// The recipes in play where a rail would cut a name. Folded, a bar with the
	// open one in full (cut after two lines in the header of a low screen) and,
	// set apart, what goes on in the others. Open, one row per recipe, all as
	// high as the highest, in a list that lies over the bar and the step:
	// nothing under it moves. The open recipe's row comes out of the bar and
	// goes back into it. A pick folds it, a tap beside it, a step, the focus
	// leaving it, Back and the page's Escape do.
	let {
		items,
		active,
		onselect,
		open = $bindable(false),
		short = false,
		nameOnly = false
	}: {
		items: InPlay[];
		/** The id of the recipe on screen. */
		active: string;
		/** Marks the row it was given as the open one, then folds the list. */
		onselect: (item: InPlay) => void;
		open?: boolean;
		/** A low screen: the folded bar is one caption line high. */
		short?: boolean;
		/** In the header of a low screen: the folded bar has two lines for the name and no amount. */
		nameOnly?: boolean;
	} = $props();

	const current = $derived(items.find((item) => item.id === active) ?? items[0]);
	// What is done is told by the open list: here a check would read as the open recipe's.
	const others = $derived(items.filter((i) => i !== current && i.timer));
	const ringing = $derived(others.find((i) => i.timer?.state === 'ringing'));

	let nav = $state<HTMLElement>();
	let bar = $state<HTMLElement>();
	let rows = $state<HTMLElement>();

	// What the bar shows of them, as text: the effects below measure, and go
	// by this so they run when the bar changes and never for a timer's tick.
	const shown = $derived(
		JSON.stringify([current.id, current.title, current.amount, others.map((o) => o.id)])
	);
	const ringingTitle = $derived(ringing?.title);

	// The other recipe's name may take another line.
	glideHeight(
		() => nav,
		() => shown
	);

	$effect(() => {
		void shown;
		const row = rows?.querySelector<HTMLElement>('[aria-current]');
		if (row) rows!.style.setProperty('--row', `${row.offsetTop - rows!.scrollTop}px`);
	});

	// The focus goes along: to the open recipe's row, and back to the bar.
	let was = untrack(() => open);
	$effect.pre(() => {
		if (open === was) return;
		was = open;
		untrack(() => {
			if (!nav?.contains(document.activeElement)) return;
			const target = open ? '[data-rows] [tabindex="0"]' : '[data-bar]';
			void tick().then(() =>
				nav?.querySelector<HTMLElement>(target)?.focus({ preventScroll: true })
			);
		});
	});

	// A bell names its recipe only where both names show whole and the open
	// one's keeps its lines: the bar never grows because a timer rings.
	let named = $state(false);
	$effect(() => {
		void [shown, innerWidth.current, short];
		if (ringingTitle === undefined || !bar) {
			named = false;
			return;
		}
		const el = bar;
		named = false;
		void tick().then(async () => {
			const height = el.offsetHeight;
			named = true;
			await tick();
			const name = el.querySelector<HTMLElement>('[data-ringing]');
			if (el.offsetHeight > height || (name && name.scrollWidth > name.clientWidth)) named = false;
		});
	});

	/** The lines of what an element says, or an icon's box. */
	function lines(el: Element) {
		if (!el.firstChild || el instanceof SVGElement) return [el.getBoundingClientRect()];
		const text = document.createRange();
		text.selectNodeContents(el);
		return [...text.getClientRects()];
	}
	/**
	 * The list unfolds out of the bar. The open recipe's book, name and
	 * chevron go from where the bar shows them to their places in its row
	 * (`row-part`) and the line below the name fades, so the list turns into
	 * the bar, right at the end, where both show the same: it hides the bar
	 * but for the last twentieth, in which it fades. A name that breaks
	 * elsewhere in the bar is gone by then, or the two would show over each
	 * other. The rows follow by `--unfold`, 0 to 1, written here alone: an
	 * inherited property restyles all that is inside on every frame.
	 */
	function grow(node: HTMLElement) {
		const row = node.querySelector<HTMLElement>('[aria-current]')!;
		const top = row.offsetTop - rows!.scrollTop;
		const from = bar!.querySelectorAll('[data-part]');
		row.querySelectorAll<HTMLElement | SVGElement>('[data-part]').forEach((part, i) => {
			const [inBar, inRow] = [lines(from[i]), lines(part)];
			const [[a], [b], box] = [inBar, inRow, part.getBoundingClientRect()];
			const scale = a.height / b.height;
			const style = part.style;
			style.setProperty('--from-scale', `${scale}`);
			const same =
				inBar.length === inRow.length &&
				inBar.every((at, n) => Math.abs(at.width - inRow[n].width * scale) < 3);
			style.opacity = same ? '' : 'clamp(0, (var(--unfold, 1) - 0.05) * 10, 1)';
			// Scaled around its middle.
			const x = box.left + box.width / 2;
			const y = box.top + box.height / 2;
			style.setProperty('--from-x', `${a.left - x - (b.left - x) * scale}px`);
			style.setProperty('--from-y', `${a.top + top - y - (b.top - y) * scale}px`);
		});
		const { css, ...pace } = unfold(node, { from: bar!.offsetHeight });
		return {
			...pace,
			css: (t: number) => `--unfold: ${t}; ${css(t)}; opacity: ${Math.min(1, t * 20)}`
		};
	}

	const raised = 'bg-surface shadow-card dark:bg-popover';
	const ring =
		'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary';
</script>

<nav
	bind:this={nav}
	aria-label={m.cook_recipes()}
	class="relative"
	onfocusout={({ relatedTarget }) => {
		if (relatedTarget && !nav?.contains(relatedTarget as Node)) open = false;
	}}
>
	<div bind:this={bar} inert={open} class="rounded-2xl bg-background p-1">
		<button
			type="button"
			data-bar
			aria-expanded={open}
			onclick={() => (open = true)}
			class="relative flex w-full items-center gap-2 rounded-xl pr-2 pl-3.5 text-left text-text after:absolute after:inset-x-0 after:-inset-y-2.5 {raised} {ring}"
		>
			<!-- As in the open list, so the name stays put when it opens. -->
			<BookOpen data-part class="mr-1 size-4 shrink-0 text-text-muted" aria-hidden="true" />
			<!-- The amount runs on after the name, on its line where it fits. -->
			<span
				class="min-w-0 flex-1 leading-tight text-pretty {short
					? 'py-1 text-caption'
					: 'py-2 text-body-sm'}"
			>
				<span
					data-name
					data-part
					class="mr-1.5 font-semibold break-words hyphenate-words {nameOnly ? 'line-clamp-2' : ''}"
					>{current.title}</span
				>
				{#if current !== items[0] && !nameOnly}
					<span
						class="inline-block text-caption font-medium {current.changed
							? 'text-accent-foreground dark:text-primary'
							: 'text-text-muted'}">{current.amount}</span
					>
				{/if}
			</span>
			{#if others.length}
				<span
					class="flex max-w-[45%] items-center gap-1.5 self-stretch border-l border-border pl-2 dark:border-background {ringing
						? 'text-accent-foreground dark:text-primary'
						: ''}"
				>
					{#each others as other (other.id)}
						{#if named && other === ringing}
							<span data-ringing class="min-w-0 truncate text-caption font-semibold"
								>{other.title}</span
							>
						{:else}
							<span class="sr-only">{other.title}</span>
						{/if}
						<StateMark item={other} step={false} />
					{/each}
				</span>
			{/if}
			<ChevronDown data-part class="size-4 shrink-0 text-text-muted" aria-hidden="true" />
		</button>
	</div>
	{#if open}
		<!-- It grows out of the bar it lies on, and shrinks back to it. -->
		<div
			transition:grow
			class="absolute inset-x-0 top-0 overflow-hidden rounded-2xl bg-background shadow-lift"
		>
			<div class="scroll-fades relative [--fade-ground:var(--color-background)] [--fade-right:0px]">
				<div
					data-rows
					bind:this={rows}
					{@attach scrollFades()}
					class="grid max-h-[min(70dvh,30rem)] translate-y-[calc((var(--unfold,1)-1)*var(--row,0px))] auto-rows-[minmax(min-content,1fr)] gap-0.5 overflow-y-auto overscroll-contain rounded-2xl p-1"
				>
					{#each items as item, i (item.id)}
						{@const on = item === current}
						<button
							type="button"
							tabindex={on ? 0 : -1}
							aria-current={on ? 'page' : undefined}
							aria-expanded={on ? true : undefined}
							onclick={() => {
								if (on) open = false;
								else onselect(item);
							}}
							onkeydown={(event) =>
								rovingRadio(event, i, items.length, (next) =>
									nav?.querySelectorAll<HTMLElement>('[data-rows] button')[next].focus()
								)}
							class="flex min-h-12 w-full items-center gap-3 rounded-xl py-2 pr-2 pl-3.5 transition {ring} {on
								? raised
								: 'hover-tint'}"
						>
							<RecipeRow {item} open={on} />
						</button>
					{/each}
				</div>
			</div>
		</div>
	{/if}
</nav>
