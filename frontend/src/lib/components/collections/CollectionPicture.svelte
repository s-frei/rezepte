<script lang="ts">
	import { tick } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { fade } from 'svelte/transition';
	import Focus from '@lucide/svelte/icons/focus';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Trash from '@lucide/svelte/icons/trash';
	import { toast } from 'svelte-sonner';
	import { ACCEPTED_IMAGE_TYPES } from '#lib/api/recipes.js';
	import type { PictureDraft } from '#lib/collections/draft.js';
	import AddPhotoTile from '#lib/components/editor/AddPhotoTile.svelte';
	import DropPill from '#lib/components/editor/DropPill.svelte';
	import CollectionCover from './CollectionCover.svelte';
	import CoverArt from '#lib/components/recipe/CoverArt.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import IconButton from '#lib/components/ui/IconButton.svelte';
	import MenuItem from '#lib/components/ui/MenuItem.svelte';
	import MenuSeparator from '#lib/components/ui/MenuSeparator.svelte';
	import TileMenu from '#lib/components/ui/TileMenu.svelte';
	import { dropTarget } from '#lib/images/drop-target.js';
	import { CENTER, isCentered, objectFocus } from '#lib/images/focus.js';
	import { acceptFiles } from '#lib/images/pick.js';
	import { m } from '#lib/paraglide/messages.js';
	import { newId } from '#lib/recipe/form.js';
	import { dismissErrors } from '#lib/ui/toast.js';
	import { refusalSentence } from '#lib/validation/server-errors.js';

	/**
	 * The collection's one picture. In a container of 36rem (`@xl`, a
	 * computer from about 1024px) it is a media field: the tile, and centered
	 * beside it what is set, where it shows and the actions. Narrower, the
	 * phone's form: a 2:1 tile with all actions behind its corner menu, and
	 * the crop by the section heading too (the caller's), as in the recipe editor. Without a picture
	 * the add tile, holding the drawing the collection shows until then, is
	 * the one action. The whole section card takes a dropped file. A picked
	 * file only fills the draft; Save uploads it.
	 */
	let {
		collectionId,
		picture = $bindable(null),
		picking = $bindable(null),
		onfocus
	}: {
		/** The add tile then holds its placeholder in its own tint; one not stored has none yet. */
		collectionId?: string;
		picture: PictureDraft | null;
		/** The latest picked file still being read, null at rest; false when it cannot be. */
		picking?: Promise<boolean> | null;
		/** Opens the focus dialog. */
		onfocus: () => void;
	} = $props();

	// Said only once reading takes a moment, so a file read at once does not
	// flicker: until then the words and the picture before it stay.
	const reading = $derived(picking !== null);
	let late = $state(false);
	$effect(() => {
		if (!reading) return;
		const timer = setTimeout(() => (late = true), 150);
		return () => {
			clearTimeout(timer);
			late = false;
		};
	});
	const hint = $derived(
		picture || late ? m.collection_picture_hint() : m.collection_picture_none_hint()
	);
	const appear = $derived({ duration: prefersReducedMotion.current ? 0 : 160 });

	let input = $state<HTMLInputElement>();
	let box = $state<HTMLElement>();
	let frame = $state<HTMLElement>();
	let dropping = $state(false);

	// A picked file's object URL goes once another picture, or none, takes its place.
	const local = $derived(picture?.file ? picture.src : null);
	$effect(() => {
		const url = local;
		if (url) return () => URL.revokeObjectURL(url);
	});

	// Of the picks that can be read the latest stays, and none that a "Remove"
	// came after: `landed` is the pick the draft holds, or the last one a
	// "Remove" dropped. `trail` holds the picks since the last "Remove" that
	// did not fail; its end is the one that counts, so one that cannot be read
	// steps back to the one before it.
	let picks = 0;
	let landed = 0;
	let trail: { pick: number; reading: Promise<boolean> }[] = [];
	const latest = () => trail.at(-1);

	function take(files: File[]) {
		dismissErrors();
		const [file] = acceptFiles(files.slice(0, 1), 1, '');
		if (!file) return;
		const pick = ++picks;
		const entry = { pick, reading: read(file, pick) };
		trail.push(entry);
		picking = settle(entry);
	}

	/** Clears `picking` with the pick that counts. */
	const settle = ({ pick, reading }: (typeof trail)[number]) =>
		reading.finally(() => {
			if (pick === latest()?.pick) picking = null;
		});

	/**
	 * Puts the file into the draft once it is decoded; false when it cannot
	 * be and nothing was picked or removed since. That is told at once, and a
	 * Save already waiting for it stops. A Save pressed after it waits for
	 * the pick before it, which may still go into the draft.
	 */
	async function read(file: File, pick: number): Promise<boolean> {
		const src = URL.createObjectURL(file);
		const img = new Image();
		img.src = src;
		try {
			await img.decode();
		} catch {
			URL.revokeObjectURL(src);
			const counts = pick === latest()?.pick;
			trail = trail.filter((entry) => entry.pick !== pick);
			if (!counts) return true;
			const before = latest();
			picking = before ? settle(before) : null;
			toast.error(
				refusalSentence({ location: '', code: 'unreadable_file' }) ?? m.images_upload_error()
			);
			return false;
		}
		if (pick < landed) {
			URL.revokeObjectURL(src);
			return true;
		}
		landed = pick;
		// The add tile goes with its input: a focus on it goes on to the
		// picture's menu, or beside a wide tile to "Change picture".
		const focused = !picture && !!frame?.contains(document.activeElement);
		picture = {
			key: newId(),
			src,
			width: img.naturalWidth,
			height: img.naturalHeight,
			focus: CENTER,
			file
		};
		if (focused) {
			await tick();
			[...(box?.querySelectorAll('button') ?? [])].find((el) => el.checkVisibility())?.focus();
		}
		return true;
	}

	/** Without its picture the card offers the add tile, which takes the focus. */
	async function remove() {
		dismissErrors();
		landed = ++picks;
		trail = [];
		picking = null;
		picture = null;
		await tick();
		frame?.querySelector('input')?.focus();
	}
