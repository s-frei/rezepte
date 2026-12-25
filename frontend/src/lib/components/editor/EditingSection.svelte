<script lang="ts">
	import { onMount } from 'svelte';
	import Lock from '@lucide/svelte/icons/lock';
	import LockOpen from '@lucide/svelte/icons/lock-open';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import type { EditPolicy } from '#lib/api/recipes.js';
	import { getSettings, type Settings } from '#lib/api/settings.js';
	import RadioMark from '#lib/components/ui/RadioMark.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { policyHint, type PolicyCopy } from '#lib/recipe/access.js';

	let {
		policy = $bindable(),
		canChange,
		isAuthor,
		authorName,
		setting,
		lockedByDefault = null,
		copy
	}: {
		policy: EditPolicy;
		/** False for a member editing someone else's recipe or collection (open, or Default while the instance is open). */
		canChange: boolean;
		/** Whether the person editing created it; the hints say "you" to them and name the author to anyone else. */
		isAuthor: boolean;
		authorName: string;
		/** The instance-wide switch "Default" follows for this kind of thing. */
		setting: keyof Pick<Settings, 'recipesLockedByDefault' | 'collectionsLockedByDefault'>;
		/** That switch's state where the page loaded it; asked for here otherwise. */
		lockedByDefault?: boolean | null;
		/** The sentences about the thing guarded: `recipePolicyCopy()` or `collectionPolicyCopy()`. */
		copy: PolicyCopy;
	} = $props();

	const id = $props.id();

	// Unknown until loaded, and on a failed load, the hint says only that
	// "Default" follows the instance-wide setting.
	onMount(() => {
		if (lockedByDefault !== null) return;
		getSettings()
			.then((settings) => (lockedByDefault = settings[setting]))
			.catch(() => {});
	});

	const options = [
		{ value: 'default', label: m.editor_policy_default(), icon: SettingsIcon },
		{ value: 'open', label: m.editor_policy_open(), icon: LockOpen },
		{ value: 'locked', label: m.editor_policy_locked(), icon: Lock }
	] as const;

	const hint = (value: EditPolicy) =>
		policyHint(value, lockedByDefault, { isAuthor, name: authorName });
</script>

<!--
	One tile per choice, each saying what it means, in one row where the card is
	wide enough for three. Native radios, not a Bits UI RadioGroup: that one
	moves along one axis only, and the tiles stand in a row or in a column.
	The Default tile keeps two lines, since its hint grows when the setting is in.

	A fact, not a choice, for someone who may not change it. Such a person only
	reaches the editor while the thing is editable by everyone: it is either
	open, and the sentence names who opened it, or on Default while the
	instance is open, and the Default hint says so. Locked cannot occur here.
-->
{#if canChange}
	<div class="@container">
		<div role="radiogroup" aria-label={copy.label} class="grid gap-2 @xl:grid-cols-3">
			{#each options as { value, label, icon: Icon } (value)}
				{@const chosen = policy === value}
				<label
					class="relative flex cursor-pointer flex-col gap-1 rounded-md border px-4 py-3 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary {chosen
						? 'border-accent-foreground/35 bg-accent'
						: 'border-border bg-surface-elevated hover:bg-surface'}"
				>
					<span class="flex items-center gap-2 text-body font-semibold text-text">
						<Icon
							aria-hidden="true"
							class="size-[18px] shrink-0 {chosen ? 'text-primary' : 'text-text-muted'}"
						/>
						<span id="{id}-{value}" class="min-w-0 flex-1">{label}</span>
						<RadioMark checked={chosen} />
					</span>
					<span
						id="{id}-{value}-hint"
						class="text-caption text-pretty {chosen
							? 'text-accent-foreground'
							: 'text-text-muted'} {value === 'default' ? 'min-h-[2lh]' : ''}">{hint(value)}</span
					>
					<!-- Over the whole tile, last so it takes the tap. -->
					<input
						type="radio"
						name={id}
						{value}
						bind:group={policy}
						aria-labelledby="{id}-{value}"
						aria-describedby="{id}-{value}-hint"
						class="absolute inset-0 cursor-pointer appearance-none opacity-0"
					/>
				</label>
			{/each}
		</div>
	</div>
{:else}
	<p
		class="flex items-start gap-2 rounded-md bg-background px-4 py-3 text-body-sm text-pretty text-text-muted"
	>
		<LockOpen class="mt-0.5 size-[18px] shrink-0" aria-hidden="true" />
		{policy === 'open' ? copy.readonlyOpen(authorName) : hint('default')}
	</p>
{/if}
