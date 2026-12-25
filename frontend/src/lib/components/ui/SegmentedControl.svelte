<script lang="ts" generics="T extends string">
	import { RadioGroup } from 'bits-ui';
	import { tick, type Component } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import type { LucideProps } from '@lucide/svelte';
	import { glideTiming } from '#lib/ui/ease.js';

	type IconComponent = Component<LucideProps>;

	/**
	 * `dot` marks a segment as waiting for the reader - a pending invitation -
	 * with the nav's dot; its text is what a screen reader says instead.
	 */
	type Option = { value: T; label: string; icon?: IconComponent; dot?: string };

	let {
		value = $bindable(),
		options,
		label,
		disabled = false,
		size = 'md',
		track = 'background',
		fill = false,
		view = false,
		onchange,
		onrepick
	}: {
		value: T;
		options: Option[];
		/** Accessible name of the group. */
		label: string;
		/**
		 * `aria-disabled`, not the native attribute: the checked segment stays
		 * in the tab order and every click and arrow key is dropped.
		 */
		disabled?: boolean;
		/**
		 * `sm` is 36px tall, the one height of a `SettingsRow` control. On a
		 * `surface` track it keeps 36px segments at every width in a 42px
		 * track, a cell of the overview's search plate, whose
		 * pill wears the hairline of the card size's thumb beside it.
		 */
		size?: 'md' | 'sm';
		/**
		 * The ground the track reads on: `background` is a `bg-background`
		 * track for a `surface` panel; `surface` heads a `bg-background`
		 * sheet: a bordered `bg-surface` track with the checked segment in
		 * `primary` - the choice a whole sheet hangs on, so it has to read at
		 * a glance in the dark too. Phones keep the 36px segments (the sheet's
		 * fit steps count on every pixel there; the 44px hit area comes from
		 * `::after` as for every track), `md` grows them to 44px in body type.
		 * It fills its box from `md` too, the segments sharing it equally.
		 */
		track?: 'background' | 'surface';
		/**
		 * Fills its box from `md` as on phones, the segments sharing it: a
		 * form field of its own line rather than a control in a row.
		 */
		fill?: boolean;
		/**
		 * A view switch on a `surface` track: the checked segment wears the
		 * accent's "you are here" sand, flat; a setting's value keeps the primary pill.
		 */
		view?: boolean;
		/** Fires after the user picks a different segment. */
		onchange?: (value: T) => void;
		/** Fires when the user clicks the checked segment, which changes nothing. */
		onrepick?: () => void;
	} = $props();

	let trackEl = $state<HTMLElement>();
	let pillEl = $state<HTMLSpanElement | null>(null);
	const onSurface = $derived(track === 'surface');
	const plateCell = $derived(onSurface && size === 'sm');

	// The checked segment holds the pill, so nothing is measured at rest: on
	// the overview's plate a measure per resize laid the whole overview out
	// once more. Only a pick reads the two places, for the glide between them,
	// from where the pill is now: a pick back in mid-glide turns it around.
	const place = () => {
		if (!pillEl || !trackEl) return null;
		const [pill, box] = [pillEl, trackEl].map((el) => el.getBoundingClientRect());
		return { x: pill.x - box.x, y: pill.y - box.y, w: pill.width, h: pill.height };
	};

	// Bits UI's radio group does the roving tabindex and the arrow keys;
	// `readonly` keeps a disabled group focusable and drops every pick.
	async function select(next: T) {
		const from = prefersReducedMotion.current ? null : place();
		value = next;
		onchange?.(next);
		if (!from) return;
		await tick();
		const to = place();
		if (!to || !pillEl) return;
		pillEl.animate(
			[
				{
					translate: `${from.x - to.x}px ${from.y - to.y}px`,
					width: `${from.w}px`,
					height: `${from.h}px`
				},
				{ translate: '0px 0px', width: `${to.w}px`, height: `${to.h}px` }
			],
			glideTiming(pillEl)
		);
	}

	// A disabled group keeps focus where it is, too.
	function holdKeys(event: KeyboardEvent) {
		if (disabled && /^(Arrow|Home$|End$)/.test(event.key)) event.preventDefault();
	}
</script>

<!--
	Phones get the full width with equal segments: sized by its content the
	control was a constant 297px and overflowed its card on anything narrower
	than 390px (and on wider screens once the reader scales up their system
	font). Desktop keeps the content width, and the control does not shrink
	beside text in a row. A label never truncates: when the segments no
	longer fit side by side (200% text on a phone) they wrap onto a second
	line, and the pill follows them there. The track's 24px corners read as
	a pill at one line's height and stay a soft box at two.

	The icons hang off a container query rather than a screen breakpoint,
	because what decides whether they fit is the width of whatever box the
	control sits in, not the size of the device: three labeled segments plus
	icons need 275px, so they appear from 280px of container width - a 375px
	phone shows them, a 360px one does not. Two segments fit with their icons
	in any box, so only three or more make the box a container. The
	container is phones only: from `md` the control sits content-sized in
	rows, where an inline-size container would measure 0, and so does a
	plate cell sized by its content.
