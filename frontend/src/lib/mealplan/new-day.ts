/**
 * Calls `check` whenever the day may have changed: back on the tab (focus,
 * page show, visible again) and just past every local midnight, for a tab
 * that stays in view (a kitchen tablet). Focus and visibility arrive together
 * on one tab switch, so `check` must ignore a day it has already handled.
 * Returns the cleanup, for an `$effect`.
 */
export function onNewDay(check: () => void): () => void {
	const visible = () => !document.hidden && check();
	let timer: ReturnType<typeof setTimeout>;
	const arm = () => {
		const now = new Date();
		const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
		timer = setTimeout(() => {
			check();
			arm();
		}, next.getTime() - now.getTime());
	};
	arm();
	window.addEventListener('focus', check);
	window.addEventListener('pageshow', check);
	document.addEventListener('visibilitychange', visible);
	return () => {
		clearTimeout(timer);
		window.removeEventListener('focus', check);
		window.removeEventListener('pageshow', check);
		document.removeEventListener('visibilitychange', visible);
	};
}
