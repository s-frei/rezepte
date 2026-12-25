import type { Attachment } from 'svelte/attachments';

/**
 * Makes the closest `section` (a whole section card) take dropped files:
 * while files hover over it, it carries `data-dropping` and `setDropping`
 * hears `true`; a drop hands the files to `onfiles`. Anything that is not
 * a file drag passes by untouched.
 */
export function dropTarget(opts: {
	onfiles: (files: File[]) => void;
	setDropping: (on: boolean) => void;
}): Attachment<HTMLElement> {
	return (node) => {
		const section = node.closest('section') ?? node;
		let dropping = false;
		const set = (on: boolean) => {
			dropping = on;
			opts.setDropping(on);
			section.toggleAttribute('data-dropping', on);
		};
		const over = (event: DragEvent) => {
			if (!event.dataTransfer?.types.includes('Files')) return;
			event.preventDefault();
			set(true);
		};
		const leave = (event: DragEvent) => {
			if (!section.contains(event.relatedTarget as Node | null)) set(false);
		};
		const drop = (event: DragEvent) => {
			if (!dropping) return;
			event.preventDefault();
			set(false);
			if (event.dataTransfer?.files) opts.onfiles([...event.dataTransfer.files]);
		};
		section.addEventListener('dragover', over);
		section.addEventListener('dragleave', leave);
		section.addEventListener('drop', drop);
		return () => {
			section.removeEventListener('dragover', over);
			section.removeEventListener('dragleave', leave);
			section.removeEventListener('drop', drop);
		};
	};
}