</script>

<div bind:this={box} {@attach dropTarget({ onfiles: take, setDropping: (on) => (dropping = on) })}>
	<p class="mb-3.5 text-caption text-pretty text-text-muted @xl:hidden">{hint}</p>
	<div class="@xl:grid @xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] @xl:gap-7">
		<div bind:this={frame} class="relative" data-picture-frame aria-busy={reading}>
			{#if picture}
				<div
					class="relative isolate aspect-[2/1] overflow-hidden rounded-lg @xl:aspect-[3/2] @xl:rounded-2xl"
				>
					<img
						src={picture.src}
						alt=""
						width={picture.width}
						height={picture.height}
						{@attach objectFocus(() => picture!)}
						class="block size-full bg-skeleton object-cover"
					/>
					<TileMenu label={m.collection_picture_actions()} class="@xl:hidden">
						<MenuItem onSelect={() => input?.click()}>
							<RefreshCw class="size-4" aria-hidden="true" />
							{m.collection_picture_change()}
						</MenuItem>
						<MenuItem onSelect={onfocus}>
							<Focus class="size-4" aria-hidden="true" />
							{m.collection_picture_focus()}
						</MenuItem>
						<MenuSeparator />
						<MenuItem onSelect={remove} variant="destructive">
							<Trash class="size-4" aria-hidden="true" />
							{m.common_remove()}
						</MenuItem>
					</TileMenu>
				</div>
			{:else}
				<AddPhotoTile
					label={m.collection_picture_add()}
					hint={m.collection_picture_drop()}
					{dropping}
					onfiles={take}
					class="aspect-[2/1] gap-1 rounded-lg p-2 text-body @xl:aspect-[3/2] @xl:gap-1.5 @xl:rounded-2xl {dropping
						? '*:invisible'
						: ''}"
				>
					{#snippet icon()}
						{#if collectionId}
							<CollectionCover
								{collectionId}
								picture={null}
								class="mb-1 aspect-3/2 h-[46%] rounded-md @xl:rounded-lg"
							/>
						{:else}
							<CoverArt motif="shelf" class="mb-1 h-[42%] w-full text-primary" />
						{/if}
					{/snippet}
				</AddPhotoTile>
			{/if}
			{#if late}
				<span
					in:fade={appear}
					class="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-lg bg-background text-primary @xl:rounded-2xl"
				>
					<LoaderCircle class="size-7 animate-spin motion-reduce:animate-none" aria-hidden="true" />
				</span>
			{/if}
			{#if dropping}<DropPill label={m.collection_picture_dropping()} />{/if}
		</div>
		<div class="hidden @xl:flex @xl:flex-col @xl:justify-center">
			<p class="text-body font-semibold">
				{#if late}
					<span in:fade={appear}>{m.common_loading()}</span>
				{:else}
					{picture ? m.collection_picture_own() : m.collection_picture_none()}
				{/if}
			</p>
			<p class="mt-1 max-w-xs text-caption text-pretty text-text-muted">
				{hint}
				{#if picture && !isCentered(picture.focus)}{m.collection_picture_crop_sentence()}{/if}
			</p>
			{#if picture}
				<div class="mt-4 flex items-center gap-2">
					<Button variant="secondary" size="sm" class="gap-1.5" onclick={() => input?.click()}>
						<RefreshCw class="size-4" aria-hidden="true" />{m.collection_picture_change()}
					</Button>
					<Button variant="secondary" size="sm" class="gap-1.5" onclick={onfocus}>
						<Focus class="size-4" aria-hidden="true" />{m.collection_picture_focus()}
					</Button>
					<IconButton
						variant="bare"
						label={m.common_remove()}
						title={m.common_remove()}
						class="text-text-muted hover:text-destructive"
						onclick={remove}
					>
						<Trash class="size-4" aria-hidden="true" />
					</IconButton>
				</div>
			{/if}
		</div>
	</div>

	<!-- "Change picture" opens this, from the menu or the button. -->
	<input
		bind:this={input}
		type="file"
		hidden
		accept={ACCEPTED_IMAGE_TYPES.join(',')}
		onchange={(event) => {
			void take([...(event.currentTarget.files ?? [])]);
			event.currentTarget.value = '';
		}}
	/>
</div>
