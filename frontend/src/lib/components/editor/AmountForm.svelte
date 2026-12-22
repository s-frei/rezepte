<script lang="ts" module>
	/** Lets "Portionen" stand whole in the narrow unit field of a 320px phone. */
	export const tightUnit = 'max-[340px]:pl-2';
</script>

<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { Select } from 'bits-ui';
	import type { LinkForm } from '#lib/api/recipes.js';
	import { m } from '#lib/paraglide/messages.js';
	import { servingsUnit } from '#lib/recipe/format.js';
	import FieldBox, { fieldControl } from './FieldBox.svelte';

	/**
	 * A linked row's unit cell: what the amount counts, "×" whole recipes (its
	 * option says so, the caption under the row of how many servings) or servings. A select in the unit field's own box, so the column reads the
	 * same on a plain and a linked row; not `ui/Select`, whose trigger brings
	 * a border and a name of its own.
	 */
	let {
		id,
		value,
		count,
		error = false,
		changed = false,
		describedby,
		errorKey,
		class: className = '',
		onchange
	}: {
		id: string;
		value: LinkForm;
		/** The amount, for "serving" or "servings". */
		count: number | null;
		error?: boolean;
		changed?: boolean;
		describedby?: string;
		/** The field's key, which a save's walk through the problems finds it by. */
		errorKey: string;
		/** Its grid cell. */
		class?: string;
		onchange: (value: LinkForm) => void;
	} = $props();

	const options = [
		{ value: 'recipes', label: m.editor_link_times() },
		{ value: 'servings', label: m.servings_unit_other() }
	];
	const text = $derived(value === 'recipes' ? '×' : servingsUnit(count ?? 0, true));
	const forms = (next: string) => onchange(next === 'servings' ? 'servings' : 'recipes');
</script>

<FieldBox
	for={id}
	id="{id}-box"
	label={m.editor_ingredient_unit()}
	filled
	{error}
	data-changed={changed || undefined}
	data-error-key={errorKey}
	class={className}
>
	<Select.Root type="single" bind:value={() => value, forms}>
		<Select.Trigger
			{id}
			aria-label="{m.editor_ingredient_unit()}: {value === 'recipes'
				? m.editor_link_times()
				: text}"
			aria-describedby={describedby}
			class="{fieldControl()} {value === 'servings'
				? `${tightUnit} max-[340px]:pr-4`
				: ''} relative flex items-center pr-5 text-left @xl:pr-6.5"
		>
			<span class="truncate">{text}</span>
			<ChevronDown
				class="absolute top-1/2 right-px size-4 -translate-y-1/2 text-text-muted @xl:right-2.5"
				aria-hidden="true"
			/>
		</Select.Trigger>
		<Select.Portal>
			<!-- On the field's own edges (the box, not the trigger 2px inside it). -->
			<Select.Content
				customAnchor="#{id}-box"
				preventScroll={false}
				align="start"
				sideOffset={6}
				collisionPadding={16}
				class="z-50 w-max min-w-(--bits-floating-anchor-width) origin-(--bits-floating-transform-origin) rounded-2xl border border-popover-border bg-popover p-1.5 shadow-dialog motion-safe:animate-drop motion-reduce:animate-appear"
			>
				{#each options as option (option.value)}
					<Select.Item
						value={option.value}
						label={option.label}
						class="flex h-11 cursor-default items-center rounded-sm px-2.5 text-body-sm text-text outline-none data-highlighted:bg-popover-highlight data-selected:font-semibold data-selected:text-accent-foreground"
					>
						{option.label}
					</Select.Item>
				{/each}
			</Select.Content>
		</Select.Portal>
	</Select.Root>
</FieldBox>
