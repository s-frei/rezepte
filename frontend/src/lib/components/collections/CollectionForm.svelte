<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';
	import Focus from '@lucide/svelte/icons/focus';
	import Plus from '@lucide/svelte/icons/plus';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { toast } from 'svelte-sonner';
	import { ApiError } from '#lib/api/client.js';
	import {
		createCollection,
		deleteCollectionPicture,
		setCollectionPicture,
		setCollectionPictureFocus,
		updateCollection,
		type Collection,
		type CollectionRecipe
	} from '#lib/api/collections.js';
	import type { EditPolicy, RecipeCard } from '#lib/api/recipes.js';
	import { session } from '#lib/auth.svelte.js';
	import { draftOf, isDirty, pictureSteps, toInput, withTakenOut } from '#lib/collections/draft.js';
	import { collectionsHref } from '#lib/collections/links.js';
	import AddButton from '#lib/components/editor/AddButton.svelte';
	import EditingSection from '#lib/components/editor/EditingSection.svelte';
	import EditorBar from '#lib/components/editor/EditorBar.svelte';
	import RequiredLegend from '#lib/components/editor/RequiredLegend.svelte';
	import EditorRail from '#lib/components/editor/EditorRail.svelte';
	import ImageFocusDialog from '#lib/components/editor/ImageFocusDialog.svelte';
	import SaveBar from '#lib/components/editor/SaveBar.svelte';
	import ContentsSheet from '#lib/components/nav/ContentsSheet.svelte';
	import type { ContentsEntry } from '#lib/components/nav/contents.js';
	import Button from '#lib/components/ui/Button.svelte';
	import ConfirmDialog from '#lib/components/ui/ConfirmDialog.svelte';
	import Input from '#lib/components/ui/Input.svelte';
	import SectionCard from '#lib/components/ui/SectionCard.svelte';
	import Textarea from '#lib/components/ui/Textarea.svelte';
	import { uploadErrorMessage } from '#lib/images/pick.js';
	import { leaveTo } from '#lib/history.js';
	import { m } from '#lib/paraglide/messages.js';
	import { collectionFull, MAX_RECIPES } from '#lib/collections/counts.js';
	import { recipesCount } from '#lib/recipe/format.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { applyDndAriaStrings, flashPlaced } from '#lib/recipe/dnd.js';
	import { collectionPolicyCopy, failureHint, refusalOr } from '#lib/recipe/access.js';
	import { SectionTracker } from '#lib/recipe/section-tracker.svelte.js';
	import { shell } from '#lib/shell.svelte.js';
	import { leaveGuard, proceed, type Blocked } from '#lib/ui/leave-guard.js';
	import { Save } from '#lib/ui/save.svelte.js';
	import { dismissErrors, shortTitle } from '#lib/ui/toast.js';
	import { undoable } from '#lib/ui/undo.js';
	import { check } from '#lib/validation/check.js';
	import { rules } from '#lib/validation/fields.js';
	import { FormValidation } from '#lib/validation/form-state.svelte.js';
	import { reveal } from '#lib/validation/reveal.js';
	import { serverProblems } from '#lib/validation/server-errors.js';
	import AddRecipesDialog from './AddRecipesDialog.svelte';
	import CollectionFocusPreviews from './CollectionFocusPreviews.svelte';
	import CollectionPicture from './CollectionPicture.svelte';
	import CollectionRows from './CollectionRows.svelte';
	import DeleteCollection from './DeleteCollection.svelte';

	/**
	 * The collection editor, the recipe editor's sibling: the same rail with
	 * Save and Cancel under it on a computer, the same pinned `EditorBar` on
	 * a phone, the same cards, lock control and leave guard. It holds a draft
	 * of the whole document and writes it on Save, the document first and
	 * then its picture.
	 */
	let {
		initial,
		cancelHref
	}: {
		/** The collection to edit, read once; `null` starts a new one. */
		initial: Collection | null;
		/** Where "Cancel" goes. */
		cancelHref: string;
	} = $props();

	// What the service holds: a save whose picture failed stays here and moves
	// both on, so the next one sends only what is left.
	let stored = $state.raw(untrack(() => initial));
	const pristine = $derived(draftOf(stored));
	let form = $state(untrack(() => draftOf(initial)));
	/** A picked picture still being read: unsaved already, and Save waits for it. */
	let picking = $state.raw<Promise<boolean> | null>(null);
	const dirty = $derived(isDirty(pristine, form) || picking !== null);
	const heading = $derived(stored ? m.collection_edit_title() : m.collection_new_title());

	type Field = 'title' | 'description';
	const fieldOf = (path: string): Field | null =>
		path === 'title' || path === 'description' ? path : null;
	const v = new FormValidation<Field>({
		title: () => check(form.title, rules.collection.title),
		description: () => check(form.description, rules.collection.description)
	});
	const saving = new Save();
	const saved = $derived(saving.status === 'saved');

	const sections = [
		{ id: 'collection-section-basics', label: m.editor_section_basics() },
		{ id: 'collection-section-picture', label: m.collection_section_picture() },
		{ id: 'collection-section-recipes', label: m.collection_section_recipes() },
		{
			id: 'collection-section-editing',
			label: m.editor_section_editing(),
			short: m.editor_section_editing_short()
		}
	];
	const spy = new SectionTracker(sections.map((section) => section.id));
	let contentsOpen = $state(false);

	const errorIds = $derived(
		v.problem('title')?.severity === 'error' || v.problem('description')?.severity === 'error'
			? new Set(['collection-section-basics'])
			: new Set<string>()
	);
	const policyLabels: Record<EditPolicy, string> = {
		default: m.editor_policy_default(),
		open: m.editor_policy_open(),
		locked: m.editor_policy_locked()
	};
	const contents = $derived.by((): ContentsEntry[] => {
		const title = form.title.trim();
		const summaries: Record<string, string> = {
			'collection-section-basics': title || m.editor_contents_untitled(),
			'collection-section-picture': form.picture ? '1' : '0',
			'collection-section-recipes': String(form.recipes.length),
			'collection-section-editing': policyLabels[form.editPolicy]
		};
		return sections.map((section, i) => ({
			...section,
			summary: summaries[section.id],
			placeholder: i === 0 && title === '',
			error: errorIds.has(section.id)
		}));
	});

	/** A new collection is the viewer's own. */
	const access = $derived(
		stored
			? {
					canChange: stored.canChangePolicy,
					isAuthor: stored.createdBy.id === session.user?.id,
					authorName: stored.createdBy.displayName
				}
			: { canChange: true, isAuthor: true, authorName: '' }
	);

	// --- Leaving: the guard, Cancel, Save ----------------------------------

	let discardOpen = $state(false);
	let deleteOpen = $state(false);
	let pending: Blocked | null = null;
	const guard = leaveGuard(
		() => dirty,
		(to) => {
			pending = to;
			discardOpen = true;
		}
	);

	/** Where leaving goes: a collection created here has a page of its own. */
	const backHref = $derived(
		stored ? resolve('/collections/[slug]', { slug: stored.slug }) : cancelHref
	);

	function handleCancel() {
		if (!dirty) return void leaveTo(backHref);
		pending = null;
		discardOpen = true;
	}

	function discard() {
		guard.bypass();
		proceed(pending, backHref);
	}

	/** Shows the first field in error; false when there is none. */
	function revealError(fields: Field[]): boolean {
		const field = fields.length > 0 && document.getElementById(`collection-${fields[0]}`);
		if (!field) return false;
		const steer = () => spy.steer('collection-section-basics');
		steer();
		reveal(field, steer);
		return true;
	}

	/** The document as Save sends it; only someone who may set the lock sends one. */
	function input() {
		const { editPolicy, ...rest } = toInput(form);
		return access.canChange ? { ...rest, editPolicy } : rest;
	}

	/**
	 * The picture's part of a save, after the document (`pictureSteps`).
	 * When a step fails, the document stands: the editor stays, on the edit
	 * route for a new collection, with only the picture unsaved. `here` is the
	 * page the save began on.
	 */
	async function savePicture(saved: Collection, here: string): Promise<boolean> {
		const wanted = form.picture;
		let current = saved;
		let uploading = false;
		try {
			for (const step of pictureSteps(pristine, form)) {
				uploading = step === 'upload';
				if (step === 'remove') await deleteCollectionPicture(saved.id);
				else if (step === 'upload') current = await setCollectionPicture(saved.id, wanted!.file!);
				else current = await setCollectionPictureFocus(saved.id, wanted!.focus);
			}
			return true;
		} catch (error) {
			// A file that did go up is no longer to send; its point still is.
			const uploaded = current !== saved && draftOf(current).picture;
			if (uploaded && wanted && form.picture === wanted) {
				form.picture = { ...uploaded, focus: wanted.focus };
			}
			// The rest as the service keeps it: texts trimmed, recipes deleted
			// meanwhile left out. The form was inert, so nothing was changed since.
			Object.assign(form, draftOf(saved), { picture: form.picture });
			// After a Back meanwhile the address belongs to another page. Shallow, so
			// the form stays; `/collections/new` moves on when it is opened again.
			if (!stored && page.url.pathname === here) {
				replaceState(resolve('/collections/[slug]/edit', { slug: saved.slug }), page.state);
			}
			stored = current;
			if (!(error instanceof ApiError && error.status === 401)) {
				toast.error(m.collection_picture_error(), {
					description:
						failureHint(error) ??
						(uploading ? uploadErrorMessage(error, m.collection_forbidden()) : undefined)
				});
			}
			return false;
		}
	}

	async function handleSave() {
		if (!saving.idle) return;
		dismissErrors();
		v.server({});
		if (revealError(v.submit())) return;
		// A Back during the saved pause leaves on its own; the save then stays put.
		const here = page.url.pathname;
		const answer: { collection?: Collection } = {};
		try {
			const done = await saving.run(async () => {
				// A file that cannot be read has said so: nothing is saved without it.
				if (picking && !(await picking)) return false;
				// An Undo now would change what is on its way.
				undos.forEach((id) => toast.dismiss(id));
				const sent = input();
				answer.collection = stored
					? await updateCollection(stored.id, sent)
					: await createCollection(sent);
				if (!(await savePicture(answer.collection, here))) return false;
				guard.bypass();
			});
			if (done && answer.collection && page.url.pathname === here) {
				await leaveTo(resolve('/collections/[slug]', { slug: answer.collection.slug }));
			}
		} catch (error) {
			// The form takes the focus again only once it is no longer inert.
			await tick();
			// A 401 already sends the browser to the login page.
			if (error instanceof ApiError && error.status === 401) return;
			// Deleted elsewhere meanwhile: there is nothing left to save to.
			if (error instanceof ApiError && error.status === 404) {
				guard.bypass();
				toast.error(m.collection_save_gone());
				if (page.url.pathname === here) await leaveTo(collectionsHref());
				return;
			}
			if (error instanceof ApiError && error.status === 422) {
				const { title, description } = form;
				const refused = serverProblems(error.errors, fieldOf, rules.collection, {
					title,
					description
				});
				v.server(refused);
				if (revealError(Object.keys(refused) as Field[])) return;
			}
			toast.error(
				refusalOr(
					error,
					m.collection_save_error(),
					collectionPolicyCopy().notice.other(access.authorName)
				),
				{ description: failureHint(error) }
			);
		}
	}

	// --- The recipes --------------------------------------------------------

	// svelte-dnd-action announces drags in English unless handed other strings.
	applyDndAriaStrings();

	const rowAt = (index: number) =>
		document.querySelector('[data-collection-rows]')?.children[index];

	const room = $derived(Math.max(0, MAX_RECIPES - form.recipes.length));
	const have = $derived(new Set(form.recipes.map((r) => r.id)));

	// A row taken out is off the list at once; the toast's Undo puts it back
	// where it stood. There is nothing to send, as Save writes the whole list,
	// so the toast is a plain one (not `heldDeletes`) that lives with the form.
	const undos: (string | number)[] = [];
	/** The rows in their order, the ones taken out among them (`withTakenOut`). */
	let order: string[] = [];
	const ids = () => form.recipes.map((r) => r.id);
	onDestroy(() => undos.forEach((id) => toast.dismiss(id)));

	async function remove(index: number) {
		const recipe = form.recipes[index];
		order = withTakenOut(order, ids());
		form.recipes = form.recipes.filter((r) => r.id !== recipe.id);
		undos.push(
			toast(
				m.collection_recipe_removed({ title: shortTitle(recipe.title) }),
				undoable(() => void putBack(recipe))
			)
		);
		await tick();
		focusRow(index);
	}

	/** Focuses the way out of the row at `index`, else of the last one, else "Add recipes". */
	function focusRow(index: number) {
		const row = rowAt(Math.min(index, form.recipes.length - 1));
		// The menu on a phone, the x on a computer: the one that shows.
		const ways = row?.querySelectorAll<HTMLElement>('[data-take-out]') ?? [];
		const shown = [...ways].find((el) => el.checkVisibility());
		(shown ?? document.getElementById('collection-add'))?.focus();
	}

	async function putBack(recipe: CollectionRecipe) {
		// Added again meanwhile: it is in the list already.
		if (have.has(recipe.id)) return;
		if (room === 0) {
			toast.error(collectionFull());
			return;
		}
		order = withTakenOut(order, ids());
		const before = order.slice(0, order.indexOf(recipe.id));
		const index = before.filter((id) => have.has(id)).length;
		form.recipes = form.recipes.toSpliced(index, 0, recipe);
		await tick();
		flashPlaced(rowAt(index));
		// The toast's button goes with the toast; an open dialog keeps the focus.
		if (!pickerOpen) focusRow(index);
	}

	let pickerOpen = $state(false);
	/** The button that opened the dialog: what still waits in it shows there. */
	let opener = $state<'top' | 'end'>('end');
	let ticked = $state<RecipeCard[]>([]);
	const waiting = $derived(ticked.filter((r) => !have.has(r.id)).length);

	function openPicker(from: typeof opener) {
		opener = from;
		pickerOpen = true;
	}

	/** Puts the picked recipes at the end and lights them up. The dialog hands
	 * over only new ones that fit, also after an Undo while it was open. */
	async function add(recipes: RecipeCard[]) {
		const from = form.recipes.length;
		form.recipes = [...form.recipes, ...recipes];
		await tick();
		rowAt(from)?.scrollIntoView({
			behavior: prefersReducedMotion.current ? 'auto' : 'smooth',
			block: 'center'
		});
		for (let i = from; i < form.recipes.length; i++) flashPlaced(rowAt(i));
	}

	// --- The picture's focus --------------------------------------------------

	let focusOpen = $state(false);
	const photo = $derived(
		form.picture && {
			...form.picture,
			thumb: form.picture.src,
			bytes: form.picture.file?.size,
			// The service does not say when a stored picture was added.
			added: form.picture.file ? undefined : null
		}
	);

	// The editor owns the screen: the top bar's "Import" and "New recipe"
	// give way, as in the recipe editor.
	$effect(() => {
		shell.breadcrumb = heading;
		shell.actions = noActions;
		return () => {
			shell.breadcrumb = undefined;
			shell.actions = undefined;
		};
	});

	const sectionCard = 'scroll-mt-4 md:scroll-mt-24';
	const descriptionCopy = {
		tooLong: m.collection_description_how({
			max: (rules.collection.description.maxLength ?? 0).toLocaleString(getLocale())
		})
	};
