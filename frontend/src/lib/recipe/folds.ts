import { replaceState } from '$app/navigation';
import { page } from '$app/state';

/**
 * The linked recipes that stand unfolded on the page, kept in its history
 * entry: the way back from one of them finds the page as tall as it was left,
 * and with it the place in it. A page opened anew has all of them folded.
 */
export const foldOpen = (key: string): boolean => page.state.folds?.includes(key) ?? false;

export function keepFold(key: string, open: boolean): void {
	const others = (page.state.folds ?? []).filter((one) => one !== key);
	void replaceState('', { ...page.state, folds: open ? [...others, key] : others });
}
