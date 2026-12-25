<script lang="ts">
	import { SvelteMap } from 'svelte/reactivity';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import CollectionCover from '#lib/components/collections/CollectionCover.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import LinkListDialog from '#lib/components/ui/LinkListDialog.svelte';
	import LinkRow from '#lib/components/ui/LinkRow.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { recipesCount } from '#lib/collections/counts.js';
	import {
		comesAlong,
		didText,
		nothingNew,
		tickedOf,
		type TransferCollection
	} from '#lib/transfer/collections.js';
	import RecipeThumb from '#lib/components/recipe/RecipeThumb.svelte';
	import HereStamp from './HereStamp.svelte';
	import TransferList, { slipGutter } from './TransferList.svelte';
	import TransferRow from './TransferRow.svelte';
	import TransferThumb from './TransferThumb.svelte';

	/**
	 * The collections section of a transfer slip (import and export): a
	 * heading like the slip's stamp, a row per collection, ticked by
	 * default unless it brings nothing new; its count opens the collection's
	 * recipes. Unticking a collection leaves it behind while its recipes still travel. With
	 * `ontick` one without a ticked recipe can be ticked too: the caller then
	 * ticks its recipes.
	 */
	let {
		collections,
		take = $bindable({}),
		locked = false,
		max = Infinity,
		ontick,
		onretry
	}: {
		collections: TransferCollection[];
		take?: Record<string, boolean>;
		/** While a transfer runs, nothing can be ticked. */
		locked?: boolean;
		/** How many go at most: the first ones, which the heading counts. */
		max?: number;
		/** A collection was ticked by hand. */
		ontick?: (c: TransferCollection) => void;
		onretry?: (slug: string) => void;
	} = $props();

	const headingId = $props.id();
	let listSlug = $state('');
	let listOpen = $state(false);
	const listed = $derived(collections.find((c) => c.slug === listSlug));
	const along = $derived(Math.min(max, collections.filter((c) => comesAlong(c, take)).length));

	/** Each row's count button, which takes the focus when "Try again" goes. */
	const countButtons = new SvelteMap<string, HTMLElement | null>();

	/** The row's count. */
	function countText(c: TransferCollection) {
		const ticked = tickedOf(c);
		const total = c.recipes.length;
		if (ticked === 0 && !ontick) return m.settings_transfer_collection_none_ticked();
		return ticked > 0 && ticked < total
			? m.settings_transfer_collection_partial({ ticked, total })
			: recipesCount(total);
	}

	/** What the import will do with it, beside the count. */
	function planText(c: TransferCollection) {
		if (!c.plan) return undefined;
		if (!c.plan.exists) return m.settings_transfer_collection_will_create();
		const { added } = c.plan;
		if (added === 0) return m.settings_transfer_collection_exists_none();
		return added === 1
			? m.settings_transfer_collection_exists_one()
			: m.settings_transfer_collection_exists({ added });
	}

	/** The plan shows while the row is ticked, or says why it is not. */
	const showsPlan = (c: TransferCollection) =>
		!c.written && !c.outcome && (comesAlong(c, take) || nothingNew(c));

	/** The line under the list's title: what comes along, or what this import did. */
	function listText(c: TransferCollection) {
		const n = { ticked: tickedOf(c), total: c.recipes.length };
		const one = n.ticked === 1;
		if (!c.written)
			return one
				? m.settings_transfer_collection_list_one(n)
				: m.settings_transfer_collection_list(n);
		// A recipe that was here may have been in it before.
		const extended = c.outcome?.kind === 'done' && c.outcome.did === 'extended';
		return extended && !c.recipes.some((r) => r.here)
			? m.settings_transfer_collection_list_added(n)
			: one
				? m.settings_transfer_collection_list_done_one(n)
				: m.settings_transfer_collection_list_done(n);
	}
</script>

<div class={slipGutter}>
	<h3 id={headingId} class="border-y border-border py-2 text-label text-text-muted uppercase">
		{along === collections.length
			? m.settings_transfer_collections_heading({ count: collections.length })
			: m.settings_transfer_collections_heading_ticked({
					ticked: along,
					total: collections.length
				})}
	</h3>