</script>

{#snippet noActions()}{/snippet}

{#snippet legend()}<RequiredLegend />{/snippet}

<!-- Beside the picture from 36rem on (`CollectionPicture`). -->
{#snippet cropButton()}
	<Button variant="accent" size="sm" class="gap-1.5 @xl:hidden" onclick={() => (focusOpen = true)}>
		<Focus class="size-4" aria-hidden="true" />
		{m.collection_picture_focus()}
	</Button>
{/snippet}

<!-- The one under the list is far away once it is long. -->
{#snippet addAtTop()}
	<Button variant="accent" size="sm" disabled={room === 0} onclick={() => openPicker('top')}>
		<Plus class="size-4" aria-hidden="true" />{m.collection_add_recipes()}
	</Button>
{/snippet}

<!-- Recipes ticked in the dialog and left there: a save goes without them. -->
{#snippet notAdded(at: typeof opener)}
	<div role="status">
		{#if waiting > 0 && !pickerOpen && (at === opener || form.recipes.length === 0)}
			<!-- "Save" beside a card that ends below the window: the line comes into view. -->
			<p
				{@attach (line) =>
					line.scrollIntoView({
						behavior: prefersReducedMotion.current ? 'auto' : 'smooth',
						block: 'nearest'
					})}
				class="scroll-mb-6 {at === 'top'
					? '-mt-2 mb-3.5'
					: 'mt-2'} text-caption font-semibold text-accent-foreground dark:text-primary"
			>
				{waiting === 1
					? m.collection_add_waiting_one()
					: m.collection_add_waiting({ count: waiting })}
			</p>
		{/if}
	</div>
{/snippet}

{#snippet badge(id: string)}
	{#if id === 'collection-section-recipes'}
		<span class="ml-auto text-caption font-semibold tabular-nums opacity-70"
			>{form.recipes.length}</span
		>
	{/if}
{/snippet}

<svelte:head>
	<title>{stored ? `${stored.title} · ${heading}` : `${heading} · ${m.app_name()}`}</title>
</svelte:head>

<div class="pt-15 md:pt-10" inert={saved}>
	<!-- Seen by assistive tech only, as in the recipe editor: the phone's bar
	     and the top bar's breadcrumb say it. -->
	<h1 class="sr-only">{heading}</h1>

	<EditorBar
		entries={contents}
		current={spy.active}
		progress={spy.progress}
		dirty={dirty && !saved}
		status={saving.status}
		{errorIds}
		expanded={contentsOpen}
		onopen={() => {
			// A modal sheet under a toast reads as broken, and the sheet marks the
			// sections with errors itself. A row taken out keeps its Undo.
			dismissErrors();
			contentsOpen = true;
		}}
		oncancel={handleCancel}
		onsave={handleSave}
	/>
	<ContentsSheet
		bind:open={contentsOpen}
		entries={contents}
		current={spy.active}
		onselect={spy.scrollTo}
	/>

	<div class="mt-3 md:mt-5 md:grid md:grid-cols-[200px_minmax(0,720px)] md:items-start md:gap-14">
		<EditorRail {sections} active={spy.active} {errorIds} {badge} onselect={spy.scrollTo}>
			<SaveBar
				dirty={dirty && !saved}
				status={saving.status}
				oncancel={handleCancel}
				onsave={handleSave}
			/>
		</EditorRail>

		<form
			{@attach spy.track}
			inert={!saving.idle}
			onsubmit={(event) => event.preventDefault()}
			class="flex flex-col gap-5 max-md:-mx-2 md:gap-8"
		>
			<SectionCard
				id="collection-section-basics"
				class={sectionCard}
				title={m.editor_section_basics()}
				aside={legend}
			>
				<!-- The last field's count hangs into the card's own padding; its
				     error does not. -->
				<div class="-mb-2.5 space-y-3.5 has-[#collection-description-error]:mb-0">
					<Input
						id="collection-title"
						label={m.editor_field_title()}
						bind:value={form.title}
						problem={v.problem('title')}
						oninput={() => v.input('title')}
						onblur={() => v.blur('title')}
						rule={rules.collection.title}
						required
						placeholder={m.collection_title_placeholder()}
						enterkeyhint="next"
					/>
					<Textarea
						id="collection-description"
						label={m.editor_field_description()}
						bind:value={form.description}
						problem={v.problem('description')}
						oninput={() => v.input('description')}
						copy={descriptionCopy}
						rule={rules.collection.description}
						rows={3}
						placeholder={m.collection_description_placeholder()}
					/>
				</div>
			</SectionCard>

			<!-- The whole card takes a dropped picture (`dropTarget`). -->
			<SectionCard
				id="collection-section-picture"
				class="{sectionCard} @container data-dropping:bg-accent/45 data-dropping:outline-2 data-dropping:-outline-offset-2 data-dropping:outline-primary data-dropping:outline-dashed"
				title={m.collection_section_picture()}
				aside={form.picture ? cropButton : undefined}
			>
				<CollectionPicture
					collectionId={stored?.id}
					bind:picture={form.picture}
					bind:picking
					onfocus={() => (focusOpen = true)}
				/>
			</SectionCard>

			<SectionCard
				id="collection-section-recipes"
				class={sectionCard}
				title={m.collection_section_recipes()}
				aside={form.recipes.length > 0 ? addAtTop : undefined}
			>
				{#if form.recipes.length === 0}
					<p class="mb-3.5 max-w-[60ch] text-caption text-pretty text-text-muted">
						{m.collection_recipes_empty()}
					</p>
				{:else}
					<p class="mb-3.5 text-caption text-pretty text-text-muted tabular-nums">
						{room === 0 ? collectionFull() : recipesCount(form.recipes.length)}
						{#if form.recipes.length > 1}· {m.collection_recipes_hint()}{/if}
					</p>
					{@render notAdded('top')}
					<CollectionRows bind:recipes={form.recipes} onremove={remove} />
				{/if}
				<AddButton
					id="collection-add"
					onclick={() => openPicker('end')}
					disabled={room === 0}
					class="mt-3 h-11 md:h-10"
				>
					{m.collection_add_recipes()}
				</AddButton>
				{@render notAdded('end')}
				{#if room === 0}
					<p class="mt-2 text-caption text-text-muted">
						{collectionFull()}
					</p>
				{/if}
			</SectionCard>

			<SectionCard
				id="collection-section-editing"
				class={sectionCard}
				title={m.editor_section_editing()}
			>
				<EditingSection
					bind:policy={form.editPolicy}
					{...access}
					setting="collectionsLockedByDefault"
					copy={collectionPolicyCopy()}
				/>
			</SectionCard>

			{#if stored?.canDelete}
				<!-- A settings card's end actions: full width on a phone, at the end of the row on a
				     computer, where the page's end keeps them above a toast. -->
				<div
					class="flex flex-col-reverse gap-2 pb-6 md:flex-row md:items-center md:justify-end md:gap-4 md:pb-14"
				>
					<span class="text-caption text-balance text-text-muted max-md:text-center"
						>{m.collection_delete_hint()}</span
					>
					<Button
						variant="destructive-quiet"
						size="sm"
						class="gap-1.5 max-md:w-full"
						disabled={!saving.idle}
						onclick={() => (deleteOpen = true)}
					>
						<Trash2 class="size-4" aria-hidden="true" />{m.collection_delete()}
					</Button>
				</div>
			{/if}
		</form>
	</div>
</div>

<AddRecipesDialog
	bind:open={pickerOpen}
	bind:ticked
	{have}
	{stored}
	{room}
	onadd={(recipes) => void add(recipes)}
	onclosefocus={(event) => {
		// Full now, both buttons that open it are disabled: on to the last row added.
		if (room > 0) return;
		event.preventDefault();
		focusRow(form.recipes.length - 1);
	}}
/>

{#if photo}
	<ImageFocusDialog
		bind:open={focusOpen}
		photos={[photo]}
		start={photo.key}
		shapes={() => [3 / 2, 2]}
		copy={{
			title: m.collection_picture_focus(),
			help: m.collection_focus_help(),
			hint: m.collection_focus_hint(),
			apply: m.collection_focus_apply()
		}}
		onsave={async ([change]) => {
			if (change && form.picture) form.picture.focus = change.focus;
			return true;
		}}
	>
		{#snippet previews(view)}
			<CollectionFocusPreviews title={form.title || m.editor_contents_untitled()} {view} />
		{/snippet}
	</ImageFocusDialog>
{/if}

{#if stored}
	<DeleteCollection bind:open={deleteOpen} collection={stored} onleave={guard.bypass} />
{/if}

<ConfirmDialog
	bind:open={discardOpen}
	title={m.editor_discard_confirm_title()}
	text={m.collection_discard_text()}
	confirmLabel={m.editor_discard_confirm()}
	destructive
	onconfirm={discard}
/>
