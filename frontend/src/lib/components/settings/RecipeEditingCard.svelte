<script lang="ts">
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import Button from '#lib/components/ui/Button.svelte';
	import { toast } from 'svelte-sonner';
	import { updateSettings, type Settings } from '#lib/api/settings.js';
	import { session } from '#lib/auth.svelte.js';
	import { USER_GUIDE_URL } from '#lib/docs.js';
	import { optimistic } from '#lib/optimistic.js';
	import { m } from '#lib/paraglide/messages.js';
	import { failureHint } from '#lib/recipe/access.js';
	import { dismissErrors } from '#lib/ui/toast.js';
	import SettingsCard from './SettingsCard.svelte';
	import SwitchRow from './SwitchRow.svelte';

	let { ownerName, settings }: { ownerName: string; settings: Settings | null } = $props();

	type Key = 'recipesLockedByDefault' | 'collectionsLockedByDefault';

	const isOwner = $derived(session.user?.role === 'superadmin');
	// Both locks as the server holds them; null until the settings arrive.
	let locks = $derived(
		settings
			? {
					recipesLockedByDefault: settings.recipesLockedByDefault,
					collectionsLockedByDefault: settings.collectionsLockedByDefault
				}
			: null
	);

	// Applies on flip, like theme and language; each switch ends on the value
	// the server holds, so a failed write snaps back (see `optimistic`).
	const saving = (key: Key) =>
		optimistic(
			() => locks?.[key] ?? false,
			(value) => {
				if (locks) locks = { ...locks, [key]: value };
			}
		);

	// The instance's two default locks, recipes first: what the owner flips
	// and what everyone else reads.
	const rows: {
		key: Key;
		save: ReturnType<typeof saving>;
		title: () => string;
		hint: () => string;
		saved: (on: boolean) => string;
		state: (locked: boolean, owner: string) => string;
	}[] = [
		{
			key: 'recipesLockedByDefault',
			save: saving('recipesLockedByDefault'),
			title: m.settings_recipe_editing_switch,
			hint: m.settings_recipe_editing_hint,
			saved: (on) =>
				on ? m.settings_recipe_editing_saved_on() : m.settings_recipe_editing_saved_off(),
			state: (locked, owner) =>
				locked
					? m.settings_recipe_editing_state_locked({ owner })
					: m.settings_recipe_editing_state_open({ owner })
		},
		{
			key: 'collectionsLockedByDefault',
			save: saving('collectionsLockedByDefault'),
			title: m.settings_collection_editing_switch,
			hint: m.settings_collection_editing_hint,
			saved: (on) =>
				on ? m.settings_collection_editing_saved_on() : m.settings_collection_editing_saved_off(),
			state: (locked, owner) =>
				locked
					? m.settings_collection_editing_state_locked({ owner })
					: m.settings_collection_editing_state_open({ owner })
		}
	];

	async function change(row: (typeof rows)[number], next: boolean) {
		dismissErrors();
		try {
			const { answer, latest } = await row.save(
				next,
				() => updateSettings({ [row.key]: next }),
				(s) => s[row.key]
			);
			// One toast a switch: the next flip's takes its place.
			if (latest) toast.success(row.saved(answer[row.key]), { id: row.key });
		} catch (error) {
			toast.error(m.settings_recipe_editing_error(), { description: failureHint(error) });
		}
	}
</script>

<SettingsCard title={m.settings_editing_title()}>
	{#if locks}
		{#each rows as row, i (row.key)}
			{#if isOwner}
				<!-- The collections' switch under a dashed rule, a sibling of the recipes' one. -->
				<SwitchRow
					class={i > 0 ? 'mt-5 border-t border-dashed border-border pt-5' : ''}
					title={row.title()}
					hint={row.hint()}
					checked={locks[row.key]}
					onchange={(next) => change(row, next)}
				/>
			{:else if ownerName}
				<!-- Waits for the people list: without it the sentence has no one to name. -->
				<p class={['max-w-[60ch] text-body-sm text-text-muted', i > 0 && 'mt-2']}>
					{row.state(locks[row.key], ownerName)}
				</p>
			{/if}
		{/each}
	{/if}
	<!-- The card's foot, ruled off from both switches: the guide covers both.
	     It lives on GitHub Pages, outside the app. At 320px the German label
	     is wider than the card and wraps rather than run past its edge. -->
	<div class="mt-8 border-t border-border pt-5">
		<Button
			variant="text"
			href={`${USER_GUIDE_URL}editing-rights/`}
			external
			class="max-[359px]:inline max-[359px]:whitespace-normal"
		>
			{m.settings_recipe_editing_guide()}
			<ArrowUpRight aria-hidden="true" class="inline size-4 align-[-0.125em]" />
			<span class="sr-only">({m.settings_help_new_tab()})</span>
		</Button>
	</div>
</SettingsCard>