</div>
<TransferList labelledby={headingId} short>
	{#each collections as c (c.slug)}
		{@const stuck = tickedOf(c) === 0 && !ontick}
		{@const out = comesAlong(c, take) ? c.outcome : undefined}
		{@const stamped = !out && nothingNew(c)}
		{@const count = countText(c)}
		{@const plan = tickedOf(c) > 0 && showsPlan(c) ? planText(c) : undefined}
		{#snippet status()}
			<span class="text-micro whitespace-nowrap text-text-muted">
				{#if stamped}
					<HereStamp />
				{:else if out?.kind === 'sending'}
					{m.settings_transfer_state_processing()}
				{:else if out?.kind === 'done'}
					<span class="text-text">✓ {didText(out.did)}</span>
				{:else if out?.kind === 'failed'}
					<!-- On a phone the state gives way to the retry, which alone fits
					     the line; the reason under the title says it failed. -->
					<span class={['text-destructive', { 'max-md:hidden': !out.final }]}
						>✗ {m.settings_transfer_state_failed()}</span
					>
					{#if !out.final}
						<span class="max-md:hidden">·</span>
						<Button
							variant="text"
							size="sm"
							onclick={() => {
								countButtons.get(c.slug)?.focus();
								onretry?.(c.slug);
							}}
							><!-- Over the tap area of the row's link, which reaches up to it from
							     the next line at 320px. --><span
								class="relative z-1">{m.common_retry()}</span
							></Button
						>
					{/if}
				{/if}
			</span>
		{/snippet}
		<TransferRow
			bind:checked={
				() => comesAlong(c, take),
				(v) => {
					take[c.slug] = v;
					if (v) ontick?.(c);
				}
			}
			disabled={stuck || locked || out?.kind === 'done' || out?.kind === 'sending'}
			title={c.title}
			plan={out || stamped ? planText(c) : undefined}
			muted={stuck}
			href={c.written?.href ?? null}
			hrefLabel={m.settings_transfer_collection_open({ title: c.title })}
			note={out?.kind === 'failed' ? out.message : null}
			trailing={out || stamped ? status : undefined}
		>
			{#snippet media()}
				<TransferThumb src={c.thumb ?? null} class="size-9 rounded-sm md:size-11">
					{#snippet fallback()}
						<CollectionCover
							collectionId={c.cover?.collectionId ?? c.slug}
							picture={c.cover?.picture ?? null}
							class="size-9 rounded-sm md:size-11"
						/>
					{/snippet}
				</TransferThumb>
			{/snippet}
			{#snippet detail()}
				<Button
					variant="text"
					size="sm"
					class="max-w-full text-left"
					bind:ref={() => countButtons.get(c.slug) ?? null, (el) => countButtons.set(c.slug, el)}
					label={stuck
						? m.settings_transfer_collection_show_none({ title: c.title })
						: m.settings_transfer_collection_show({
								title: c.title,
								count: plan ? `${count} · ${plan}` : count
							})}
					onclick={() => {
						listSlug = c.slug;
						listOpen = true;
					}}
				>
					{@const text = plan && !stamped ? plan : count}
					{@const last = /^\S+ \S+$/.test(text) ? 0 : text.lastIndexOf(' ') + 1}
					<!-- Wraps on a narrow phone rather than run under the row's
					     link; the chevron stays with the last word, a bare count whole.
					     A stamped row's plan shows on the wide row only: narrower,
					     the stamp stands on that line and says it. -->
					<span class="min-w-0 whitespace-normal"
						>{#if plan && !stamped}{count}<span class="hidden @lg:inline">&nbsp;·&nbsp;</span><br
								class="@lg:hidden"
							/>{/if}{text.slice(0, last)}<span class="whitespace-nowrap"
							>{text.slice(last)}{#if plan && stamped}<span class="hidden @lg:inline"
									>&nbsp;·&nbsp;{plan}</span
								>{/if}<ChevronRight
								class="ml-0.5 inline size-3.5 align-[-0.15em]"
								aria-hidden="true"
							/></span
						></span
					>
				</Button>
			{/snippet}
		</TransferRow>
	{/each}
</TransferList>

<!-- A collection's recipes, in its order: read-only, the ticking stays in the slip. -->
{#if listed}
	<LinkListDialog bind:open={listOpen} title={listed.title} text={listText(listed)}>
		{#each listed.recipes as r (r.key)}
			<LinkRow
				title={r.title}
				muted={r.reason !== null}
				sub={r.reason ?? (r.here ? m.settings_transfer_already_here() : undefined)}
			>
				{#snippet media()}
					<TransferThumb src={r.thumb} crop={r.crop} class="size-10 rounded-md">
						{#snippet fallback()}
							<RecipeThumb
								recipeId={r.key}
								title={r.title}
								fallback="drawing"
								class="size-10 shrink-0 rounded-md"
							/>
						{/snippet}
					</TransferThumb>
				{/snippet}
			</LinkRow>
		{/each}
	</LinkListDialog>
{/if}
