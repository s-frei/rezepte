// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		interface PageState {
			// The name typed on /login, carried to /forgot-password without
			// putting it in the URL.
			login?: string;
			// Who just signed out, for /login's one-time "Signed out: Mila".
			// Name and color only: the login page is public, so never a photo.
			signedOut?: { displayName: string; color: string };
			// A list just made on /lists/new: its page fades in what the
			// draft did not have and puts the caret into "What do you need?".
			created?: boolean;
			// What lies open over cook mode, on an entry of its own (`#lib/ui/back-entry.svelte.ts`).
			over?: 'sheet' | 'recipes';
			// The linked recipes unfolded on a recipe's page (`#lib/recipe/folds.ts`).
			folds?: string[];
		}
		// interface Platform {}
	}
}

export {};
