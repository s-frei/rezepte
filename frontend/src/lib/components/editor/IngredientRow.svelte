<script lang="ts" module>
	/**
	 * The one-line layout's columns: grip, name, amount, unit, note, ×. The
	 * name leads as on two lines, where it is line 1, so the focus order
	 * (and a phone keyboard's "Next") reads the same at every width. The
	 * group's column header (IngredientGroupEditor) lays itself out on the
	 * same string, so its names stay over the fields.
	 */
	export const wideColumns =
		'@xl:grid-cols-[1.25rem_minmax(0,1.5fr)_5rem_7.25rem_minmax(8rem,1fr)_1.75rem] @xl:gap-x-2';

	/**
	 * The same columns without the grip and the × (the review's edit row and
	 * its header): with a leading checkbox column, and without. Tailwind reads
	 * whole class names only, so the widths are written out here, beside
	 * `wideColumns`, and change together with it.
	 */
	export const wideFieldsLead =
		'@xl:grid-cols-[1.25rem_minmax(0,1.5fr)_5rem_7.25rem_minmax(8rem,1fr)]';
	export const wideFields = '@xl:grid-cols-[minmax(0,1.5fr)_5rem_7.25rem_minmax(8rem,1fr)]';
</script>

<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import Unlink from '@lucide/svelte/icons/unlink';
	import X from '@lucide/svelte/icons/x';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { DropdownMenu } from 'bits-ui';
	import { m } from '#lib/paraglide/messages.js';
	import type { LinkedRecipe, LinkForm } from '#lib/api/recipes.js';
	import {
		isBlank,
		isLinkedRow,
		parseNumber,
		switchForm,
		unlinkRow,
		type FormIngredient
	} from '#lib/recipe/form.js';
	import { formatServings, servingsUnit } from '#lib/recipe/format.js';
	import { servingsLabel } from '#lib/recipe/links.js';
	import { undoable } from '#lib/ui/undo.js';
	import { unfold } from '#lib/ui/unfold.svelte.js';
	import LinkGone from '#lib/components/recipe/LinkGone.svelte';
	import CheckMark from '#lib/components/ui/CheckMark.svelte';
	import FieldBubble from '#lib/components/ui/FieldBubble.svelte';
	import MenuContent from '#lib/components/ui/MenuContent.svelte';
	import LimitEdge from '#lib/components/ui/LimitEdge.svelte';
	import { rules } from '#lib/validation/fields.js';
	import type { Problem } from '#lib/validation/rule.js';
	import AmountForm, { tightUnit } from './AmountForm.svelte';
	import DragHandle from './DragHandle.svelte';
	import FieldBox, { fieldControl } from './FieldBox.svelte';
	import NoteToggle from './NoteToggle.svelte';
	import LinkMenuItems from './LinkMenuItems.svelte';
	import RecipeChip from './RecipeChip.svelte';
	import UnitInput from './UnitInput.svelte';

	let {
		row = $bindable(),
		problem,
		changed = () => false,
		missing = false,
		duplicate = false,
		linked,
		linksFull = false,
		onother = () => {},
		onenter,
		onbackspace,
		onremove
	}: {
		/** Part of the form's `$state`, so the fields are mutated in place. */
		row: FormIngredient;
		/** What the form shows on a field now, by its key (`FormValidation.problem`). */
		problem: (key: string) => Problem | null;
		/** Whether a field differs from the saved recipe, by its key (`changedFields`). */
		changed?: (key: string) => boolean;
		/** The recipe has no ingredient yet and this is where the first one goes. */
		missing?: boolean;
		/** The name occurs again in this group, so no step can link to the row. */
		duplicate?: boolean;
		/** The recipe the row links; undefined on a plain row. */
		linked?: Pick<LinkedRecipe, 'id' | 'slug' | 'title' | 'servings' | 'coverImageId' | 'images'>;
		/** The recipe links as many others as it may. */
		linksFull?: boolean;
		/** Asks for another recipe in place of the linked one, or of a deleted one. */
		onother?: () => void;
		/** Enter in the name or note field: add a row below and focus it. */
		onenter: () => void;
		/** Backspace in an otherwise empty row: remove it. */
		onbackspace: () => void;
		onremove: () => void;
	} = $props();

	// The row's problems in DOM order. A name that is missing is fixed by
	// deleting the row as well as by naming it, so its bubble offers both.
	const problems = $derived.by(() => {
		const name = problem(`name:${row.id}`);
		return {
			name:
				name?.kind === 'required'
					? { ...name, fix: { label: m.editor_fix_delete_row(), apply: onremove } }
					: name,
			quantity: problem(`quantity:${row.id}`),
			unit: problem(`unit:${row.id}`),
			note: problem(`note:${row.id}`)
		};
	});
	const nameError = $derived(!!problems.name);
	/** The fields showing a bubble, as text: the same for as long as the same bubbles show. */
	const bubbles = $derived(
		(['name', 'quantity', 'unit', 'note'] as const).filter((field) => problems[field]).join(' ')
	);
	const bubbled = $derived(bubbles !== '');
	/** The first of the bubbles under the grid, by its index in `quantity, unit, note`. */
	const firstBelow = $derived([problems.quantity, problems.unit, problems.note].findIndex(Boolean));
	const quantityError = $derived(!!problems.quantity);
	const labels = {
		name: m.editor_ingredient_name(),
		quantity: m.editor_ingredient_quantity(),
		unit: m.editor_ingredient_unit(),
		note: m.editor_ingredient_note()
	};

	/**
	 * A counted field's room for its count: on two lines the grid's row gap
	 * and the row's padding hold it, so the box drops the margin app.css
	 * gives it; on one line the box keeps it.
	 */
	const counted = '@max-xl:mb-0';

	// Where each bubble's arrow points: at its own field, whichever line or
	// column that field sits in at this width (measured, see `pointArrows`).
	let arrows = $state<Partial<Record<keyof typeof labels, string>>>({});

	function pointArrows(node: HTMLElement) {
		// Measured again when a bubble comes or goes, not on every key: `problems` is a new object each time the form is checked.
		if (!bubbles) return;
		const measure = () => {
			const next: typeof arrows = {};
			for (const field of ['name', 'quantity', 'unit', 'note'] as const) {
				const bubble = node.querySelector(`#ingredient-${field}-error-${row.id}`);
				const box = node
					.querySelector(`#ingredient-${field}-${row.id}`)
					?.closest('fieldset, [data-chip]');
				if (bubble && box) {
					const left = box.getBoundingClientRect().left - bubble.getBoundingClientRect().left;
					next[field] = `${Math.max(12, Math.round(left + 16))}px`;
				}
			}
			arrows = next;
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(node);
		return () => observer.disconnect();
	}

	const empty = $derived(
		isBlank(row.quantity) && isBlank(row.unit) && isBlank(row.name) && isBlank(row.note)
	);

	// On one line the note has its column whether filled or not, so the field
	// is always there. On two lines it would cost a line of its own, and most
	// rows have no note: the field waits behind its toggle until asked for, and
	// a row whose note has text always shows it. Open while focused whatever
	// it holds: emptying a note mid-typing must not take the field away, only
	// leaving it folds it (`foldNote`).
	let noteOpen = $state(false);
	const hasNote = $derived(row.note.trim() !== '');
	const showNote = $derived(noteOpen || hasNote);
	let noteInput = $state<HTMLInputElement>();
	/** A pointer is down somewhere on the page; see `foldNote`. */
	let pressed = false;

	const describedBy = $derived(
		[
			nameError && `ingredient-name-error-${row.id}`,
			duplicate && `ingredient-name-duplicate-${row.id}`
		]
			.filter(Boolean)
			.join(' ') || undefined
	);

	/** The recipe this row linked was deleted, and nobody rewrote the row since. */
	const orphaned = $derived(row.linkedRecipeId === null && isLinkedRow(row));

	/** Something stands on a line of its own under the name, over the amount's. */
	const underName = $derived(!!problems.name || orphaned);

	/**
	 * What the unit's field reads. Of a deleted recipe the amount's form
	 * ("servings", "×"), as the page has it, until somebody writes a unit.
	 */
	const unitText = $derived(
		!orphaned
			? row.unit
			: row.linkedAs === 'recipes'
				? '×'
				: servingsUnit(parseNumber(row.quantity) ?? 0, true)
	);
	function writeUnit(text: string) {
		if (text === unitText) return;
		if (orphaned) row.linkedAs = '';
		row.unit = text;
	}

	/** The row as unlinking left it, while the toast still offers the link back. */
	let unlinked = $state.raw<{ toast: string | number; row: string }>();
	function dropUndo() {
		if (unlinked) toast.dismiss(unlinked.toast);
		unlinked = undefined;
	}
	onDestroy(dropUndo);
	// What was written since stands, and so does a link that took the last place.
	$effect(() => {
		if (unlinked && (linksFull || JSON.stringify(row) !== unlinked.row)) dropUndo();
	});
	async function unlink() {
		const { name, unit, linkedRecipeId, linkedAs } = row;
		const title = linked?.title ?? name;
		unlinkRow(row, title);
		unlinked = {
			row: JSON.stringify(row),
			toast: toast(
				m.editor_link_unlinked({ title }),
				undoable(() => {
					if (unlinked) Object.assign(row, { name, unit, linkedRecipeId, linkedAs });
				})
			)
		};
		await tick();
		document.getElementById(`ingredient-name-${row.id}`)?.focus();
	}

	/** An edit is the member's answer to an import's "please check". */
	function clearHint() {
		row.source = undefined;
		row.invented = undefined;
	}

	/**
	 * Enter - a phone keyboard's "next" arrow - walks the row: name, amount,
	 * unit. From the unit or the note it starts the next ingredient, so a
	 * list is typed without leaving the keyboard. `next` is the field it
	 * moves to; none means the row is done.
	 */
	function handleKeydown(event: KeyboardEvent, next?: 'quantity' | 'unit') {
		if (event.key === 'Backspace' && empty) {
			event.preventDefault();
			onbackspace();
			return;
		}
		if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing) {
			return;
		}
		event.preventDefault();
		if (next) {
			document.getElementById(`ingredient-${next}-${row.id}`)?.focus();
		} else {
			onenter();
		}
	}

	async function openNote() {
		noteOpen = true;
		await tick();
		noteInput?.focus();
	}

	/**
	 * An emptied note folds back behind its toggle once left. On a phone the
	 * fold moves everything below the row up, and a tap that took the focus
	 * blurs the field before its click: folding then would slide something
	 * else under the finger and the click would land on nothing. So the fold
	 * waits until the press is over and its click has been dispatched (a
	 * touch tap fires its mouse events and click in one task, a mouse its
	 * mouseup and click).
	 */
	function foldNote() {
		const fold = () =>
			setTimeout(() => {
				if (row.note.trim() === '' && document.activeElement !== noteInput) {
					noteOpen = false;
				}
			});
		if (pressed) {
			// Whichever ends the press; the other is dropped with it.
			const controller = new AbortController();
			const end = () => {
				controller.abort();
				fold();
			};
			window.addEventListener('pointerup', end, { signal: controller.signal });
			window.addEventListener('pointercancel', end, { signal: controller.signal });
		} else {
			fold();
		}
	}
