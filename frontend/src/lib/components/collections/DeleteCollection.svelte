<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { ApiError } from '#lib/api/client.js';
	import { deleteCollection, type Collection } from '#lib/api/collections.js';
	import { collectionsHref } from '#lib/collections/links.js';
	import ConfirmDialog from '#lib/components/ui/ConfirmDialog.svelte';
	import { leaveTo } from '#lib/history.js';
	import { m } from '#lib/paraglide/messages.js';
	import { failureHint, refusalOr, type Failure } from '#lib/recipe/access.js';

	/**
	 * Asks, deletes the collection and leaves for the collections overview.
	 * The button that opens it is the caller's, shown only with `canDelete`.
	 */
	let {
		open = $bindable(false),
		collection,
		onleave
	}: {
		open?: boolean;
		collection: Pick<Collection, 'id' | 'title' | 'recipeCount'>;
		/** Called once it is deleted, before leaving: an editor drops its leave guard. */
		onleave?: () => void;
	} = $props();

	const text = $derived.by(() => {
		const count = collection.recipeCount;
		if (count === 0) return m.collection_delete_text_none();
		return count === 1 ? m.collection_delete_text_one() : m.collection_delete_text({ count });
	});

	async function remove(): Promise<Failure | null> {
		try {
			await deleteCollection(collection.id);
		} catch (error) {
			// Deleted elsewhere meanwhile is what was asked for.
			if (!(error instanceof ApiError && error.status === 404)) {
				return {
					title: refusalOr(error, m.collection_delete_error(), m.collection_delete_forbidden()),
					text: failureHint(error)
				};
			}
		}
		onleave?.();
		toast.success(m.collection_deleted());
		void leaveTo(collectionsHref());
		return null;
	}
</script>

<ConfirmDialog
	bind:open
	title={m.collection_delete_title({ title: collection.title })}
	{text}
	confirmLabel={m.collection_delete()}
	destructive
	attempt={remove}
/>