-->
<div class="shrink-0 {options.length > 2 ? 'max-md:@container' : ''}">
	<!-- On a phone or any touch screen each segment's `::after` reaches over the track's 4px
	     above and below it, so a 36px segment hits on 44px. -->
	<!-- The checked look is one pill behind the labels that glides from the
	     segment it left; on each segment, the background blinked across. -->
	<RadioGroup.Root
		bind:value={() => value, (next) => select(next as T)}
		readonly={disabled}
		orientation="horizontal"
		aria-label={label}
	>
		{#snippet child({ props })}
			<div
				{...props}
				bind:this={trackEl}
				aria-disabled={disabled || undefined}
				class="relative isolate flex w-full flex-wrap {plateCell
					? 'rounded-pill border border-handle bg-surface p-0.5'
					: onSurface
						? 'rounded-3xl border border-handle bg-surface p-1 md:border-[1.5px]'
						: 'rounded-3xl p-1'} {onSurface
					? ''
					: fill
						? 'bg-background'
						: 'bg-background md:inline-flex md:w-auto'}"
			>
				{#each options as option (option.value)}
					{@const checked = option.value === value}
					{@const Icon = option.icon}
					<RadioGroup.Item
						value={option.value}
						aria-disabled={disabled || undefined}
						onkeydown={holdKeys}
						onclick={() => {
							if (checked && !disabled) onrepick?.();
						}}
						class="relative inline-flex {plateCell
							? 'h-9 text-body-sm'
							: onSurface
								? 'h-9 text-body-sm md:h-11 md:text-body'
								: size === 'sm'
									? 'h-7 text-body-sm'
									: 'h-9 text-body-sm'} min-w-fit flex-1 items-center justify-center gap-2 rounded-pill {plateCell
							? 'px-2 md:px-3.5'
							: 'px-2'} {!plateCell
							? 'font-semibold'
							: checked
								? 'font-bold'
								: 'font-medium'} transition after:absolute after:inset-x-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary md:not-pointer-coarse:after:hidden {size ===
							'sm' && !onSurface
							? 'after:-inset-y-2'
							: 'after:-inset-y-1'} {onSurface
							? 'duration-(--duration-glide) ease-glide motion-reduce:duration-0'
							: fill
								? 'md:px-4'
								: 'md:flex-none md:px-4'} {checked
							? onSurface
								? view
									? 'text-accent-foreground'
									: 'text-primary-foreground'
								: 'text-text'
							: disabled
								? 'text-text-muted'
								: 'text-text-muted hover:text-text'}"
					>
						{#if checked}
							<span
								bind:this={pillEl}
								aria-hidden="true"
								class="absolute top-0 left-0 -z-10 size-full rounded-pill {onSurface
									? view
										? `bg-accent ${plateCell ? 'ring-1 ring-accent-foreground/60 ring-inset dark:ring-accent-foreground/45' : ''}`
										: 'bg-primary shadow-cta'
									: 'bg-surface shadow-card'}"
							></span>
						{/if}
						{#if Icon}
							<Icon
								class="{onSurface ? 'size-4 md:size-4.5' : 'size-4'} shrink-0 {options.length > 2
									? 'hidden md:block @min-[280px]:block'
									: ''} {plateCell && checked ? 'text-primary' : ''}"
								strokeWidth={plateCell && checked ? 2.25 : 2}
								aria-hidden="true"
							/>
						{/if}
						<!-- The bold of the checked label keeps its width in both states
						     (a copy of no height under it), so nothing beside moves. -->
						<span
							data-label={plateCell ? option.label : undefined}
							class={plateCell
								? 'after:invisible after:block after:h-0 after:overflow-hidden after:font-bold after:content-[attr(data-label)]'
								: ''}>{option.label}</span
						>
						{#if option.dot}
							<span
								aria-hidden="true"
								class="size-2 shrink-0 rounded-full {checked && onSurface && !view
									? 'bg-primary-foreground'
									: 'bg-primary'}"
							></span>
							<span class="sr-only">{option.dot}</span>
						{/if}
					</RadioGroup.Item>
				{/each}
			</div>
		{/snippet}
	</RadioGroup.Root>
</div>