</script>

<svelte:window
	onpointerdowncapture={() => (pressed = true)}
	onpointerupcapture={() => (pressed = false)}
	onpointercancelcapture={() => (pressed = false)}
/>

<!--
    The row is its own size container. svelte-dnd-action drags a copy of the
    list item appended to <body>, outside every container of the editor; a
    query against one of those would leave the copy on its two-line layout,
    so a one-line row turned into another-looking one under the pointer.
-->
<div class="@container" {@attach pointArrows}>
	<!--
        On two lines the rows of a group are not tiles: a hairline above each
        sets them apart, 8px inside it on either side - but not above the
        first, nor right under the drop slot, which would draw the line onto
        the slot's edge. On one line they keep the plain 6px rhythm (3px each)
        without hairlines. A row with a bubble keeps as much room under its
        last bubble as stands between a field and its bubble, 16px; the
        last row less, as the add button below brings its own 6px. A
        picked-up row (`pickUp`) stands on a card drawn behind it, 8px out to
        the sides and 8px above and below its content, and hides its
        hairline; the dragged copy is cloned with the card.
    -->
	<div
		class="relative border-t border-border {bubbled
			? 'pt-2 pb-4 in-data-[lift=up]:before:bottom-2 in-[li:last-child]:pb-2.5 in-[li:last-child]:in-data-[lift=up]:before:bottom-0.5 @xl:pt-0.75 @xl:pb-3.25 @xl:in-data-[lift=up]:before:bottom-1.25 @xl:in-[li:last-child]:pb-3.25 @xl:in-[li:last-child]:in-data-[lift=up]:before:bottom-1.25'
			: 'py-2 @xl:py-0.75 @xl:in-data-[lift=up]:before:-bottom-1.25'} lift-row in-data-[lift=up]:border-t-transparent in-[[data-slot]+li]:border-t-0 in-[li:first-child]:border-t-0 @xl:border-t-0 @xl:in-data-[lift=up]:before:-top-1.25"
	>
		<!--
            One grid, two layouts. Narrow: grip, fields and a 44px action
            column; name and × on line 1, amount, unit and the note toggle on
            line 2, then the amount error and the note field full width. Each
            field's label sits in its top border, so cells align to the bottom
            of their line. Wide: everything on one line, no labels (the group's
            column header names the fields). The switch follows the row's own
            width (container query), not the window's. DOM order is name,
            quantity, unit, note for both, so tab order reads like the row.
        -->
		<div
			class="grid grid-cols-[1.25rem_minmax(0,1fr)_2.75rem] items-end gap-x-1.5 gap-y-4 @xl:items-start @xl:gap-y-1.5 {wideColumns}"
		>
			<DragHandle
				label={m.editor_ingredient_reorder()}
				class="col-1 row-1 @xl:col-auto @xl:row-auto {linked ? 'mt-1.5 self-start @xl:mt-0' : ''}"
			/>

			{#if linked}
				<!-- On one line it keeps the room under it that a counted field keeps. -->
				<div data-chip class="col-2 row-1 min-w-0 @xl:mb-2.5">
					<RecipeChip
						id="ingredient-name-{row.id}"
						recipe={linked}
						error={nameError}
						changed={changed(`name:${row.id}`)}
						describedby={describedBy}
						errorKey="name:{row.id} ingredientGroups"
						{onother}
						onunlink={unlink}
					/>
				</div>
			{:else}
				<FieldBox
					for="ingredient-name-{row.id}"
					label={m.editor_ingredient_name()}
					filled={row.name !== ''}
					error={nameError || missing}
					data-limit-box
					data-changed={changed(`name:${row.id}`) || undefined}
					class="{counted} col-2 row-1"
				>
					<input
						id="ingredient-name-{row.id}"
						bind:value={row.name}
						oninput={() => {
							clearHint();
							// Another ingredient is written in the deleted recipe's place.
							if (orphaned) row.linkedAs = '';
						}}
						onkeydown={(event) => handleKeydown(event, 'quantity')}
						type="text"
						autocomplete="off"
						enterkeyhint="next"
						aria-invalid={nameError || missing ? 'true' : undefined}
						data-error-key="name:{row.id} ingredientGroups"
						aria-describedby={describedBy}
						data-name-of={row.id}
						class={fieldControl()}
					/>
					<LimitEdge
						value={row.name}
						rule={rules.recipe.name}
						quiet
						id="ingredient-name-{row.id}"
					/>
				</FieldBox>
			{/if}
			<!-- The name's bubble right under the name: on two lines between
			     line 1 and the amount's line (which moves down a line), on one
			     line under the row's fields, before the other fields' bubbles.
			     It spans the fields, never the × column on one line; on two
			     lines it ends with the row, as the note field does. -->
			{#if underName}
				<div class="col-[2/4] row-2 flex flex-col gap-2 @xl:col-[2/6] @xl:row-2">
					<!-- 6px under the field and 14px above what follows, as a linked row's
					     caption; a bubble takes its place. -->
					{#if orphaned && !problems.name}
						<div class="-mt-2.5 flex @xl:mb-2">
							<DropdownMenu.Root>
								<DropdownMenu.Trigger
									class="group/gone relative flex items-center gap-1 rounded-xs leading-none before:absolute before:-inset-x-2 before:-top-2 before:-bottom-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
								>
									<LinkGone />
									<ChevronDown
										class="size-3 shrink-0 text-text-muted transition-transform group-data-[state=open]/gone:rotate-180 motion-reduce:transition-none"
										aria-hidden="true"
									/>
								</DropdownMenu.Trigger>
								<MenuContent align="start" sideOffset={6} collisionPadding={16} class="min-w-48">
									<LinkMenuItems {onother} onunlink={unlink} />
								</MenuContent>
							</DropdownMenu.Root>
						</div>
					{:else if problems.name}
						<!-- A refused link's words name the recipe themselves. -->
						<FieldBubble
							id="ingredient-name-error-{row.id}"
							problem={problems.name}
							arrow={arrows.name}
							name={linked ? undefined : labels.name}
						/>
					{/if}
				</div>
			{/if}
			<!-- Amount fits a typical value and its label; the unit takes the rest. -->
			<div
				class="col-2 {underName
					? 'row-3'
					: 'row-2'} grid grid-cols-[4.75rem_minmax(0,1fr)] gap-1.5 self-start @xl:contents"
			>
				<FieldBox
					for="ingredient-quantity-{row.id}"
					label={m.editor_ingredient_quantity()}
					filled={row.quantity !== ''}
					error={quantityError}
					data-changed={changed(`quantity:${row.id}`) || undefined}
					class="@xl:col-3 @xl:row-1"
				>
					<input
						id="ingredient-quantity-{row.id}"
						data-section-focus
						bind:value={row.quantity}
						oninput={clearHint}
						onkeydown={(event) => handleKeydown(event, 'unit')}
						type="text"
						inputmode="decimal"
						enterkeyhint="next"
						autocomplete="off"
						aria-invalid={quantityError ? 'true' : undefined}
						data-error-key="quantity:{row.id}"
						aria-describedby={quantityError ? `ingredient-quantity-error-${row.id}` : undefined}
						class="{fieldControl()} pr-1 font-semibold"
					/>
				</FieldBox>
				{#if linked && row.linkedAs !== ''}
					<AmountForm
						id="ingredient-unit-{row.id}"
						value={row.linkedAs}
						count={parseNumber(row.quantity)}
						error={!!problems.unit}
						changed={changed(`unit:${row.id}`)}
						describedby={problems.unit ? `ingredient-unit-error-${row.id}` : undefined}
						errorKey="unit:{row.id}"
						class="@xl:col-4 @xl:row-1"
						onchange={(form: LinkForm) => switchForm(row, form, linked.servings)}
					/>
				{:else}
					<FieldBox
						for="ingredient-unit-{row.id}"
						label={m.editor_ingredient_unit()}
						filled={unitText !== ''}
						error={!!problems.unit}
						data-limit-box
						data-changed={changed(`unit:${row.id}`) || undefined}
						data-error-key="unit:{row.id}"
						class="{counted} @xl:col-4 @xl:row-1"
					>
						<UnitInput
							id="ingredient-unit-{row.id}"
							bind:value={() => unitText, writeUnit}
							oninput={clearHint}
							onkeydown={(event) => handleKeydown(event)}
							class="{fieldControl()} {tightUnit}"
							labeled
							enterkeyhint="next"
							aria-invalid={problems.unit ? 'true' : undefined}
							aria-describedby={problems.unit ? `ingredient-unit-error-${row.id}` : undefined}
						/>
						<LimitEdge
							value={unitText}
							rule={rules.recipe.unit}
							quiet
							id="ingredient-unit-{row.id}"
						/>
					</FieldBox>
				{/if}
			</div>
			<!-- A tap opens the note field and focuses it. -->
			<NoteToggle
				filled={hasNote}
				expanded={showNote}
				controls="ingredient-note-{row.id}"
				onclick={openNote}
				class="col-3 {underName ? 'row-3' : 'row-2'} mt-1.5 self-start @xl:hidden"
			/>
			{#if linked && row.linkedAs !== ''}
				{@const times = parseNumber(row.quantity) || 1}
				<!-- What the amount stands for, right under it: "×" in servings, servings of how many;
				     it shares the amount's line, below the fields, however tall the name beside
				     them. It folds only with the link; a bubble there takes its place at once. -->
				<div
					transition:unfold
					class="col-[2/4] {underName
						? 'row-3'
						: 'row-2'} mt-12.5 self-start @xl:col-[3/6] @xl:row-1 @xl:mt-10"
				>
					{#if firstBelow < 0 && !problems.name}
						<p class="pt-1.5 text-micro leading-none text-text-muted @xl:pb-2">
							{row.linkedAs === 'servings'
								? m.editor_link_whole({ servings: formatServings(linked.servings) })
								: m.editor_link_makes({
										count: parseNumber(row.quantity) ? row.quantity.trim() : '1',
										servings: servingsLabel(times * linked.servings)
									})}
						</p>
					{/if}
				</div>
			{/if}
			<!-- Under line 2 on phones, only while shown; on one line always there. -->
			<FieldBox
				for="ingredient-note-{row.id}"
				label={m.editor_ingredient_note()}
				filled={row.note !== ''}
				error={!!problems.note}
				data-limit-box
				data-changed={changed(`note:${row.id}`) || undefined}
				data-error-key="note:{row.id}"
				class="{counted} col-[2/4] @xl:col-5 @xl:row-1 {showNote ? '' : '@max-xl:hidden'}"
			>
				<input
					id="ingredient-note-{row.id}"
					bind:this={noteInput}
					bind:value={row.note}
					oninput={clearHint}
					onkeydown={(event) => handleKeydown(event)}
					onfocus={() => (noteOpen = true)}
					onblur={foldNote}
					type="text"
					autocomplete="off"
					enterkeyhint="next"
					aria-invalid={problems.note ? 'true' : undefined}
					aria-describedby={problems.note ? `ingredient-note-error-${row.id}` : undefined}
					class={fieldControl('text-text-muted')}
				/>
				<LimitEdge value={row.note} rule={rules.recipe.note} quiet id="ingredient-note-{row.id}" />
			</FieldBox>

			<button
				id="ingredient-remove-{row.id}"
				type="button"
				onclick={onremove}
				aria-label={m.editor_ingredient_remove()}
				class="relative col-3 row-1 flex size-11 {linked
					? 'mt-1.5 self-start @xl:mt-0'
					: ''} items-center justify-center text-text-muted transition hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary @xl:col-6 @xl:row-1 @xl:h-10 @xl:w-auto @xl:before:absolute @xl:before:inset-y-0 @xl:before:-right-2 @xl:before:-left-2"
			>
				<X class="size-4" aria-hidden="true" />
			</button>
		</div>

		<!-- Under the row, from the name's left edge to the fields' right one
		     (on two lines the row's, as the note field's on line 3),
		     each pointing at its own field and, the row being one of several
		     fields, naming it. 16px above each, from a field or a bubble: on
		     one line the grid's foot already holds the count's 10px. -->
		{#each ['quantity', 'unit', 'note'] as const as field, i (field)}
			{@const shown = problems[field]}
			{#if shown}
				<div
					class="pt-4 pl-6.5 @xl:pr-9 @xl:pl-7 {i === firstBelow && !problems.name
						? '@xl:pt-1.5'
						: ''}"
				>
					<FieldBubble
						id="ingredient-{field}-error-{row.id}"
						problem={shown}
						arrow={arrows[field]}
						name={labels[field]}
					/>
				</div>
			{/if}
		{/each}
		{#if duplicate}
			<p
				id="ingredient-name-duplicate-{row.id}"
				class="mt-1 flex items-center gap-1.5 pl-6.5 text-micro text-text-muted @xl:pl-7"
			>
				<Unlink class="size-3.5 shrink-0" aria-hidden="true" />
				{m.editor_ingredient_duplicate()}
			</p>
		{/if}
		{#if row.source !== undefined}
			<CheckMark
				as="p"
				center
				class="mt-1 pl-6.5 text-caption text-accent-foreground @xl:pl-7 dark:text-primary"
				tail={row.invented
					? m.editor_ingredient_invented()
					: m.editor_ingredient_original({ line: row.source })}
			>
				{#snippet action()}
					<button
						type="button"
						onclick={clearHint}
						aria-label={m.editor_ingredient_check_dismiss()}
						title={m.editor_ingredient_check_dismiss()}
						class="-my-1.5 ml-auto flex size-8 shrink-0 items-center justify-center rounded-pill text-text-muted transition hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
					>
						<X class="size-3.5" aria-hidden="true" />
					</button>
				{/snippet}
			</CheckMark>
		{/if}
	</div>
</div>
